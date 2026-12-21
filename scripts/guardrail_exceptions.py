#!/usr/bin/env python3
"""Report every registered guardrail exception and inline suppression.

Read-only and advisory: it lists registry rows with counts, the rows added,
removed or changed since a Git ref, weakly justified and oldest rows, and an
inventory of inline suppression directives. It never fails on what it finds;
it exits nonzero only when it cannot read its inputs.

--facts and --html write a review page outside the checkout. The page's verdict,
takeaways and notes come from an --analysis file written from the facts; see
docs/guardrail-exceptions.md#guardrail-exception-report.
"""
from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import dataclass
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

sys.dont_write_bytecode = True

from scripts.guardrail_suppressions import SUPPRESSION_TYPES, InventoryError, inventory


@dataclass(frozen=True)
class Registry:
    file: str
    list: str
    identity: tuple[str, ...]
    optional: tuple[str, ...] = ()

    @property
    def name(self) -> str:
        return f"{self.file}:{self.list}"


REGISTRIES = (
    Registry("tools/pivan-harness/harness-layers.json", "flagAllowlist", ("flag", "module")),
    Registry("tools/pivan-harness/harness-layers.json", "sizes", ("module",)),
    Registry("frontend-tooling/frontend-decisions.json", "flagAllowlist", ("flag", "path")),
    Registry("frontend-tooling/frontend-decisions.json", "sizes", ("path",)),
    Registry("docs/doc-budgets.json", "exceptions", ("path",), ("section",)),
    Registry("docs/doc-budgets.json", "procedurePrompts", ("path",)),
    Registry("scripts/production-file-sizes.json", "entries", ("path",)),
    Registry("scripts/python-dead-code.json", "entries", ("path", "kind", "symbol")),
    Registry("scripts/python-lint.json", "entries", ("path", "rule")),
    Registry("scripts/rust-lint.json", "entries", ("path", "lint")),
    Registry("scripts/script-test-enrollment-exceptions.json", "entries", ("path",)),
    Registry("src-tauri/rust-layers.json", "flagAllowlist", ("flag", "path")),
    Registry("src-tauri/rust-layers.json", "sizes", ("path",)),
)

UNCOVERED = (
    {"source": "eslint.config.mjs",
     "note": "per-file rule overrides and ignores, including any complexity hotspot baseline (ADR 0015)"},
    {"source": "scripts/check-rust-backend-guardrails.py",
     "note": "hard-coded allow-sets and allowlists inside the checker"},
    {"source": "ruff.toml", "note": "global and per-file rule ignores"},
    {"source": ".knip.json", "note": "ignored files and dependencies"},
    {"source": "src-tauri/backend-ownership.json", "note": "allowed dependencies between Rust backend modules"},
    {"source": "frontend-tooling/frontend-test-types.json", "note": "legacy frontend tests without a declared test type"},
)

MIN_REASON_WORDS = 4
REPEATED_REASON_ROWS = 5
REPEATED_REASON_MAX_WORDS = 9
GENERIC_REASONS = frozenset({
    "baseline", "existing", "existing code", "existing file", "existing owner", "false positive",
    "grandfathered", "ignore", "known issue", "legacy", "legacy code", "n/a", "na", "needed",
    "none", "ok", "required", "temporary", "wip",
})
PLACEHOLDER_WORD = re.compile(r"\b(?:todo|tbd|fixme|xxx)\b", re.IGNORECASE)


class ReportError(Exception):
    pass


def git(root: Path, *args: str, allow_status: tuple[int, ...] = ()) -> str:
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True,
                            encoding="utf-8", errors="replace")
    if result.returncode and result.returncode not in allow_status:
        detail = result.stderr.strip().splitlines()
        raise ReportError(f"git {args[0]} failed: {detail[0] if detail else result.returncode}")
    return result.stdout


def check_checkout(root: Path) -> None:
    result = subprocess.run(["git", "-C", str(root), "rev-parse", "--show-toplevel"],
                            capture_output=True, text=True)
    if result.returncode:
        raise ReportError(f"{root}: not a Git checkout")


def resolve_ref(root: Path, ref: str) -> str:
    result = subprocess.run(["git", "-C", str(root), "rev-parse", "--verify", "--quiet",
                             "--end-of-options", f"{ref}^{{commit}}"], capture_output=True, text=True)
    if result.returncode or not result.stdout.strip():
        raise ReportError(f"unknown Git ref {ref!r}")
    return result.stdout.strip()


