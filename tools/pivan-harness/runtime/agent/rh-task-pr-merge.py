#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import sys

from caller_paths import resolve_arg
from kanban_writer import PR_RECORD_FAILURE
from task_pr_merge import MergeRequest, merge_pr
from task_pr_merge_rules import exit_code


def main(argv=None):
    parser = argparse.ArgumentParser(
        prog="pivan-harness task-pr-merge", allow_abbrev=False,
        formatter_class=argparse.RawDescriptionHelpFormatter,
        description="Merge one PR after checking its exact head and required hosted CI, confirm the merge\n"
                    "with GitHub, then fast-forward the primary checkout's base branch.\n"
                    "If the base moved past the head, first run the repository's .pivan/merge-checks\n"
                    "on the merged result; a finding or conflict refuses the merge.\n\n"
                    "  pivan-harness task-pr-merge --repo \"$PIVAN_SOURCE_WORKTREE\" --pr 123 \\\n"
                    "      --head <full-sha> --squash\n\n"
                    "Prints JSON. Exit 0 merged and synced (or sync skipped); 1 not merged (inspect the\n"
                    "reason, never blindly retry); 2 merged but primary sync not done.\n"
                    "Exit 3 means merge confirmed but Kanban PR recording failed; check the independent\n"
                    "merge and sync results and the manual recovery command on stderr.\n"
                    "If sync.status is awaiting-operational-sync, only the task-state paths listed in\n"
                    "sync.paths are dirty. Let automatic workspace Git sync persist them if it can,\n"
                    "or persist or resolve them normally. Once clean, rerun for the same PR.")
    parser.add_argument("--repo", required=True, type=resolve_arg,
                        help="local source worktree path (not owner/name), e.g. $PIVAN_SOURCE_WORKTREE")
    parser.add_argument("--pr", required=True, help="PR number or URL in that repository")
    parser.add_argument("--head", required=True, help="Exact expected PR head SHA (full)")
    parser.add_argument("--base", default="main", help="PR base branch (default: main)")
    strategy = parser.add_mutually_exclusive_group(required=True)
    for name in ("squash", "merge", "rebase"):
        strategy.add_argument(f"--{name}", dest="strategy", action="store_const", const=name,
                              help=f"merge method: {name}")
    parser.add_argument("--skip-main-sync", action="store_true",
                        help="do not fast-forward the primary checkout after the merge")
    parser.add_argument("--task", help="Absolute task in the admitted primary workspace for saved CI setup and "
                                      "automatic merged PR recording (otherwise PIVAN_TASK_PATH)")
    args = parser.parse_args(argv)
    if args.task:
        args.task = str(resolve_arg(args.task))
    request = MergeRequest(**vars(args))
    result, record_failed = merge_pr(request, error_output=lambda text: print(text, file=sys.stderr))
    print(json.dumps(result, sort_keys=True))
    return exit_code(result, record_failed, pr_record_failure=PR_RECORD_FAILURE)


if __name__ == "__main__":
    sys.exit(main())
