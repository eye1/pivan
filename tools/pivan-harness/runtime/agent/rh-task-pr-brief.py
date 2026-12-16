#!/usr/bin/env python3
from __future__ import annotations

import os
import sys
from pathlib import Path

from atomic_write import write_atomic
from checklist_goal import task_brief
from task_ids import exact_task_directory
from task_pr_body import compose


USAGE = "usage: rh-task-pr-brief.py brief <task-dir> | compose <brief> <task-dir> <inline> <body-file> [<out-file>]"


def read_brief(task: Path) -> str:
    checklist = task / "checklist.md"
    if not checklist.is_file():
        return ""
    return task_brief(checklist.read_text(encoding="utf-8")) or ""


def reference_for(task: Path) -> tuple[str, str] | None:
    workspace = Path(os.environ.get("PIVAN_WORKSPACE_ROOT") or task.parent.parent.parent).resolve()
    try:
        directory, task_id = exact_task_directory(task, workspace)
    except (OSError, ValueError):
        print("Warning: no automatic PR reference; --task is not a canonical task directory.", file=sys.stderr)
        return None
    return task_id, directory.name.split("-", 1)[1]


def compose_body(brief: str, task: str, inline: str, source: str, target: str = "") -> None:
    reference = reference_for(Path(task)) if task else None
    body = Path(source).read_bytes().decode("utf-8") if source else inline
    body, disposition = compose(brief, body, reference)
    if reference:
        task_id, slug = reference
        expected = f"Task: {task_id} — {slug}"
        if disposition == "conflict":
            print(f"Warning: PR body has a different task reference; keeping the authored text (expected {expected}).", file=sys.stderr)
        elif not target:
            action = "Would append" if disposition == "added" else "Already present"
            print(f"{action}: {expected}")
    if target:
        write_atomic(Path(target), body)


def main(argv: list[str]) -> int:
    if len(argv) == 2 and argv[0] == "brief":
        print(read_brief(Path(argv[1])))
        return 0
    if len(argv) in (5, 6) and argv[0] == "compose":
        try:
            compose_body(*argv[1:])
        except (OSError, ValueError) as exc:
            print(f"Error composing PR body: {exc}", file=sys.stderr)
            return 1
        return 0
    print(USAGE, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
