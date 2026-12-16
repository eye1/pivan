#!/usr/bin/env python3

import argparse
import os
import sys
from pathlib import Path

from caller_paths import resolve_relative
from task_index_output import emit
from task_index_sync import SyncRefusal, sync_checked_progress, sync_progress


def main() -> None:
    parser = argparse.ArgumentParser(
        prog="pivan-harness sync-progress",
        usage="%(prog)s <task-directory> | <epic-slug> <task-id>",
        description="Verify the exact task checklist before syncing summaries with a task directory.",
    )
    parser.add_argument("target", help="caller-relative or absolute task directory; or epic folder name/ID with task_id")
    parser.add_argument("task_id", nargs="?", help="legacy task selector (T0020 or 20); skips schema verification")
    parser.add_argument("--handoff-digest", help=argparse.SUPPRESS)
    args = parser.parse_args()
    workspace = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", Path.cwd())).resolve()
    try:
        if args.task_id is not None:
            sync_progress(workspace, args.target, args.task_id, emit, handoff_digest=args.handoff_digest)
        else:
            if args.handoff_digest is not None:
                parser.error("--handoff-digest requires epic and task selectors")
            caller = Path(os.environ.get("PIVAN_INVOKER_CWD") or Path.cwd())
            sync_checked_progress(workspace, resolve_relative(args.target, caller, workspace), emit)
    except SyncRefusal as exc:
        emit("refusal", exc)
        sys.exit(1)


if __name__ == "__main__":
    main()
