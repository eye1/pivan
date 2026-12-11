#!/usr/bin/env python3
"""Task brief for `task-pr`: `brief <task>` prints it; `compose <brief> <src> <dst>` writes a PR body with it on top."""

from __future__ import annotations

import sys
from pathlib import Path

from atomic_write import write_atomic
from checklist_goal import task_brief


USAGE = "usage: rh-task-pr-brief.py brief <task-dir> | compose <brief> <body-file> <out-file>"


def read_brief(task: Path) -> str:
    checklist = task / "checklist.md"
    if not checklist.is_file():
        return ""
    return task_brief(checklist.read_text(encoding="utf-8")) or ""


def compose(brief: str, body: str) -> str:
    if body == brief or body.startswith(brief + "\n"):
        return body
    return f"{brief}\n\n{body}"


def main(argv: list[str]) -> int:
    if len(argv) == 2 and argv[0] == "brief":
        print(read_brief(Path(argv[1])))
        return 0
    if len(argv) == 4 and argv[0] == "compose":
        brief, source, target = argv[1], Path(argv[2]), Path(argv[3])
        write_atomic(target, compose(brief, source.read_text(encoding="utf-8")))
        return 0
    print(USAGE, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
