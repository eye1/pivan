#!/usr/bin/env python3
import argparse
import json
import sys

from caller_paths import resolve_arg
from task_base_sync import sync


def print_result(result):
    status = result["status"]
    print(f"Base sync: {status.replace('-', ' ')}")
    if result["branch"]:
        print(f"  {result['branch']} ← origin/{result['base']}")
        print(f"  Worktree: {result['worktree']}")
    if result["beforeHead"]:
        print(f"  Before: {result['beforeHead']}")
        print(f"  HEAD: {result['head'] or 'unknown'}")
        print(f"  Fetched: {json.dumps(result['fetched'])}; merge attempted: {json.dumps(result['mergeAttempted'])}")
    if result["baseHead"]:
        print(f"  Base: {result['baseHead']}")
    if result["dryRun"]:
        print("  No fetch or merge; local tracking data may be stale or missing.")
    for key, label in (("incomingPaths", "Incoming base paths"), ("conflictPaths", "Conflicted paths"),
                       ("operationalPaths", "Operational task-state paths"), ("diffCheck", "Branch diff --check")):
        if result[key]:
            print(f"  {label}:")
            for path in result[key]:
                print(f"    {json.dumps(path)}")
    if result["message"]:
        print(result["message"], file=sys.stderr if status == "refused" else sys.stdout)


def main(argv=None):
    parser = argparse.ArgumentParser(prog="pivan-harness task-base-sync",
                                     description="Sync a clean task worktree with its saved origin base. Workspace base updates are allowed; "
                                                 "feature commits must not introduce task state. Leave conflicts in place.")
    parser.add_argument("task", type=resolve_arg, help="canonical task directory containing checklist.md")
    parser.add_argument("--repo", help="logical source repository name when catalog inference is ambiguous")
    parser.add_argument("--branch", help="literal saved feature branch (default: recorded default allocation)")
    parser.add_argument("--json", action="store_true", help="emit one JSON result, including refusals")
    parser.add_argument("--dry-run", action="store_true", help="check local state; do not fetch or merge")
    args = parser.parse_args(argv)
    result = sync(args.task, args.repo, branch=args.branch, dry_run=args.dry_run)
    if args.json:
        print(json.dumps(result, sort_keys=True))
    else:
        print_result(result)
    return {"refused": 1, "conflicted": 3}.get(result["status"], 0)


if __name__ == "__main__":
    raise SystemExit(main())
