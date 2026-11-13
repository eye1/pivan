#!/usr/bin/env python3
"""Atomically reserve the next Pivan task ID for one epic.

Usage:
    pivan-harness reserve-task-id <epic-path> <slug> [--json]

The script validates existing task IDs, takes an epic-scoped file lock, selects the
next TNNNN from filesystem folders and INDEX.md rows, and creates the task folder
before returning. Later plan/checklist/trace writes at the task root remain the
responsibility of the caller.
"""

from __future__ import annotations

import argparse
import fcntl
import hashlib
import json
import os
import re
import shutil
import sys
from pathlib import Path

from task_ids import TASK_DIR_RE, validate_epic_ids

WORKSPACE = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", Path.cwd())).resolve()
LOCK_ROOT = WORKSPACE / "tmp" / "task-id-reservation-locks"
INDEX_ROW_RE = re.compile(r"^\|\s*(T(?!0000)[0-9]{4})\s*\|")
SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$")


class ReservationError(ValueError):
    """Raised when an ID cannot be safely reserved."""


def _task_number(task_id: str) -> int:
    return int(task_id[1:])


def validate_slug(slug: str) -> str:
    if not SLUG_RE.match(slug):
        raise ReservationError(
            "Invalid slug: use lowercase letters, numbers, and hyphens; "
            "do not start or end with a hyphen"
        )
    if "--" in slug:
        raise ReservationError("Invalid slug: consecutive hyphens are not allowed")
    return slug


def validate_epic_path(epic_dir: Path) -> Path:
    epic_dir = epic_dir.resolve()
    if not epic_dir.is_dir():
        raise ReservationError(f"Invalid epic path: {epic_dir} is not a directory")
    if not re.match(r"^E\d{4}-", epic_dir.name):
        raise ReservationError(f"Invalid epic path: {epic_dir} is not an E000N-* epic directory")
    return epic_dir


def task_dirs_by_id(epic_dir: Path) -> dict[str, list[Path]]:
    ids: dict[str, list[Path]] = {}
    for path in sorted(epic_dir.iterdir()):
        if not path.is_dir():
            continue
        match = TASK_DIR_RE.match(path.name)
        if match:
            ids.setdefault(match.group(1), []).append(path)
    return ids


def index_rows_by_id(index_path: Path) -> dict[str, list[int]]:
    ids: dict[str, list[int]] = {}
    if not index_path.is_file():
        return ids
    for line_no, line in enumerate(index_path.read_text().splitlines(), 1):
        match = INDEX_ROW_RE.match(line.strip())
        if match:
            ids.setdefault(match.group(1), []).append(line_no)
    return ids


def duplicate_task_ids(epic_dir: Path) -> tuple[dict[str, list[Path]], dict[str, list[int]]]:
    folder_ids = task_dirs_by_id(epic_dir)
    index_ids = index_rows_by_id(epic_dir / "INDEX.md")
    folder_duplicates = {task_id: paths for task_id, paths in folder_ids.items() if len(paths) > 1}
    index_duplicates = {task_id: rows for task_id, rows in index_ids.items() if len(rows) > 1}
    return folder_duplicates, index_duplicates


def format_duplicate_error(
    epic_dir: Path,
    folder_duplicates: dict[str, list[Path]],
    index_duplicates: dict[str, list[int]],
) -> str:
    parts = [f"Duplicate task IDs found in {epic_dir}"]
    if folder_duplicates:
        details = []
        for task_id, paths in sorted(folder_duplicates.items()):
            details.append(f"{task_id}: " + ", ".join(str(path) for path in paths))
        parts.append("filesystem folders: " + "; ".join(details))
    if index_duplicates:
        details = []
        for task_id, rows in sorted(index_duplicates.items()):
            details.append(f"{task_id}: INDEX.md lines " + ", ".join(str(row) for row in rows))
        parts.append("INDEX.md rows: " + "; ".join(details))
    return " | ".join(parts)


def validate_unique_task_ids(epic_dir: Path) -> None:
    try:
        validate_epic_ids(epic_dir)
    except ValueError as exc:
        raise ReservationError(str(exc)) from exc
    folder_duplicates, index_duplicates = duplicate_task_ids(epic_dir)
    if folder_duplicates or index_duplicates:
        raise ReservationError(format_duplicate_error(epic_dir, folder_duplicates, index_duplicates))


def existing_task_ids(epic_dir: Path) -> set[str]:
    ids = set(task_dirs_by_id(epic_dir))
    ids.update(index_rows_by_id(epic_dir / "INDEX.md"))
    return ids


def next_task_id(epic_dir: Path) -> str:
    validate_unique_task_ids(epic_dir)
    ids = existing_task_ids(epic_dir)
    next_number = max((_task_number(task_id) for task_id in ids), default=0) + 1
    if next_number > 9999:
        raise ReservationError("Task ID namespace exhausted: T9999 is the final ID; no task was created")
    return f"T{next_number:04d}"


def lock_path_for(epic_dir: Path) -> Path:
    LOCK_ROOT.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(str(epic_dir).encode("utf-8")).hexdigest()[:24]
    return LOCK_ROOT / f"{epic_dir.name}-{digest}.lock"


def reserve(epic_path: Path, slug: str, *, before_create=None) -> dict[str, str]:
    slug = validate_slug(slug)
    epic_dir = validate_epic_path(epic_path)
    lock_path = lock_path_for(epic_dir)

    with lock_path.open("a+") as lock_file:
        fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
        try:
            validate_unique_task_ids(epic_dir)
            task_id = next_task_id(epic_dir)
            task_dir = epic_dir / f"{task_id}-{slug}"
            reservation = {"task_id": task_id, "task_dir": str(task_dir),
                           "version": None, "version_dir": str(task_dir)}
            # Origin provenance must be durable before exposing this allocation.
            # A failed callback never creates a directory or consumes another ID.
            if before_create is not None:
                before_create(reservation)
            try:
                task_dir.mkdir()
            except FileExistsError as exc:
                raise ReservationError(f"Target task folder already exists: {task_dir}") from exc
            except OSError as exc:
                raise ReservationError(f"Could not create target task folder {task_dir}: {exc}") from exc
            return {
                "task_id": task_id,
                "task_dir": str(task_dir),
                "version": None,
                "version_dir": str(task_dir),
            }
        finally:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="pivan-harness reserve-task-id", description="Atomically reserve the next Pivan task ID")
    parser.add_argument("epic_path", help="Path to an E000N-* epic directory")
    parser.add_argument("slug", help="Task slug to append after the reserved TNNNN")
    parser.add_argument("--json", action="store_true", help="Print machine-readable JSON")
    return parser.parse_args(argv)


def print_result(result: dict[str, str], as_json: bool) -> None:
    if as_json:
        print(json.dumps(result, sort_keys=True))
        return
    print(f"TASK_ID={result['task_id']}")
    print(f"TASK_DIR={result['task_dir']}")
    print(f"TASK_STATE_DIR={result['version_dir']}")


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    try:
        result = reserve(Path(args.epic_path), args.slug)
    except ReservationError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print_result(result, args.json)
    return 0


if __name__ == "__main__":
    sys.exit(main())
