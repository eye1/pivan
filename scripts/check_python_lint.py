#!/usr/bin/env python3
"""Check Git-listed Python files against the shrink-only Ruff lint manifest."""

import argparse
from collections import defaultdict
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys

CONFIG = "ruff.toml"
MANIFEST = "scripts/python-lint.json"
PIN_FILE = "scripts/python-lint-requirements.txt"
INSTALL_RECIPE = (f"Install {PIN_FILE} in the selected Python environment; "
                  "see docs/development-testing.md#prepare-a-checkout.")


class CheckError(Exception):
    pass


def regular_path(root, relative):
    path = PurePosixPath(relative)
    if not path.parts or path.is_absolute() or ".." in path.parts or str(path) != relative:
        raise CheckError(f"invalid relative path: {relative!r}")
    current = root
    for part in path.parts:
        current /= part
        if current.is_symlink():
            raise CheckError(f"symlink input refused: {relative}")
    if not current.is_file():
        raise CheckError(f"missing/nonregular input: {relative}; stage intentional deletions")
    return current


def git(root, *args):
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, check=False)
    if result.returncode:
        raise CheckError(f"Git discovery failed: {result.stderr.decode(errors='replace').strip()}")
    return result.stdout.decode()


def inventory(root):
    if Path(git(root, "rev-parse", "--show-toplevel").removesuffix("\n")).resolve() != root:
        raise CheckError("scan root must be the exact Git checkout root")
    paths = sorted(set(git(root, "ls-files", "--cached", "--others", "--exclude-standard", "-z",
                           "--", "*.py").split("\0")) - {""})
    if not paths:
        raise CheckError("empty Python inventory; refusing incomplete scan")
    for path in paths:
        regular_path(root, path)
    return paths


def pinned_version(root):
    pins = [line.strip() for line in regular_path(root, PIN_FILE).read_text().splitlines()
            if line.strip() and not line.lstrip().startswith("#")]
    if len(pins) != 1 or not re.fullmatch(r"ruff==[0-9]+\.[0-9]+\.[0-9]+", pins[0]):
        raise CheckError(f"invalid Ruff pin: {PIN_FILE}")
    return pins[0].split("==")[1]


def ruff(root, *args):
    return subprocess.run([sys.executable, "-I", "-m", "ruff", *args], cwd=root,
                          capture_output=True, text=True, check=False)


def require_version(root, version):
    result = ruff(root, "--version")
    if result.returncode:
        detail = result.stderr.strip() or f"exit {result.returncode}"
        raise CheckError(f"Ruff unavailable: {detail}. {INSTALL_RECIPE}")
    if result.stdout.strip() != f"ruff {version}":
        raise CheckError(f"Ruff version mismatch: found {result.stdout.strip()!r}, "
                         f"expected ruff {version}. {INSTALL_RECIPE}")


def selected_rule(code):
    if not isinstance(code, str):
        return False
    return (code in {
        "S102", "S103", "S104", "S108", "S113", "S202", "S301", "S306",
        "S307", "S323", "S501", "S506", "S602", "S604", "S605", "S701",
        "RUF100", "PGH004", "C901",
    } or (re.fullmatch(r"(?:F|E9|B)[0-9]+", code) is not None
          and code not in {"B904", "B905", "E999"}))


def finding(root, paths, item):
    if not isinstance(item, dict) or not isinstance(item.get("filename"), str):
        raise CheckError("malformed Ruff finding: expected filename")
    path = (root / item["filename"]).relative_to(root).as_posix()
    if path not in paths:
        raise CheckError(f"Ruff reported a file outside the Python inventory: {path}")
    code = item.get("code")
    location = item.get("location")
    message = item.get("message")
    if (not isinstance(location, dict) or not isinstance(message, str)
            or any(type(location.get(key)) is not int or location[key] < 1 for key in ("row", "column"))):
        raise CheckError(f"malformed Ruff finding in {path}: expected message and location")
    diagnostic = f"{path}:{location['row']}:{location['column']} {code} {message}"
    if code in ("invalid-syntax", "E999"):
        raise CheckError(f"Ruff could not parse Python: {diagnostic}")
    if not selected_rule(code):
        raise CheckError(f"Ruff reported an unselected rule: {diagnostic}")
    return (path, code), diagnostic