def parse_rows(text: str, registry: Registry, where: str, missing_ok: bool = False) -> list[dict]:
    try:
        data = json.loads(text)
    except ValueError as error:
        raise ReportError(f"{where}: malformed JSON ({error})") from error
    rows = data.get(registry.list) if isinstance(data, dict) else None
    if rows is None and missing_ok and isinstance(data, dict):
        return []
    if not isinstance(rows, list):
        raise ReportError(f"{where}: expected a {registry.list!r} array")
    for index, row in enumerate(rows, 1):
        if not has_identity(registry, row):
            raise ReportError(f"{where}: {registry.list} row {index} lacks string "
                              f"{', '.join(registry.identity)}")
    return rows


def has_identity(registry: Registry, row: object) -> bool:
    return (isinstance(row, dict) and all(isinstance(row.get(key), str) for key in registry.identity)
            and all(isinstance(row.get(key), (str, type(None))) for key in registry.optional))


def identity(registry: Registry, row: dict) -> str:
    keys = (*registry.identity, *registry.optional)
    return " :: ".join(row[key] for key in keys if row.get(key) is not None)


def current_rows(root: Path, registry: Registry) -> list[dict]:
    try:
        text = (root / registry.file).read_text(encoding="utf-8")
    except OSError as error:
        raise ReportError(f"{registry.file}: cannot read ({error.strerror or error})") from error
    return parse_rows(text, registry, registry.file)


def ref_rows(root: Path, commit: str, ref: str, registry: Registry) -> list[dict]:
    listed = git(root, "ls-tree", "--name-only", commit, "--", registry.file)
    if not listed.strip():
        return []
    return parse_rows(git(root, "show", f"{commit}:{registry.file}"), registry, f"{ref}:{registry.file}",
                      missing_ok=True)


def diff_rows(registry: Registry, now: list[dict], before: list[dict]) -> dict:
    after_by_id = {identity(registry, row): row for row in now}
    before_by_id = {identity(registry, row): row for row in before}
    changed = []
    for key in sorted(after_by_id.keys() & before_by_id.keys()):
        old, new = before_by_id[key], after_by_id[key]
        fields = {name: [old.get(name), new.get(name)] for name in sorted(old.keys() | new.keys())
                  if old.get(name) != new.get(name)}
        if fields:
            changed.append({"identity": key, "fields": fields})
    return {
        "added": [{"identity": key, "row": after_by_id[key]} for key in sorted(after_by_id.keys() - before_by_id.keys())],
        "removed": [{"identity": key, "row": before_by_id[key]} for key in sorted(before_by_id.keys() - after_by_id.keys())],
        "changed": changed,
        "netDelta": len(now) - len(before),
    }


def normalized_reason(row: dict) -> str:
    reason = row.get("reason")
    return " ".join(reason.split()) if isinstance(reason, str) else ""


def reason_problem(reason: str) -> str | None:
    if not reason:
        return "missing reason"
    if reason.lower().rstrip(".") in GENERIC_REASONS or PLACEHOLDER_WORD.search(reason):
        return f"generic reason: {reason!r}"
    if len(reason.split()) < MIN_REASON_WORDS:
        return f"short reason: {reason!r}"
    return None


def weak_rows(rows_by_registry: dict[Registry, list[dict]]) -> list[dict]:
    repeats = Counter(normalized_reason(row).lower() for rows in rows_by_registry.values()
                      for row in rows if normalized_reason(row))
    found = []
    for registry, rows in rows_by_registry.items():
        for row in rows:
            reason = normalized_reason(row)
            count = repeats[reason.lower()]
            problem = reason_problem(reason)
            if problem is None and count >= REPEATED_REASON_ROWS and len(reason.split()) <= REPEATED_REASON_MAX_WORDS:
                problem = f"repeated reason ({count} rows): {reason!r}"
            if problem is not None:
                found.append({"registry": registry.name, "identity": identity(registry, row), "problem": problem})
    return found


def first_seen(root: Path, registries: list[Registry]) -> dict[tuple[str, str], tuple[str, str]]:
    seen: dict[tuple[str, str], tuple[str, str]] = {}
    if subprocess.run(["git", "-C", str(root), "rev-parse", "--verify", "--quiet", "HEAD"],
                      capture_output=True).returncode:
        return seen
    for file in sorted({registry.file for registry in registries}):
        owners = [registry for registry in registries if registry.file == file]
        history = git(root, "log", "--reverse", "--format=%H %cs", "HEAD", "--", file).split("\n")
        for line in filter(None, history):
            commit, date = line.split(" ", 1)
            try:
                data = json.loads(git(root, "show", f"{commit}:{file}", allow_status=(128,)) or "null")
            except ValueError:
                continue
            for registry in owners:
                rows = data.get(registry.list) if isinstance(data, dict) else None
                for row in rows if isinstance(rows, list) else []:
                    if has_identity(registry, row):
                        seen.setdefault((registry.name, identity(registry, row)), (commit[:12], date))
    return seen


