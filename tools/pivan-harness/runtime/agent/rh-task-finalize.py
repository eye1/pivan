#!/usr/bin/env python3

from __future__ import annotations

import argparse
import json

import checklist_reminder
import llm_turn_session
import task_scratch_hygiene
from caller_paths import resolve_arg
from task_completion_policy import CAPABILITY
from task_finalize import FinalizeResult, finalize, resolve_context


def print_summary(result: FinalizeResult) -> None:
    print(f"RESULT: {result.outcome}")
    if result.scratch_hygiene is not None:
        print(task_scratch_hygiene.render(result.scratch_hygiene))
    if result.accepted_by:
        print(f"Accepted by: {result.accepted_by}")
    print(f"Lifecycle persisted: {'yes' if result.lifecycle_persisted else 'no'}")
    print(f"Lifecycle preexisting: {'yes' if result.lifecycle_preexisting else 'no'}")
    print(f"Lifecycle written this invocation: {'yes' if result.lifecycle_written else 'no'}")
    print(f"Completed tails: {', '.join(result.completed_tails) or 'none in this invocation'}")
    print(f"Pending/refused tail: {result.pending_tail or 'none'}")
    if result.changed:
        print("Changed:")
        for item in result.changed:
            print(f"- {item}")
    if result.blockers:
        print("Blockers:")
        for item in result.blockers:
            print(f"- {item}")
    if result.next_action:
        print(f"Next action: {result.next_action}")
    if result.outcome in {"finalized", "finalized-partial"}:
        print(llm_turn_session.render(result.llm_turns))


def exit_code(outcome: str) -> int:
    return {
        "finalized": 0,
        "finalized-partial": 2,
        "safe-to-continue": 2,
        "needs-operator": 2,
        "blocked": 3,
        "failed": 3,
    }.get(outcome, 1)


FINALIZE_HELP = """Close a task: record Closed at, update the checklist and Kanban, sync summaries
and release the task lock. Use --cancel to record Cancelled instead of Done.

  pivan-harness task-finalize <task> --close-authorized --judgment "Agreed delivery merged."
  pivan-harness task-finalize <task> --cancel --close-authorized --judgment "Work withdrawn."

--close-authorized is required for either outcome. Existing terminal outcomes and
close times are preserved. Cancellation does not unblock tasks, acknowledge
successors or enroll PR monitoring. Done certifies no test/PR/worker result;
neither outcome grants merge, start, deploy or cleanup authority.

Outcome (JSON/text) and exit code:
  finalized 0 | finalized-partial 2 (lifecycle saved; reconcile only the named tail)
  needs-operator 2 | blocked 3 | failed 3"""


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="pivan-harness task-finalize", description=FINALIZE_HELP,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("path", type=resolve_arg, nargs="?", help="task directory, checklist.md, or kanban.json")
    parser.add_argument("--capabilities", action="store_true", help="report supported closure semantics without mutation")
    parser.add_argument("--cancel", action="store_true", help="close as Cancelled without completion-only effects; requires --close-authorized")
    parser.add_argument("--judgment", help="optional explanatory lifecycle judgment; never parsed as approval or test results")
    parser.add_argument("--next-action", help="nonblank next action saved verbatim on a Kanban close; requires --close-authorized")
    parser.add_argument("--pr-json", type=resolve_arg, help="optional merged PR metadata for separate base-CI enrollment; never completion admission")
    parser.add_argument(
        "--close-authorized",
        action="store_true",
        help="attribute this explicit closure judgment to the operator or authorized session; does not certify evidence or authorize follow-on actions",
    )
    parser.add_argument("--resolve-closure", action="store_true", help="explicitly resolve an existing terminal task's historical closure from committed owner evidence only; no synthetic date, tails or cleanup")
    parser.add_argument("--dry-run", action="store_true", help="evaluate without writing final checklist/Kanban/sync/lock changes")
    parser.add_argument("--recovery-justification", help="bounded invocation-scoped exact-tree/group recovery JSON for first-close scratch hygiene; no persistent waiver")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.capabilities:
        print(json.dumps(CAPABILITY))
        return 0
    if args.path is None:
        parser.error("path is required for finalization")
    reminder: list[str] = []
    try:
        ctx = resolve_context(args.path)
        if not args.cancel:
            reminder = checklist_reminder.collect(ctx.task_dir, checklist_reminder.CLOSE)
        pr_json = args.pr_json.resolve() if args.pr_json else None
        result = finalize(ctx, close_authorized=args.close_authorized, pr_json=pr_json, dry_run=args.dry_run, judgment=args.judgment,
                          next_action=args.next_action, resolve_closure=args.resolve_closure,
                          recovery_justification=args.recovery_justification, cancel=args.cancel)
    except Exception as exc:
        result = FinalizeResult(outcome="failed", blockers=[str(exc)], next_action="Fix the reported finalization error, then rerun.")
    print_summary(result)
    for line in reminder:
        print(line)
    return exit_code(result.outcome)


if __name__ == "__main__":
    raise SystemExit(main())
