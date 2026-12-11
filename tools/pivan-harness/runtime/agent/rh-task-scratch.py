#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import os
import sys

from scratch_filesystem import (DIRECTORY_FLAGS as DIRECTORY_FLAGS, directory_has_acl as directory_has_acl,
                                prepare_scheduled_directory as prepare_scheduled_directory, remove_tree_at as remove_tree_at)
from task_scratch import WORKSPACE_SCRATCH_DIR, task_scratch_path, task_workspace


def main():
    parser = argparse.ArgumentParser(
        prog="pivan-harness task-scratch", formatter_class=argparse.RawDescriptionHelpFormatter,
        description=f"Resolve a task's scratch folder under <workspace>/{WORKSPACE_SCRATCH_DIR}/<epic>/<task>/, or report its hygiene.\n\n"
                    "  pivan-harness task-scratch path \"$PIVAN_TASK_PATH\" --create\n"
                    "  pivan-harness task-scratch path \"$PIVAN_TASK_PATH\" --category evidence --create\n"
                    "  pivan-harness task-scratch hygiene \"$PIVAN_TASK_PATH\" [--json]\n\n"
                    "evidence/ keeps logs, receipts and inspected captures (default 7 days after close);\n"
                    "disposable/ is rebuildable bulk (default 6 hours). Removal is scheduler-owned.")
    parser.add_argument("command", choices=("path", "hygiene"),
                        help="path: print (and with --create make) the folder; hygiene: read-only size/content report")
    parser.add_argument("task", help="absolute canonical task directory")
    parser.add_argument("--create", action="store_true", help="path: create the folder (or category) if missing")
    parser.add_argument("--category", choices=("evidence", "disposable"), help="path: a category subfolder")
    parser.add_argument("--json", action="store_true", help="hygiene: structured report")
    parser.add_argument("--recovery-justification", help="hygiene: bounded invocation-scoped exact-tree/group recovery JSON")
    args = parser.parse_args()
    try:
        selected = os.environ.get("PIVAN_WORKSPACE_ROOT")
        if args.command == "hygiene":
            if args.create or args.category:
                parser.error("hygiene is read-only; --create/--category apply to path")
            from task_scratch_hygiene import inspect, render, exit_code
            report = inspect(args.task, selected, recovery_justification=args.recovery_justification)
            print(json.dumps(report, indent=2, ensure_ascii=True) if args.json else render(report))
            return exit_code(report)
        if args.json or args.recovery_justification is not None:
            parser.error("--json and --recovery-justification are hygiene-only")
        root = task_workspace(args.task, selected)
        print(task_scratch_path(args.task, root, create=args.create, category=args.category))
        return 0
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"task-scratch: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
