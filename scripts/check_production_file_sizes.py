#!/usr/bin/env python3
from __future__ import annotations

import json
import os
from pathlib import Path, PurePosixPath, PureWindowsPath
import stat
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = "scripts/production-file-sizes.json"
HARNESS_ROOT = ("tools", "pivan-harness")
HARNESS_LAYERS = "/".join((*HARNESS_ROOT, "harness-layers.json"))
CEILING_BYTES = 32_768
SHRINK_ALLOWANCE = 512
SUFFIXES = {".rs", ".py", ".ts", ".tsx", ".mjs"}
TEST_DIRECTORIES = {"tests", "__tests__", "test-fixtures", "fixtures", "test_support"}
GENERATED_ROOTS = {"dist", "node_modules"}


class CheckError(Exception):
    pass


def regular_file_size(root: Path, relative: PurePosixPath) -> int | None:
    file = root / relative
    for parent in reversed(relative.parents):
        if parent.parts and (root / parent).is_symlink():
            raise CheckError(f"{str(relative)!r}: {str(parent)!r} is a symlink; replace it with a real directory")
    try:
        metadata = file.lstat()
    except (FileNotFoundError, NotADirectoryError):
        return None
    if stat.S_ISLNK(metadata.st_mode):
        raise CheckError(f"{str(relative)!r}: symlink; replace it with a regular file")
    if not stat.S_ISREG(metadata.st_mode):
        raise CheckError(f"{str(relative)!r}: not a regular file; replace or remove it")
    return metadata.st_size


def read_json(root: Path, relative: str):
    try:
        regular_file_size(root, PurePosixPath(relative))
        return json.loads((root / relative).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise CheckError(f"{relative}: restore valid JSON ({error})") from error


def manifest_entries(root: Path) -> dict[str, int]:
    raw = read_json(root, MANIFEST)
    if (not isinstance(raw, dict) or raw.keys() != {"schemaVersion", "entries"}
            or type(raw["schemaVersion"]) is not int or raw["schemaVersion"] != 1
            or not isinstance(raw["entries"], list)):
        raise CheckError(f"{MANIFEST}: use schemaVersion 1 and an entries array, with no other fields")

    records = {}
    previous = ""
    for index, row in enumerate(raw["entries"], 1):
        where = f"{MANIFEST}: entry {index}"
        if not isinstance(row, dict) or row.keys() != {"path", "bytes", "reason"}:
            raise CheckError(f"{where}: provide exactly path, bytes and reason")
        path = row["path"]
        if (not isinstance(path, str) or not path or any(char in path for char in "*?[]\\\0")
                or PureWindowsPath(path).drive or PurePosixPath(path).is_absolute() or path == "."
                or ".." in PurePosixPath(path).parts or PurePosixPath(path).as_posix() != path):
            raise CheckError(f"{where} ({path!r}): use a normalized repository-relative path without wildcards")
        where = f"{MANIFEST}: {path!r}"
        if type(row["bytes"]) is not int or row["bytes"] < 0:
            raise CheckError(f"{where}: set bytes to a non-negative integer")
        if not isinstance(row["reason"], str) or not row["reason"].strip():
            raise CheckError(f"{where}: provide a non-empty reason")
        if path in records:
            raise CheckError(f"{where}: remove the duplicate entry")
        if path < previous:
            raise CheckError(f"{where}: sort entries by path")
        records[path] = row["bytes"]
        previous = path
    return records


def harness_sized_stems(root: Path) -> set[str]:
    raw = read_json(root, HARNESS_LAYERS)
    rows = raw.get("sizes") if isinstance(raw, dict) else None
    if not isinstance(rows, list) or not all(
            isinstance(row, dict) and isinstance(row.get("module"), str) and row["module"] for row in rows):
        raise CheckError(f"{HARNESS_LAYERS}: restore the sizes array with a module name for each record")
    return {row["module"] for row in rows}


def in_scope(path: PurePosixPath, harness_stems: set[str]) -> bool:
    suffix, name = path.suffix, path.name
    if suffix not in SUFFIXES or TEST_DIRECTORIES.intersection(path.parts[:-1]):
        return False
    if len(path.parts) > 1 and path.parts[0] in GENERATED_ROOTS:
        return False
    if suffix == ".py":
        return not (name == "conftest.py" or name.startswith("test_") or name.endswith("_test.py")
                    or (path.parts[:2] == HARNESS_ROOT and path.stem in harness_stems))
    if suffix == ".rs":
        return name not in {"tests.rs", "test_support.rs"} and not name.endswith("_tests.rs")
    if suffix in {".ts", ".tsx"}:
        return not name.endswith((f".test{suffix}", f".spec{suffix}", ".d.ts"))
    return True


def oversized_files(root: Path) -> dict[str, int]:
    harness_stems = harness_sized_stems(root)
    listing = subprocess.run(
        ["git", "-C", str(root), "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        capture_output=True, check=True,
    )
    oversized = {}
    for relative in sorted(set(filter(None, os.fsdecode(listing.stdout).split("\0")))):
        path = PurePosixPath(relative)
        if in_scope(path, harness_stems):
            size = regular_file_size(root, path)
            if size is not None and size > CEILING_BYTES:
                oversized[relative] = size
    return oversized


def violations(records: dict[str, int], oversized: dict[str, int]) -> list[str]:
    found = []
    for path in sorted(records.keys() | oversized.keys()):
        recorded = records.get(path)
        size = oversized.get(path)
        if size is None:
            found.append(f"{path!r}: missing, excluded or at/below {CEILING_BYTES} bytes; remove its {MANIFEST} entry")
        elif recorded is None:
            found.append(f"{path!r}: {size} bytes exceeds {CEILING_BYTES}; split or shrink the file")
        elif size > recorded:
            found.append(f"{path!r}: grew from {recorded} to {size} bytes; split or shrink the file")
        elif size < recorded - SHRINK_ALLOWANCE:
            found.append(f"{path!r}: shrank from {recorded} to {size} bytes; lower its {MANIFEST} record to {size}")
    return found


def main(root: Path = ROOT) -> int:
    try:
        records = manifest_entries(root)
        found = violations(records, oversized_files(root))
    except subprocess.CalledProcessError as error:
        print(f"{root}: Git file discovery failed; check the checkout: {os.fsdecode(error.stderr).strip()}", file=sys.stderr)
        return 1
    except (CheckError, OSError) as error:
        print(error, file=sys.stderr)
        return 1
    for problem in found:
        print(problem, file=sys.stderr)
    if found:
        return 1
    print(f"Production file sizes pass ({CEILING_BYTES}-byte ceiling; {len(records)} current exceptions).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
