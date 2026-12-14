from __future__ import annotations

from collections import Counter
from pathlib import Path, PurePosixPath
import re
import subprocess
import tokenize

from scripts.check_no_comments import LANGUAGES, scan

SUPPRESSION_TYPES = ("eslint-disable", "@ts-ignore", "@ts-expect-error", "noqa", "type: ignore",
                     "pragma: no cover", "rust allow", "rust expect")
LANGUAGE_NAMES = {"js": "JS/TS", "jsx": "JS/TS", "python": "Python", "rust": "Rust"}
COMMENT_PATTERNS = {
    "js": (("eslint-disable", re.compile(r"eslint-disable")),
           ("@ts-ignore", re.compile(r"@ts-ignore\b")),
           ("@ts-expect-error", re.compile(r"@ts-expect-error\b"))),
    "python": (("noqa", re.compile(r"#\s*noqa\b")),
               ("type: ignore", re.compile(r"#\s*type:\s*ignore\b")),
               ("pragma: no cover", re.compile(r"#\s*pragma:\s*no\s+cover\b"))),
}
RUST_ATTRIBUTE = re.compile(r"^[ \t]*#!?\[(allow|expect)\(", re.MULTILINE)
RUST_REASON = re.compile(r'reason\s*=\s*"((?:[^"\\]|\\.)*)"')
RULE_AND_REASON = {
    "eslint-disable": re.compile(r"eslint-disable(?:-next-line|-line)?\s*([^\s*]*)(?:[^-]*--\s*(.*?))?\s*(?:\*/)?$"),
    "@ts-ignore": re.compile(r"(@ts-ignore)\s*(.*?)\s*(?:\*/)?$"),
    "@ts-expect-error": re.compile(r"(@ts-expect-error)\s*(.*?)\s*(?:\*/)?$"),
    "noqa": re.compile(r"#\s*noqa\b:?\s*([A-Z0-9, ]*[A-Z0-9])?\s*(.*)$"),
    "type: ignore": re.compile(r"#\s*type:\s*ignore(\[[^\]]*\])?\s*(.*)$"),
    "pragma: no cover": re.compile(r"#\s*pragma:\s*no\s+cover()\s*(.*)$"),
}
CANDIDATE = r"eslint-disable|@ts-ignore|@ts-expect-error|noqa|type:[[:space:]]*ignore|pragma:|#!?\[(allow|expect)\("
SCANNED_SUFFIXES = tuple(sorted(suffix for suffix, language in LANGUAGES.items()
                                if language in ("js", "jsx", "python", "rust")))


class InventoryError(Exception):
    pass


def _git(root: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["git", "-C", str(root), *args], capture_output=True)


def _candidates(root: Path, commit: str | None) -> list[str]:
    scope, tree = ([], [commit]) if commit else (["--untracked"], [])
    result = _git(root, "grep", *scope, "-l", "-z", "-I", "-E", CANDIDATE, *tree, "--",
                  *(f"*{suffix}" for suffix in SCANNED_SUFFIXES))
    if result.returncode not in (0, 1):
        raise InventoryError(f"git grep failed: {result.stderr.decode('utf-8', 'replace').strip()}")
    prefix = f"{commit}:" if commit else ""
    names = result.stdout.decode("utf-8", "surrogateescape").split("\0")
    return sorted(name[len(prefix):] for name in names if name)


def _read(root: Path, commit: str | None, path: str) -> str:
    if commit is None:
        return (root / path).read_text(encoding="utf-8")
    result = _git(root, "show", f"{commit}:{path}")
    if result.returncode:
        raise OSError(result.stderr.decode("utf-8", "replace").strip())
    return result.stdout.decode("utf-8")


def _rust_attributes(text: str) -> list[tuple[str, int, str]]:
    found = []
    for match in RUST_ATTRIBUTE.finditer(text):
        end = text.find(")]", match.end())
        body = " ".join(text[match.start():len(text) if end < 0 else end + 2].split())
        found.append((f"rust {match.group(1)}", text.count("\n", 0, match.start()) + 1, body))
    return found


