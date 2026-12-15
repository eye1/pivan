#!/usr/bin/env python3
from __future__ import annotations

import argparse
from collections import Counter
import json
import os
from pathlib import Path
import stat
import sys

from caller_paths import resolve_arg
from kanban_classification import classification_issue
from task_ids import TASK_DIR_RE

WORK_TYPES = (
    "feature", "enhancement", "fix", "reliability", "performance", "refactor",
    "removal", "test", "docs", "process", "release", "dependency", "investigation", "maintenance",
)
MAX_RECORD_BYTES = 1024 * 1024
WARNING_LIMIT = 5
DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


def open_epic(path: Path) -> int:
    path = path.absolute()
    if ".." in path.parts:
        raise ValueError("epic path must not contain parent traversal")
    fd = os.open(path.anchor, DIR_FLAGS)
    try:
        for part in path.parts[1:]:
            child = os.open(part, DIR_FLAGS, dir_fd=fd)
            os.close(fd)
            fd = child
        return fd
    except BaseException:
        os.close(fd)
        raise


def read_classification(task_fd: int) -> dict[str, str] | None:
    try:
        fd = os.open("kanban.json", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=task_fd)
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "rb") as file:
        if not stat.S_ISREG(os.fstat(file.fileno()).st_mode):
            raise ValueError("record is not a regular file")
        data = file.read(MAX_RECORD_BYTES + 1)
    if len(data) > MAX_RECORD_BYTES:
        raise ValueError("record exceeds 1 MiB")
    record = json.loads(data)
    if not isinstance(record, dict) or type(record.get("schemaVersion")) is not int or record["schemaVersion"] != 1:
        raise ValueError("expected a schema-v1 Kanban record")
    classification = record.get("classification")
    if issue := classification_issue(classification):
        raise ValueError(issue)
    return classification


def collect_values(epic: Path) -> dict[str, list[dict[str, str | int]]]:
    counts = {"workType": Counter({value: 0 for value in WORK_TYPES}), "area": Counter()}
    skipped = 0
    epic_fd = open_epic(epic)
    try:
        with os.scandir(epic_fd) as entries:
            tasks = sorted(entry.name for entry in entries if TASK_DIR_RE.fullmatch(entry.name)
                           and entry.is_dir(follow_symlinks=False))
        for name in tasks:
            try:
                task_fd = os.open(name, DIR_FLAGS, dir_fd=epic_fd)
                try:
                    classification = read_classification(task_fd)
                finally:
                    os.close(task_fd)
            except (OSError, ValueError, RecursionError):
                skipped += 1
                if skipped <= WARNING_LIMIT:
                    print(f"warning: skipped unreadable or invalid {name[:120]}/kanban.json", file=sys.stderr)
                continue
            if classification is not None:
                for key, counter in counts.items():
                    counter[classification[key]] += 1
    finally:
        os.close(epic_fd)
    if skipped > WARNING_LIMIT:
        print(f"warning: {skipped - WARNING_LIMIT} additional records skipped", file=sys.stderr)
    return {
        key: [{"value": value, "count": count}
              for value, count in sorted(counter.items(), key=lambda item: (-item[1], item[0]))]
        for key, counter in counts.items()
    }


def main() -> int:
    parser = argparse.ArgumentParser(prog="pivan-harness kanban-classification-values",
                                     description="List task classification suggestions from one epic, read-only.")
    parser.add_argument("epic_path", type=resolve_arg, help="Path to the epic directory (no symlinks)")
    parser.add_argument("--json", action="store_true", help="Print counts as JSON")
    args = parser.parse_args()
    try:
        values = collect_values(args.epic_path)
    except (OSError, ValueError) as error:
        print(f"error: cannot read epic: {error}", file=sys.stderr)
        return 1
    if args.json:
        print(json.dumps(values))
    else:
        for key, entries in values.items():
            print(f"{key}:")
            for entry in entries:
                print(f"  {entry['count']}\t{entry['value']!r}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
