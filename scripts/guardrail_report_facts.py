from __future__ import annotations

from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import subprocess

from scripts import check_doc_budgets
from scripts.check_production_file_sizes import CEILING_BYTES
from scripts.guardrail_exceptions import ReportError, build_report, git
from scripts.guardrail_suppressions import current_directives

FACTS_SCHEMA = 1
DOC_ANCHOR = "docs/guardrail-exceptions.md#guardrail-exception-report"
LIMITS = (
    ("tools/pivan-harness/harness-layers.json", "sizes", ("module",), "bytes", "Harness module size"),
    ("docs/doc-budgets.json", "exceptions", ("path", "section"), "bytes", "Doc size budget"),
    ("scripts/production-file-sizes.json", "entries", ("path",), "bytes", "Production file size"),
    ("scripts/python-lint.json", "entries", ("path", "rule"), "count", "Python lint findings"),
    ("scripts/rust-lint.json", "entries", ("path", "lint"), "count", "Rust lint findings"),
    ("src-tauri/rust-layers.json", "sizes", ("path",), "bytes", "Rust outer file size"),
    ("frontend-tooling/frontend-decisions.json", "sizes", ("path",), "bytes", "Frontend decision module size"),
)
CONFIG_SOURCES = (
    {"path": "eslint.config.mjs", "language": "TypeScript",
     "look": "rules turned off or downgraded to warnings, ignores, and blocks that apply to only some files"},
    {"path": "tsconfig.json", "language": "TypeScript", "look": "strictness options that are off and skipLibCheck"},
    {"path": "src-tauri/Cargo.toml", "language": "Rust", "look": "the workspace lint levels and clippy.toml test exemptions"},
    {"path": ".github/workflows/ci.yaml", "language": "Rust",
     "look": "the Clippy ratchet wrapper and any rustflags arguments that relax a lint level"},
)
REVIEWED_CONFIG = {item["path"] for item in CONFIG_SOURCES} | {"ruff.toml"}
ACCEPTED = (
    ("scripts/python-dead-code.json", "entries", "Dead-code allowances",
     "Code the dead-code tool cannot see being used."),
    ("tools/pivan-harness/harness-layers.json", "flagAllowlist", "Layer flag allowances",
     "Harness modules allowed to mix layers."),
    ("docs/doc-budgets.json", "procedurePrompts", "Long procedure prompts",
     "Prompts allowed the procedure budget instead of the prompt budget."),
    ("tools/pivan-harness/harness-layers.json", "sizes", "Pinned module sizes",
     "Large harness shells and selected application and adapter modules have size records so growth is visible."),
    ("src-tauri/rust-layers.json", "flagAllowlist", "Rust layer flag allowances",
     "Rust outer files allowed to keep a layer flag."),
    ("src-tauri/rust-layers.json", "sizes", "Pinned Rust outer file sizes",
     "Every allowlisted Rust outer file has its size pinned so growth is visible."),
    ("frontend-tooling/frontend-decisions.json", "flagAllowlist", "Frontend decision flag allowances",
     "Frontend UI and hook modules allowed to keep a decision flag."),
    ("frontend-tooling/frontend-decisions.json", "sizes", "Pinned frontend decision module sizes",
     "Every allowlisted frontend module has its size pinned so growth is visible."),
)
PR_NUMBER = re.compile(r"\(#(\d+)\)\s*$")
GITHUB_REMOTE = re.compile(r"github\.com[:/]([^/\s]+/[^/\s]+?)(?:\.git)?/?$")
NOQA_CODES = re.compile(r"[A-Z]+[0-9]+")
RULE_CODE = re.compile(r"([A-Z]+)([0-9]*)")


def _key(row: dict, fields: tuple[str, ...]) -> str:
    return " :: ".join(str(row[field]) for field in fields if row.get(field) is not None)


def _load(text: str, name: str) -> list[dict]:
    try:
        data = json.loads(text or "null")
    except ValueError:
        return []
    rows = data.get(name) if isinstance(data, dict) else None
    return [row for row in rows if isinstance(row, dict)] if isinstance(rows, list) else []


