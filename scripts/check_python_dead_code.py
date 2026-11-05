#!/usr/bin/env python3
"""Production-only Vulture ratchet. Never imports or executes scan inputs."""
from __future__ import annotations

import argparse
import ast
from collections import Counter
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import time
import tokenize

CONFIG = "scripts/python-dead-code.json"
PIN_FILE = Path(__file__).with_name("python-dead-code-requirements.txt")
IDENTITY = {"path", "kind", "symbol", "fingerprint"}
ENTRY_FIELDS = IDENTITY | {"disposition", "reason"}
TEST_DIRECTORIES = {"tests", "__tests__", "test-fixtures", "fixtures"}


class CheckError(Exception):
    """An incomplete scan or invalid acceptance configuration."""


def scanner():
    pins = [line for line in PIN_FILE.read_text().splitlines()
            if line.strip() and not line.startswith("#")]
    if len(pins) != 1 or not re.fullmatch(r"vulture==[0-9]+\.[0-9]+(?:\.[0-9]+)?", pins[0]):
        raise CheckError(f"invalid scanner pin: {PIN_FILE}")
    version = pins[0].split("==")[1]
    try:
        import vulture
    except ImportError as error:
        raise CheckError("Vulture unavailable. Use Python 3.12 in a checkout-local venv; "
                         "install scripts/python-dead-code-requirements.txt with that interpreter. "
                         "Reinstalling Pivan does not provision this development tool.") from error
    if vulture.__version__ != version:
        raise CheckError(f"Vulture version {vulture.__version__}; expected {version}. "
                         "Install scripts/python-dead-code-requirements.txt in the selected venv.")
    return vulture.Vulture(), version


def git(root, *args):
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True)
    if result.returncode:
        raise CheckError(f"Git discovery failed ({' '.join(args)}): "
                         + result.stderr.decode(errors="replace").strip())
    return result.stdout


def test_only(path):
    p = PurePosixPath(path)
    return (bool(TEST_DIRECTORIES.intersection(p.parts[:-1]))
            or p.name == "conftest.py" or p.name.startswith("test_")
            or p.name.endswith("_test.py"))


def regular_path(root, relative):
    p = PurePosixPath(relative)
    if p.is_absolute() or ".." in p.parts or str(p) != relative or not p.parts:
        raise CheckError(f"invalid relative input: {relative}")
    current = root
    for part in p.parts:
        current /= part
        if current.is_symlink():
            raise CheckError(f"symlink scan/config input refused: {relative}")
    if not current.is_file():
        raise CheckError(f"missing/nonregular input: {relative}; stage intentional deletions")
    return current