def oldest_rows(root: Path, rows_by_registry: dict[Registry, list[dict]], limit: int) -> list[dict]:
    if limit <= 0:
        return []
    seen = first_seen(root, list(rows_by_registry))
    aged = []
    for registry, rows in rows_by_registry.items():
        for row in rows:
            key = identity(registry, row)
            commit, date = seen.get((registry.name, key), (None, None))
            aged.append({"registry": registry.name, "identity": key, "firstCommit": commit, "date": date})
    aged.sort(key=lambda item: (item["date"] is None, item["date"] or "", item["registry"], item["identity"]))
    return aged[:limit]


def suppression_inventory(root: Path, commit: str | None) -> dict:
    try:
        return inventory(root, commit)
    except InventoryError as error:
        raise ReportError(str(error)) from error


def build_report(root: Path, since: str | None = None, oldest: int = 10) -> dict:
    check_checkout(root)
    commit = resolve_ref(root, since) if since else None
    rows_by_registry = {registry: current_rows(root, registry) for registry in REGISTRIES}
    registries = []
    for registry, rows in rows_by_registry.items():
        entry = {"file": registry.file, "list": registry.list, "count": len(rows),
                 "added": [], "removed": [], "changed": [], "netDelta": None}
        if commit:
            entry.update(diff_rows(registry, rows, ref_rows(root, commit, since, registry)))
        registries.append(entry)
    return {
        "ref": since,
        "registries": registries,
        "weakRows": weak_rows(rows_by_registry),
        "oldest": oldest_rows(root, rows_by_registry, oldest),
        "suppressions": suppression_inventory(root, commit),
        "uncovered": list(UNCOVERED),
    }


def signed(value: int) -> str:
    return f"{value:+d}"


def render_row_changes(lines: list[str], report: dict) -> None:
    lines.extend(["", f"Changes since {report['ref']}"])
    before = len(lines)
    for entry in report["registries"]:
        name = f"{entry['file']}:{entry['list']}"
        lines.extend(f"  + {name}  {item['identity']}" for item in entry["added"])
        lines.extend(f"  - {name}  {item['identity']}" for item in entry["removed"])
        for item in entry["changed"]:
            fields = ", ".join(f"{field} {json.dumps(old)} -> {json.dumps(new)}"
                               for field, (old, new) in item["fields"].items())
            lines.append(f"  ~ {name}  {item['identity']}  ({fields})")
    if len(lines) == before:
        lines.append("  no registry rows added, removed or changed")


def render_weak(lines: list[str], weak: list[dict]) -> None:
    lines.extend(["", f"Weak reasons ({len(weak)} rows, advisory)"])
    groups: dict[tuple[str, str], list[str]] = {}
    for item in weak:
        groups.setdefault((item["problem"], item["registry"]), []).append(item["identity"])
    for (problem, registry), identities in groups.items():
        if problem.startswith("repeated reason"):
            lines.append(f"  {registry}  {len(identities)} rows: {problem}")
        else:
            lines.extend(f"  {registry}  {key}: {problem}" for key in identities)
    if not weak:
        lines.append("  none")


def render_suppressions(lines: list[str], suppressions: dict, since: str | None) -> None:
    total = sum(suppressions["byType"].values())
    delta = suppressions["delta"]
    suffix = f", {signed(sum(delta['byType'].values()))} since {since}" if delta else ""
    lines.extend(["", f"Inline suppressions ({total} in {len(suppressions['byFile'])} files{suffix})"])
    for kind in SUPPRESSION_TYPES:
        files = sum(1 for counts in suppressions["byFile"].values() if kind in counts)
        change = f"  ({signed(delta['byType'][kind])})" if delta else ""
        lines.append(f"  {kind:<18}{suppressions['byType'][kind]:>4} in {files} files{change}")
    lines.append("  By file:")
    for path, counts in suppressions["byFile"].items():
        parts = ", ".join(f"{kind} {count}" for kind, count in counts.items())
        change = delta["byFile"].get(path) if delta else None
        note = f"  ({', '.join(f'{kind} {signed(n)}' for kind, n in change.items())})" if change else ""
        lines.append(f"    {path}: {parts}{note}")
    if delta:
        for path, change in delta["byFile"].items():
            if path not in suppressions["byFile"]:
                lines.append(f"    {path}: none now  ({', '.join(f'{kind} {signed(n)}' for kind, n in change.items())})")
    for path in suppressions["unscanned"]:
        lines.append(f"  not scanned (unparseable): {path}")