def repository_url(root: Path) -> str | None:
    result = subprocess.run(["git", "-C", str(root), "remote", "get-url", "origin"], capture_output=True, text=True)
    match = GITHUB_REMOTE.search(result.stdout.strip()) if result.returncode == 0 else None
    return f"https://github.com/{match.group(1)}" if match else None


def _commits(root: Path, file: str) -> list[tuple[str, str, str]]:
    log = git(root, "log", "--first-parent", "--reverse", "--format=%H%x1f%cs%x1f%s", "HEAD", "--", file)
    return [tuple(line.split("\x1f", 2)) for line in log.splitlines() if line.count("\x1f") == 2]


def _event(kind: str, file: str, name: str, identity: str, commit: tuple[str, str, str]) -> dict:
    sha, date, subject = commit
    match = PR_NUMBER.search(subject)
    return {"id": f"limit:{file}:{name}:{identity}:{sha[:12]}", "kind": kind, "registry": f"{file}:{name}",
            "identity": identity, "date": date, "commit": sha[:12],
            "subject": PR_NUMBER.sub("", subject).strip(), "pr": int(match.group(1)) if match else None}


def limit_changes(root: Path) -> dict:
    raised, added, removed = [], [], []
    lowered = 0
    started = []
    for file, name, fields, measure, kind in LIMITS:
        previous = None
        for commit in _commits(root, file):
            rows = {_key(row, fields): row for row in _load(git(root, "show", f"{commit[0]}:{file}",
                                                                allow_status=(128,)), name)}
            if previous is None:
                if rows:
                    previous = rows
                    started.append(commit[1])
                continue
            for identity in sorted(rows.keys() - previous.keys()):
                added.append({**_event(kind, file, name, identity, commit), "reason": rows[identity].get("reason")})
            removed.extend(_event(kind, file, name, identity, commit) for identity in sorted(previous.keys() - rows.keys()))
            for identity in sorted(rows.keys() & previous.keys()):
                before, after = previous[identity].get(measure), rows[identity].get(measure)
                if type(before) is int and type(after) is int and after > before:
                    raised.append({**_event(kind, file, name, identity, commit), "measure": measure,
                                   "from": before, "to": after, "reason": rows[identity].get("reason")})
                elif type(before) is int and type(after) is int and after < before:
                    lowered += 1
            previous = rows
    newest_first = lambda items: sorted(items, key=lambda item: (item["date"], item["id"]), reverse=True)
    return {"since": min(started) if started else None, "raised": newest_first(raised), "lowered": lowered,
            "added": newest_first(added), "removed": len(removed)}


def oversized_files(root: Path) -> dict:
    rows = _load((root / "scripts/production-file-sizes.json").read_text(encoding="utf-8"), "entries")
    items = [{"id": f"prod:{row['path']}", "path": row["path"], "bytes": row["bytes"],
              "over": row["bytes"] - CEILING_BYTES, "reason": row.get("reason")}
             for row in rows if isinstance(row.get("path"), str) and type(row.get("bytes")) is int]
    return {"ceiling": CEILING_BYTES, "items": sorted(items, key=lambda item: (-item["over"], item["path"]))}


def docs_over_budget(root: Path) -> dict:
    text = (root / check_doc_budgets.MANIFEST).read_text(encoding="utf-8")
    procedures = {row["path"] for row in _load(text, "procedurePrompts") if isinstance(row.get("path"), str)}
    items = []
    for row in _load(text, "exceptions"):
        if not isinstance(row.get("path"), str) or type(row.get("bytes")) is not int:
            continue
        section = row.get("section")
        if section == check_doc_budgets.GUIDE_FILE:
            budget = check_doc_budgets.GUIDE_BYTES
        elif section is not None:
            budget = check_doc_budgets.SECTION_BYTES
        else:
            budget = check_doc_budgets.file_budget(row["path"], procedures) or check_doc_budgets.SECTION_BYTES
        if row["bytes"] > budget:
            items.append({"id": f"doc:{row['path']}#{section or ''}", "path": row["path"], "section": section,
                          "bytes": row["bytes"], "budget": budget, "over": row["bytes"] - budget,
                          "reason": row.get("reason")})
    return {"items": sorted(items, key=lambda item: (-item["over"], item["path"]))}