def scan(root, paths):
    regular_path(root, CONFIG)
    result = ruff(root, "check", "--no-cache", "--ignore-noqa", "--force-exclude", "--no-fix",
                  "--config", CONFIG, "--output-format", "json", "--", *paths)
    if result.returncode not in (0, 1) or result.stderr.strip():
        raise CheckError(f"Ruff scan incomplete (exit {result.returncode}): {result.stderr.strip()}")
    items = json.loads(result.stdout, object_pairs_hook=unique_object)
    if not isinstance(items, list) or bool(items) != (result.returncode == 1):
        raise CheckError("Ruff exit status and JSON findings do not agree")
    findings = defaultdict(list)
    inventory_paths = set(paths)
    for item in items:
        pair, diagnostic = finding(root, inventory_paths, item)
        findings[pair].append(diagnostic)
    return findings


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise CheckError(f"duplicate JSON key: {key}")
        result[key] = value
    return result


def records(root, version):
    manifest = json.loads(regular_path(root, MANIFEST).read_text(), object_pairs_hook=unique_object)
    if (not isinstance(manifest, dict) or set(manifest) != {"schemaVersion", "ruff", "entries"}
            or type(manifest["schemaVersion"]) is not int or manifest["schemaVersion"] != 1
            or not isinstance(manifest["entries"], list)):
        raise CheckError(f"invalid {MANIFEST}: expected schemaVersion 1, ruff and entries")
    if manifest["ruff"] != version:
        raise CheckError(f"Ruff version in {MANIFEST} must match the {version} pin")
    accepted = {}
    for entry in manifest["entries"]:
        if (not isinstance(entry, dict) or set(entry) != {"path", "rule", "count", "reason"}
                or not isinstance(entry["path"], str) or not entry["path"].endswith(".py")
                or not selected_rule(entry["rule"]) or type(entry["count"]) is not int or entry["count"] < 1
                or not isinstance(entry["reason"], str) or not entry["reason"].strip()):
            raise CheckError(f"malformed entry in {MANIFEST}: {entry!r}")
        pair = (entry["path"], entry["rule"])
        if pair in accepted:
            raise CheckError(f"duplicate entry in {MANIFEST}: {pair[0]} {pair[1]}")
        accepted[pair] = entry["count"]
    if list(accepted) != sorted(accepted):
        raise CheckError(f"entries in {MANIFEST} must be sorted by path, then rule")
    return accepted


def compare(paths, findings, accepted):
    invalid = set(accepted_path for accepted_path, _ in accepted) - set(paths)
    failed = False
    for pair in sorted(accepted.keys() | findings.keys()):
        diagnostics = findings.get(pair, [])
        count, record = len(diagnostics), accepted.get(pair, 0)
        if count == record:
            continue
        failed = True
        label = " ".join(pair)
        if not record:
            print(f"new violation: {label}")
        elif count > record:
            print(f"grew: {label} ({record} -> {count})")
        else:
            action = f"lower the record to {count}" if count else "remove the entry"
            print(f"stale: {label} ({record} -> {count}); {action}")
        if count > record:
            print(*diagnostics, sep="\n")
    if invalid:
        raise CheckError(f"entries outside the Git Python inventory in {MANIFEST}: {', '.join(sorted(invalid))}")
    return not failed


def run(root, candidates):
    version = pinned_version(root)
    require_version(root, version)
    paths = inventory(root)
    findings = scan(root, paths)
    if candidates:
        entries = [{"path": path, "rule": rule, "count": len(findings[path, rule]), "reason": ""}
                   for path, rule in sorted(findings)]
        print(json.dumps({"schemaVersion": 1, "ruff": version, "entries": entries}, indent=2))
        return 0
    accepted = records(root, version)
    if not compare(paths, findings, accepted):
        print(f"Fix new findings or shrink stale records in {MANIFEST}; see docs/python-lint.md.")
        return 3
    print(f"Ruff {version}: {len(paths)} Python files, {len(accepted)} entries, {sum(accepted.values())} findings")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1],
                        help="exact Git checkout root (also supports isolated fixture checkouts)")
    parser.add_argument("--candidates", action="store_true", help="print review candidates without writing the manifest")
    args = parser.parse_args(argv)
    try:
        return run(args.root.resolve(), args.candidates)
    except (CheckError, OSError, ValueError, RecursionError) as error:
        print(f"Python lint check refused: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