def byte_limit_changes(registries: list[dict]) -> Counter:
    changes: Counter = Counter()
    for entry in registries:
        for item in entry["changed"]:
            old, new = item["fields"].get("bytes", (None, None))
            if type(old) is int and type(new) is int:
                changes["raised" if new > old else "lowered"] += 1
    return changes


def render_text(report: dict) -> str:
    total = sum(entry["count"] for entry in report["registries"])
    head = f"Guardrail exceptions: {total} registry rows in {len(report['registries'])} lists"
    if report["ref"]:
        net = sum(entry["netDelta"] for entry in report["registries"])
        added = sum(len(entry["added"]) for entry in report["registries"])
        removed = sum(len(entry["removed"]) for entry in report["registries"])
        changed = sum(len(entry["changed"]) for entry in report["registries"])
        head += f"; since {report['ref']}: +{added} -{removed} ~{changed}, net {signed(net)}"
        byte_limits = byte_limit_changes(report["registries"])
        head += f"; byte limits: {byte_limits['raised']} raised, {byte_limits['lowered']} lowered"
    lines = [head, "", "Registries"]
    width = max(len(f"{entry['file']}:{entry['list']}") for entry in report["registries"])
    for entry in report["registries"]:
        net = f"  net {signed(entry['netDelta'])}" if entry["netDelta"] is not None else ""
        lines.append(f"  {entry['file'] + ':' + entry['list']:<{width}}{entry['count']:>5}{net}")
    if report["ref"]:
        render_row_changes(lines, report)
    render_weak(lines, report["weakRows"])
    lines.extend(["", f"Oldest rows ({len(report['oldest'])})"])
    for item in report["oldest"]:
        when = f"{item['date']}  {item['firstCommit']}" if item["date"] else "unknown age (uncommitted)"
        lines.append(f"  {when}  {item['registry']}  {item['identity']}")
    render_suppressions(lines, report["suppressions"], report["ref"])
    lines.extend(["", "Not read by this report (exceptions may also live here)"])
    lines.extend(f"  {item['source']}: {item['note']}" for item in report["uncovered"])
    return "\n".join(lines) + "\n"


def output_path(root: Path, value: str) -> Path:
    path = Path(value).expanduser().resolve()
    if path.is_relative_to(root.resolve()):
        raise ReportError(f"{value}: write outside the checkout; this report never writes to the repository")
    if not path.parent.is_dir():
        raise ReportError(f"{value}: the parent directory does not exist")
    return path


def write_outputs(root: Path, args: argparse.Namespace) -> None:
    from datetime import datetime, timezone

    from scripts import guardrail_report_analysis, guardrail_report_facts, guardrail_report_html

    facts_path = output_path(root, args.facts) if args.facts else None
    html_path = output_path(root, args.html) if args.html else None
    facts = guardrail_report_facts.collect(root, datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
    analysis, state = (None, "missing")
    if html_path:
        analysis, state = guardrail_report_analysis.load(Path(args.analysis) if args.analysis else None, facts)
    if facts_path:
        facts_path.write_text(json.dumps(facts, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        print(f"facts {facts['factsId']}: {facts_path}")
    if html_path:
        html_path.write_text(guardrail_report_html.render(facts, analysis, state), encoding="utf-8")
        print(f"html ({'analysis ' + state}): {html_path}")
    if html_path and state != "current":
        print(f"guardrail_exceptions: analysis {state}; the page shows measurements only. "
              f"Write the analysis as described in {guardrail_report_facts.DOC_ANCHOR}.", file=sys.stderr)


def main(argv: list[str] | None = None, root: Path = ROOT) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--since", metavar="REF", help="also show additions, removals and changes since this Git ref")
    parser.add_argument("--oldest", metavar="N", type=int, default=10, help="number of oldest rows to list (default: 10)")
    parser.add_argument("--json", action="store_true", help="print the report as JSON")
    parser.add_argument("--facts", metavar="PATH", help="write the review measurements as JSON for an analysis")
    parser.add_argument("--html", metavar="PATH", help="write the review page as HTML")
    parser.add_argument("--analysis", metavar="PATH", help="analysis JSON with the verdict, takeaways and notes for --html")
    args = parser.parse_args(argv)
    if args.analysis and not args.html:
        parser.error("--analysis needs --html")
    if (args.facts or args.html) and (args.since or args.json):
        parser.error("--facts and --html cannot be combined with --since or --json")
    try:
        if args.facts or args.html:
            write_outputs(root, args)
            return 0
        report = build_report(root, args.since, args.oldest)
    except ReportError as error:
        print(f"guardrail_exceptions: {error}", file=sys.stderr)
        return 1
    sys.stdout.write(json.dumps(report, indent=2, sort_keys=True) + "\n" if args.json else render_text(report))
    return 0


if __name__ == "__main__":
    sys.exit(main())