def ruff_settings(root: Path) -> dict | None:
    try:
        import tomllib
        data = tomllib.loads((root / "ruff.toml").read_text(encoding="utf-8"))
    except (ImportError, OSError, ValueError):
        return None
    lint = data.get("lint", {}) if isinstance(data.get("lint"), dict) else {}
    return {"select": list(lint.get("select", [])), "ignore": list(lint.get("ignore", [])),
            "perFileIgnores": dict(lint.get("per-file-ignores", {}))}


def _selected(code: str, selectors: list[str]) -> bool:
    letters, digits = RULE_CODE.fullmatch(code).groups()
    for selector in selectors:
        match = RULE_CODE.fullmatch(selector)
        if selector == "ALL" or (match and match.group(1) == letters and digits.startswith(match.group(2))):
            return True
    return False


def _inactive(item: dict, ruff: dict | None) -> str | None:
    if item["type"] != "noqa" or not ruff or not ruff["select"]:
        return None
    codes = NOQA_CODES.findall(item["rule"])
    if codes and not any(_selected(code, ruff["select"]) for code in codes):
        return "ruff.toml does not enable this rule, so the annotation suppresses nothing"
    return None


def lint_exceptions(root: Path) -> dict:
    ruff = ruff_settings(root)
    found, unscanned = current_directives(root)
    inline = []
    for item in found:
        parts = Path(item["path"]).parts
        if any(part in ("tests", "__tests__", "test-fixtures", "fixtures") for part in parts):
            continue
        inline.append({"id": f"inline:{item['path']}:{item['line']}", **item, "inactive": _inactive(item, ruff)})
    recorded = _load((root / "scripts/python-lint.json").read_text(encoding="utf-8"), "entries")
    by_rule: Counter = Counter()
    for row in recorded:
        if isinstance(row.get("rule"), str) and type(row.get("count")) is int:
            by_rule[row["rule"]] += row["count"]
    return {"inline": inline, "unscanned": unscanned, "ruff": ruff,
            "recorded": {"total": sum(by_rule.values()), "files": len({row.get("path") for row in recorded}),
                         "byRule": dict(by_rule.most_common())}}


def accepted(root: Path) -> list[dict]:
    result = []
    for file, name, label, note in ACCEPTED:
        rows = _load((root / file).read_text(encoding="utf-8"), name)
        result.append({"registry": f"{file}:{name}", "label": label, "count": len(rows), "note": note})
    return result


def facts_id(facts: dict) -> str:
    body = {key: value for key, value in facts.items() if key not in ("factsId", "generatedAt")}
    return hashlib.sha256(json.dumps(body, sort_keys=True).encode("utf-8")).hexdigest()[:16]


def collect(root: Path, generated_at: str) -> dict:
    report = build_report(root, None, 0)
    head = git(root, "log", "-1", "--format=%h%x1f%cs").strip().split("\x1f")
    if len(head) != 2:
        raise ReportError("the checkout has no commits")
    try:
        facts = {
            "schemaVersion": FACTS_SCHEMA,
            "repository": {"head": head[0], "date": head[1], "url": repository_url(root)},
            "registries": [{"file": item["file"], "list": item["list"], "count": item["count"]}
                           for item in report["registries"]],
            "weakRows": report["weakRows"],
            "limitChanges": limit_changes(root),
            "oversizedFiles": oversized_files(root),
            "docsOverBudget": docs_over_budget(root),
            "lint": lint_exceptions(root),
            "accepted": accepted(root),
            "configSources": list(CONFIG_SOURCES),
            "uncovered": [item for item in report["uncovered"] if item["source"] not in REVIEWED_CONFIG],
            "analysisGuide": DOC_ANCHOR,
        }
    except OSError as error:
        raise ReportError(f"cannot read a registry ({error})") from error
    facts["factsId"] = facts_id(facts)
    facts["generatedAt"] = generated_at
    return facts