def inventory(root):
    top = Path(git(root, "rev-parse", "--show-toplevel").decode().strip()).resolve()
    if top != root:
        raise CheckError("scan root must be the exact Git checkout root")
    raw = git(root, "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "*.py")
    paths = sorted(set(filter(None, raw.decode("utf-8").split("\0"))))
    production = [path for path in paths if not test_only(path)]
    excluded = [path for path in paths if test_only(path)]
    if not production:
        raise CheckError("empty production Python inventory; refusing incomplete scan")
    return production, excluded


def owner_nodes(tree):
    """Index source statements and their lexical owners, not a reachability graph."""
    nodes = []

    def visit(node, scope):
        if isinstance(node, ast.stmt):
            start = min([node.lineno] + [d.lineno for d in getattr(node, "decorator_list", [])])
            nodes.append((node, scope, start))
        child_scope = scope
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            child_scope = (*scope, node.name)
        for child in ast.iter_child_nodes(node):
            visit(child, child_scope)

    visit(tree, ())
    return nodes


def finding_identity(item, nodes, root):
    choices = [(node, scope) for node, scope, start in nodes
               if start <= item.first_lineno and node.end_lineno >= item.last_lineno]
    if item.typ in {"function", "method", "property", "class"}:
        choices = [(node, scope) for node, scope in choices
                   if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
                   and node.name == item.name]
    if not choices and item.typ == "unreachable_code":
        covered = [(node, scope) for node, scope, start in nodes
                   if item.first_lineno <= start and node.end_lineno <= item.last_lineno]
        outer = [(node, scope) for node, scope in covered if not any(
            parent is not node and node in ast.walk(parent) for parent, _scope in covered)]
        if outer:
            choices = [(ast.Module(body=[node for node, _scope in outer], type_ignores=[]), outer[0][1])]
    if not choices:
        raise CheckError(f"cannot bind scanner finding to source: {item.filename}:{item.first_lineno}")
    node, scope = min(choices, key=lambda pair: (getattr(pair[0], "end_lineno", 0) - getattr(pair[0], "lineno", 0),
                                                sum(1 for _ in ast.walk(pair[0]))))
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and item.typ not in {"function", "method", "property", "class"}:
        scope = (*scope, node.name)
    content = ast.dump(node, annotate_fields=True, include_attributes=False)
    return {"path": item.filename.relative_to(root).as_posix(), "kind": item.typ,
            "symbol": ".".join((*scope, item.name)),
            "fingerprint": hashlib.sha256(content.encode()).hexdigest()}


def identity(entry):
    return tuple(entry[key] for key in sorted(IDENTITY))


def analyze(root, tool, paths):
    indexed = {}
    for relative in paths:
        path = regular_path(root, relative)
        with tokenize.open(path) as stream:
            source = stream.read()
        tree = ast.parse(source, filename=relative, type_comments=True)
        indexed[relative] = owner_nodes(tree)
        # scan(), unlike scavenge(), does not inject package-provided synthetic
        # usage whitelists. Only the selected production ASTs supply usage names.
        tool.scan(source, filename=str(path))
        if tool.exit_code:
            raise CheckError(f"Vulture could not parse {relative}; see scanner diagnostic")
    findings = []
    for item in tool.get_unused_code(min_confidence=60):
        relative = item.filename.relative_to(root).as_posix()
        record = finding_identity(item, indexed[relative], root)
        record.update(line=item.first_lineno, confidence=item.confidence)
        findings.append(record)
    counts = Counter(identity(entry) for entry in findings)
    if any(count != 1 for count in counts.values()):
        raise CheckError("ambiguous duplicate finding identity; split indistinguishable definitions before baselining")
    return sorted(findings, key=lambda entry: (entry["path"], entry["line"], entry["symbol"], entry["kind"]))


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise CheckError(f"duplicate configuration key: {key}")
        result[key] = value
    return result


def dispositions(root):
    config_path = regular_path(root, CONFIG)
    config = json.loads(config_path.read_text(), object_pairs_hook=unique_object)
    if (not isinstance(config, dict) or set(config) != {"schemaVersion", "entries"}
            or type(config["schemaVersion"]) is not int or config["schemaVersion"] != 1
            or not isinstance(config["entries"], list)):
        raise CheckError(f"invalid {CONFIG}: expected schemaVersion 1 and entries array")
    accepted = {}
    for entry in config["entries"]:
        if (not isinstance(entry, dict) or set(entry) != ENTRY_FIELDS
                or any(not isinstance(value, str) or not value.strip() for value in entry.values())
                or entry["disposition"] not in {"debt", "dynamic"}
                or not re.fullmatch(r"[a-f0-9]{64}", entry["fingerprint"])):
            raise CheckError(f"malformed disposition in {CONFIG}: {entry!r}")
        regular_path(root, entry["path"])
        if test_only(entry["path"]) or not entry["path"].endswith(".py"):
            raise CheckError(f"disposition is not a production Python input: {entry['path']}")
        key = identity(entry)
        if key in accepted:
            raise CheckError(f"duplicate disposition: {entry['path']} {entry['symbol']}")
        accepted[key] = entry
    return accepted


def run(root, candidates=False):
    tool, version = scanner()
    paths, excluded = inventory(root)
    findings = analyze(root, tool, paths)
    if candidates:
        # Review aid only. Output is deliberately invalid until a human reviews
        # each finding and supplies one of the two dispositions plus evidence.
        entries = [{**{key: entry[key] for key in sorted(IDENTITY)},
                    "disposition": "REVIEW", "reason": ""} for entry in findings]
        print(json.dumps({"schemaVersion": 1, "entries": entries}, indent=2))
        return 0
    accepted = dispositions(root)
    current = {identity(entry) for entry in findings}
    stale = set(accepted) - current
    for key in sorted(stale):
        entry = accepted[key]
        print(f"STALE: {entry['path']} {entry['kind']} {entry['symbol']}; review changed/removed/now-used code")
    unapproved = 0
    for entry in findings:
        disposition = accepted.get(identity(entry))
        label = disposition["disposition"] if disposition else "NEW"
        unapproved += disposition is None
        print(f"{entry['path']}:{entry['line']}: {label} {entry['kind']} {entry['symbol']} "
              f"(tool category {entry['confidence']}%; not measured probability) "
              f"sha256={entry['fingerprint']}" + (f" — {disposition['reason']}" if disposition else ""))
    counts = Counter(entry["disposition"] for entry in accepted.values())
    print(f"Vulture {version}: production={len(paths)} excluded-tests/support={len(excluded)} "
          f"findings={len(findings)} debt={counts['debt']} dynamic={counts['dynamic']} "
          f"new={unapproved} stale={len(stale)}")
    if unapproved or stale:
        print(f"Review findings and exact dispositions in {CONFIG}; see docs/dead-code.md.")
    return 3 if unapproved or stale else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1],
                        help="exact Git checkout root (also supports isolated fixture checkouts)")
    parser.add_argument("--candidates", action="store_true", help="print unaccepted review candidates; never writes config")
    args = parser.parse_args()
    started = time.perf_counter()
    try:
        return run(args.root.resolve(), args.candidates)
    except (CheckError, OSError, ValueError, SyntaxError, UnicodeError, RecursionError) as error:
        print(f"Python dead-code check refused: {error}", file=sys.stderr)
        return 1
    finally:
        print(f"Python dead-code elapsed={time.perf_counter() - started:.3f}s interpreter={sys.executable}", file=sys.stderr)


if __name__ == "__main__":
    sys.exit(main())
