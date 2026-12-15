from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import re

MANIFEST = Path("scripts/locking-contract-exceptions.json")
PY_ROOT = "tools/pivan-harness/"
RUST_ROOTS = ("src-tauri/src/", "src-tauri/crates/")
ALTERNATIVES = {"python": "git_mutation_lock with immediate refusal or a finite deadline",
                "rust": "writer_lock with immediate refusal or a finite deadline"}
PRIMITIVES = {
    "python": {"fcntl.flock", "fcntl.lockf", "fcntl.fcntl", "exclusive-create", "shared-adapter"},
    "rust": {"libc::flock", "libc::fcntl", "File lock", "exclusive-create", "shared-adapter"},
}
WAITS = {"immediate", "bounded", "unbounded", "unknown"}
KEY_FIELDS = ("path", "scope", "call", "primitive", "wait", "scopeFingerprint")
REVIEW_FIELDS = {"resource", "reason", "lifetimeOrder", "test"}
PATH = re.compile(r"[\w-]+(?:/[\w-]+)*\.[a-z]+", re.ASCII)
SCOPE = re.compile(r"(?:<module>|[a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*)*)", re.ASCII)


@dataclass(frozen=True)
class LockSite:
    path: str
    line: int
    scope: str
    call: str
    primitive: str
    wait: str
    fingerprint: str

    def key(self):
        return self.path, self.scope, self.call, self.primitive, self.wait, self.fingerprint


def fingerprint(syntax):
    return hashlib.sha256(json.dumps(syntax, ensure_ascii=True).encode("ascii")).hexdigest()


def unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("duplicate JSON field")
    return fields


def language(path):
    if path.startswith(PY_ROOT) and path.endswith(".py") and "tests" not in Path(path).parts:
        return "python"
    if (path.startswith(RUST_ROOTS) and path.endswith(".rs")
            and (path.startswith(RUST_ROOTS[0]) or "/src/" in path)
            and not path.endswith("/build.rs")):
        return "rust"
    raise ValueError(f"not a production locking source: {path!r}")


def owned_file(root, relative):
    if not PATH.fullmatch(relative):
        raise ValueError(f"not an exact repository path: {relative!r}")
    path = root / relative
    if path.resolve() != path or not path.is_file():
        raise ValueError(f"missing or redirected file: {relative}")
    return path


def read_exceptions(root):
    try:
        path = owned_file(root, str(MANIFEST))
        doc = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_fields)
        if (not isinstance(doc, dict) or set(doc) != {"schemaVersion", "exceptions"}
                or type(doc["schemaVersion"]) is not int or doc["schemaVersion"] != 1
                or not isinstance(doc["exceptions"], list)):
            raise ValueError("expected a version-1 locking exception inventory")
        rows = {}
        for index, row in enumerate(doc["exceptions"], 1):
            try:
                validate_row(row)
                key = tuple(row[field] for field in KEY_FIELDS)
                if key in rows:
                    raise ValueError("duplicate exception for the same site")
                rows[key] = row
            except ValueError as error:
                raise ValueError(f"exception #{index}: {error}") from error
        return rows
    except (OSError, ValueError, RuntimeError) as error:
        raise ValueError(f"{MANIFEST}: {error}") from error


def validate_row(row):
    if (not isinstance(row, dict) or set(row) != set(KEY_FIELDS) | REVIEW_FIELDS
            or not all(isinstance(value, str) and value.strip() for value in row.values())):
        raise ValueError("expected exact site, wait policy, rationale, lifetime/order and regression test")
    source = row["path"]
    if not PATH.fullmatch(source) or not SCOPE.fullmatch(row["scope"]):
        raise ValueError("path and scope must name one source site, not a pattern")
    lang = language(source)
    if row["primitive"] not in PRIMITIVES[lang] or row["wait"] not in WAITS - {"unknown"}:
        raise ValueError("invalid primitive or wait policy (unknown waits cannot be excepted)")
    if row["primitive"] == "shared-adapter" and row["wait"] != "unbounded":
        raise ValueError("a shared-adapter exception must identify its unbounded wait")
    if (not re.fullmatch(r"[0-9a-f]{64}", row["scopeFingerprint"])
            or not re.fullmatch(r"[a-zA-Z_]\w*(?:[ .:\w]*\w)?\s*\(.*\)", row["call"], re.ASCII)):
        raise ValueError("expected the exact call and a SHA-256 scope fingerprint")
    test, separator, symbol = row["test"].partition("::")
    valid_test = (test.startswith(PY_ROOT + "tests/") and test.endswith(".py")
                  and Path(test).name.startswith("test_") and symbol.startswith("test_")) if lang == "python" else (
                      test.startswith(RUST_ROOTS) and test.endswith(".rs"))
    if (not separator or not PATH.fullmatch(test) or not valid_test
            or not re.fullmatch(r"[a-zA-Z_]\w*", symbol, re.ASCII)):
        raise ValueError("test must be an exact same-language test path::function reference")


def check_sites(root, lang, sites, has_test):
    exceptions = {key: row for key, row in read_exceptions(root).items() if language(key[0]) == lang}
    errors = []
    counts = Counter(site.key() for site in sites)
    for key, row in exceptions.items():
        if not counts[key]:
            errors.append(f"{MANIFEST}: stale locking exception for {row['path']} ({row['scope']}): "
                          f"{row['call']}; remove the unused permission or review the changed site")
        relative, symbol = row["test"].split("::")
        try:
            if not has_test(owned_file(root, relative), symbol):
                raise ValueError("no unique test with that name")
        except (OSError, ValueError, SyntaxError, RuntimeError) as error:
            errors.append(f"{MANIFEST}: unresolved regression test {row['test']}: {error}")
    for site in sites:
        key = site.key()
        if key in exceptions and counts[key] == 1:
            continue
        rule = {"unbounded": "unbounded locking wait", "unknown": "unverified lock wait"}.get(
            site.wait, "direct lock acquisition")
        detail = "; more than one occurrence matches a single exception" if key in exceptions else ""
        errors.append(f"{site.path}:{site.line}: {rule} ({site.primitive}, {site.scope}): "
                      f"{site.call}; use {ALTERNATIVES[lang]}{detail}")
    return errors
