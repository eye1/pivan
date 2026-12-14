from __future__ import annotations

from collections import Counter
from pathlib import Path, PurePosixPath
import re
import subprocess
import tokenize

from scripts.check_no_comments import LANGUAGES, scan

SUPPRESSION_TYPES = ("eslint-disable", "@ts-ignore", "@ts-expect-error", "noqa", "type: ignore",
                     "pragma: no cover", "rust allow")
COMMENT_PATTERNS = {
    "js": (("eslint-disable", re.compile(r"eslint-disable")),
           ("@ts-ignore", re.compile(r"@ts-ignore\b")),
           ("@ts-expect-error", re.compile(r"@ts-expect-error\b"))),
    "python": (("noqa", re.compile(r"#\s*noqa\b")),
               ("type: ignore", re.compile(r"#\s*type:\s*ignore\b")),
               ("pragma: no cover", re.compile(r"#\s*pragma:\s*no\s+cover\b"))),
}
RUST_ALLOW = re.compile(r"^[ \t]*#!?\[allow\(", re.MULTILINE)
CANDIDATE = r"eslint-disable|@ts-ignore|@ts-expect-error|noqa|type:[[:space:]]*ignore|pragma:|#!?\[allow\("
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


def count_file(path: str, text: str) -> Counter:
    language = LANGUAGES.get(PurePosixPath(path).suffix)
    counts: Counter = Counter()
    if language == "rust":
        counts["rust allow"] = len(RUST_ALLOW.findall(text))
    patterns = COMMENT_PATTERNS.get("js" if language == "jsx" else language, ())
    if patterns:
        for comment in scan(path, text):
            if not comment.allowed or comment.kind == "shebang":
                continue
            body = text[comment.start:comment.end]
            counts.update(kind for kind, pattern in patterns if pattern.search(body))
    return +counts


def _by_file(root: Path, commit: str | None) -> tuple[dict[str, Counter], list[str]]:
    found, unscanned = {}, []
    for path in _candidates(root, commit):
        try:
            counts = count_file(path, _read(root, commit, path))
        except (OSError, UnicodeDecodeError, SyntaxError, ValueError, tokenize.TokenError):
            unscanned.append(path)
            continue
        if counts:
            found[path] = counts
    return found, unscanned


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
