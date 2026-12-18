#!/usr/bin/env python3
import argparse
import json
import sys

from caller_paths import resolve_arg
from task_base_recovery import recover


def print_result(result):
    print(f"Workspace base recovery: {result['status']}")
    for key, label in (("sourceBranch", "Source branch"), ("sourceWorktree", "Source worktree"),
                       ("sourceHead", "Source HEAD"), ("base", "Saved origin base"), ("baseHead", "Pinned base"),
                       ("replacementBranch", "Replacement branch"), ("replacementWorktree", "Replacement worktree"),
                       ("replacementHead", "Last verified replacement HEAD"), ("requestedCommits", "Reviewed commits"),
                       ("applied", "Applied commits"), ("pendingCommit", "Unconfirmed commit"),
                       ("operationalPaths", "Incoming operational paths"), ("conflictPaths", "Conflicted paths"),
                       ("diffPaths", "Replacement diff paths"), ("recordedStatus", "Recorded status"),
                       ("observed", "Observed effects"), ("receipt", "Attempt record")):
        value = result[key]
        if value is not None:
            print(f"  {label}: {json.dumps(value)}")
    if result["message"]:
        print(result["message"])


def main(argv=None):
    parser = argparse.ArgumentParser(prog="pivan-harness task-base-recover", allow_abbrev=False,
                                     description="Recover from a workspace task-state base-sync refusal into a fresh pinned allocation.")
    parser.add_argument("task", type=resolve_arg, help="canonical task directory")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--branch", help="literal saved workspace source branch")
    mode.add_argument("--inspect", action="store_true", help="observe a retained attempt without fetching or replaying it")
    parser.add_argument("--replacement", required=True, help="literal new branch name, or exact recorded replacement with --inspect")
    parser.add_argument("--commit", action="append", default=[],
                        help="full reviewed commit object ID; repeat in transfer order or omit for an empty replacement")
    parser.add_argument("--json", action="store_true", help="emit one JSON result, including refusals")
    args = parser.parse_args(argv)
    if args.inspect and args.commit:
        parser.error("--inspect cannot select commits")
    result = recover(args.task, args.branch, args.replacement, args.commit, inspect=args.inspect,
                     warn=lambda message: print(message, file=sys.stderr))
    if args.json:
        print(json.dumps(result, sort_keys=True))
    else:
        print_result(result)
    return {"refused": 1, "conflicted": 3, "partial": 4}.get(result["status"], 0)


if __name__ == "__main__":
    raise SystemExit(main())