def _comment_directives(path: str, text: str, language: str | None) -> list[tuple[str, int, str]]:
    patterns = COMMENT_PATTERNS.get("js" if language == "jsx" else language, ())
    if not patterns:
        return []
    found = []
    for comment in scan(path, text):
        if not comment.allowed or comment.kind == "shebang":
            continue
        body = " ".join(text[comment.start:comment.end].split())
        line = text.count("\n", 0, comment.start) + 1
        found.extend((kind, line, body) for kind, pattern in patterns if pattern.search(body))
    return found


def _rule_and_reason(kind: str, body: str) -> tuple[str, str]:
    if kind.startswith("rust "):
        inner = body[body.find("(") + 1:body.rfind(")]") if body.endswith(")]") else len(body)]
        reason = RUST_REASON.search(inner)
        rules = RUST_REASON.sub("", inner).replace(",", " ").split()
        return " ".join(rules), reason.group(1) if reason else ""
    match = RULE_AND_REASON[kind].search(body)
    if not match:
        return "", ""
    return (match.group(1) or "").strip(), (match.group(2) or "").strip(" -:\u2013\u2014")


def directives(path: str, text: str) -> list[dict]:
    language = LANGUAGES.get(PurePosixPath(path).suffix)
    found = _rust_attributes(text) if language == "rust" else _comment_directives(path, text, language)
    result = []
    for kind, line, body in sorted(found, key=lambda item: item[1]):
        rule, reason = _rule_and_reason(kind, body)
        result.append({"path": path, "line": line, "language": LANGUAGE_NAMES[language], "type": kind,
                       "rule": rule, "reason": reason})
    return result


def count_file(path: str, text: str) -> Counter:
    return Counter(item["type"] for item in directives(path, text)) if path_language(path) else Counter()


def path_language(path: str) -> str | None:
    return LANGUAGE_NAMES.get(LANGUAGES.get(PurePosixPath(path).suffix))


def _scan_tree(root: Path, commit: str | None) -> tuple[list[dict], list[str]]:
    found, unscanned = [], []
    for path in _candidates(root, commit):
        try:
            found.extend(directives(path, _read(root, commit, path)))
        except (OSError, UnicodeDecodeError, SyntaxError, ValueError, tokenize.TokenError):
            unscanned.append(path)
    return found, unscanned


def current_directives(root: Path) -> tuple[list[dict], list[str]]:
    return _scan_tree(root, None)


def _by_file(root: Path, commit: str | None) -> tuple[dict[str, Counter], list[str]]:
    found, unscanned = _scan_tree(root, commit)
    counts: dict[str, Counter] = {}
    for item in found:
        counts.setdefault(item["path"], Counter())[item["type"]] += 1
    return counts, unscanned


def _ordered(counts: Counter) -> dict[str, int]:
    return {kind: counts[kind] for kind in SUPPRESSION_TYPES if counts.get(kind)}


def _totals(by_file: dict[str, Counter]) -> Counter:
    total: Counter = Counter()
    for counts in by_file.values():
        total.update(counts)
    return total


def inventory(root: Path, commit: str | None = None) -> dict:
    now, unscanned = _by_file(root, None)
    before = _by_file(root, commit)[0] if commit else None
    totals = _totals(now)
    report = {
        "byType": {kind: totals[kind] for kind in SUPPRESSION_TYPES},
        "byFile": {path: _ordered(counts) for path, counts in sorted(now.items())},
        "delta": None,
        "unscanned": unscanned,
    }
    if before is not None:
        old = _totals(before)
        files = {}
        for path in sorted(now.keys() | before.keys()):
            change = {kind: now.get(path, Counter())[kind] - before.get(path, Counter())[kind]
                      for kind in SUPPRESSION_TYPES}
            change = {kind: value for kind, value in change.items() if value}
            if change:
                files[path] = change
        report["delta"] = {"byType": {kind: totals[kind] - old[kind] for kind in SUPPRESSION_TYPES},
                           "byFile": files}
    return report
