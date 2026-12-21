#!/usr/bin/env python3

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
from typing import Any

previous_bytecode = sys.dont_write_bytecode
sys.dont_write_bytecode = True
try:
    from caller_paths import resolve_arg
    from task_stub_files import runtime_root, workspace_root
    from task_stub_publication import TaskStubPublication
    from task_stub_rules import StubError
finally:
    sys.dont_write_bytecode = previous_bytecode


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="pivan-harness create-task-stub",
        description="Create and publish a minimal Pivan task stub to origin/main.\n\n"
                    "Exit codes: 0 published, 1 failed, 2 pending (local files verified, publication not),\n"
                    "3 uncertain. After 2 or 3, finish with --reconcile <requestPath> from the JSON result.",
        formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("epic_path", nargs="?", type=resolve_arg, help="Path to an E000N-* epic directory under epics/")
    parser.add_argument("slug", nargs="?", help="Task slug to append after the reserved TNNNN")
    parser.add_argument("--title", help="Human-readable task title")
    parser.add_argument("--brief", help="One-line checklist Goal (at most 320 UTF-8 bytes)")
    parser.add_argument("--work-type", help="Kind of change (required for new tasks; free text)")
    parser.add_argument("--area", help="Part of the project affected (required for new tasks; free text)")
    parser.add_argument("--allow-pending", action="store_true",
                        help="Exit 2 (pending) or 3 (uncertain) instead of failing when publication can't be confirmed; then use --reconcile")
    parser.add_argument("--reconcile", type=resolve_arg, help="Observe an exact retained pending request; never reserve another ID")
    parser.add_argument("--publish-pending", action="store_true", help="Single creator-owned CLI publication attempt (no native origin)")
    parser.add_argument("--json", action="store_true", help="Print machine-readable JSON")
    parser.add_argument("--max-retries", type=int, default=3, help="Maximum publish attempts after remote movement")
    return parser.parse_args(argv)


def print_result(result: dict[str, Any], as_json: bool) -> None:
    if as_json:
        print(json.dumps(result, sort_keys=True))
        return
    print(f"TASK_ID={result.get('task_id', 'unknown')}")
    print(f"TASK_DIR={result.get('task_dir', 'unknown')}")
    print(f"TASK_STATE_DIR={result.get('version_dir', 'unknown')}")
    print(f"COMMIT={result['commit']}")
    print(f"PUSH_STATUS={result['push_status']}")


def publication_exit_code(result: dict[str, Any]) -> int:
    return {"pending": 2, "uncertain": 3}.get(result.get("publication", {}).get("state"), 0)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    publisher = TaskStubPublication(workspace_root(), runtime_root())
    try:
        if args.max_retries < 1:
            raise StubError("--max-retries must be at least 1")
        if args.reconcile:
            if (args.epic_path or args.slug or args.title or args.allow_pending
                    or args.work_type is not None or args.area is not None or args.brief is not None):
                raise StubError("--reconcile cannot create or reclassify a task")
            result = publisher.reconcile(args.reconcile, publish=args.publish_pending)
        else:
            if not args.epic_path or not args.slug or not args.title or args.publish_pending:
                raise StubError("creation requires epic, slug and --title; --publish-pending requires --reconcile")
            classification = {"workType": args.work_type, "area": args.area}
            result = publisher.create(Path(args.epic_path), args.slug, args.title, args.max_retries,
                                        classification=classification, brief=args.brief, allow_pending=args.allow_pending)
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print_result(result, args.json)
    return publication_exit_code(result)


if __name__ == "__main__":
    sys.exit(main())
