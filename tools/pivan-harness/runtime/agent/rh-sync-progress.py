#!/usr/bin/env python3
"""
Regenerate a task's INDEX.md row and its epic's README.md row from checklist.md.

Run once after updating a checklist; all values come from checklist files.

Example:
    pivan-harness sync-progress E0007-repohub-gui T0020
"""

import argparse
import os
import re
import sys
from pathlib import Path

from task_index_output import emit
from task_index_sync import SyncRefusal, sync_progress

WORKSPACE = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", Path.cwd())).resolve()


def resolve_epic_slug(value: str) -> str:
    if not re.fullmatch(r"E[0-9]{4}", value):
        return value
    matches = sorted(path.name for path in (WORKSPACE / "epics").glob(value + "-*") if path.is_dir())
    if len(matches) != 1:
        print(f"Error: epic ID {value} matches {len(matches)} epic folders; pass the full folder name", file=sys.stderr)
        sys.exit(1)
    return matches[0]


def main() -> None:
    parser = argparse.ArgumentParser(prog="pivan-harness sync-progress", description=__doc__)
    parser.add_argument("epic_slug", help="epic folder name (E0007-repohub-gui) or its ID (E0007)")
    parser.add_argument("task_id", help="task ID: T0020 or 20")
    parser.add_argument("--handoff-digest", help=argparse.SUPPRESS)
    args = parser.parse_args()
    epic = resolve_epic_slug(args.epic_slug)
    try:
        sync_progress(WORKSPACE, epic, args.task_id, emit, handoff_digest=args.handoff_digest)
    except SyncRefusal as exc:
        emit("refusal", exc)
        sys.exit(1)


if __name__ == "__main__":
    main()
