#!/usr/bin/env python3
from __future__ import annotations

import argparse
import os
from datetime import datetime
from pathlib import Path

from kanban_schema_runtime import CURRENT_LANES, SCHEDULER_STATES
from caller_paths import resolve_arg
from kanban_transition_rules import PHASE_DEFAULTS, Transition, TransitionRefusal, TransitionRequest, format_lane
from kanban_writer import transition_task


def timestamp() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="pivan-harness kanban-transition", formatter_class=argparse.RawDescriptionHelpFormatter,
        description="Update a task's kanban.json (the only supported writer) and append a transition.\n\n"
                    "  Stage move:  pivan-harness kanban-transition <task> --phase implementation \\\n"
                    "                   --next-action \"...\" --evidence \"...\"\n"
                    "  Note only:   pivan-harness kanban-transition <task> --bookkeeping \\\n"
                    "                   --next-action \"...\" --evidence \"...\"\n\n"
                    "Stages: implementation, validation, delivery (aliases: coding, qa, review-pr).\n"
                    "Operational states keep the stage: needs-operator, blocked, ci-failed,\n"
                    "validation-failed, runner-merge-pending, done (done is not lifecycle close).\n"
                    "To cancel, use pivan-harness task-finalize <task> --cancel --close-authorized.\n"
                    "A lane move grants no start, merge or close authority.")
    parser.add_argument("path", type=resolve_arg, help="task directory or its kanban.json")
    parser.add_argument("--bookkeeping", action="store_true", help="descriptive reaffirmation, including agreeing already-Done/Complete tasks; preserve scheduler/attribution; no execution controls")
    parser.add_argument("--phase", choices=sorted(PHASE_DEFAULTS), metavar="PHASE",
                        help="stage or operational state (see above)")
    parser.add_argument("--lane", choices=sorted(CURRENT_LANES))
    parser.add_argument("--substate", help="manual mode: substate text (with --lane and --run-state)")
    parser.add_argument("--run-state", choices=sorted(state for state in SCHEDULER_STATES if state is not None),
                        help="required with manual --lane/--substate execution; incompatible with --bookkeeping")
    parser.add_argument("--next-action", required=True, help="what happens next and who owns it")
    parser.add_argument("--evidence", required=True, help="short factual basis for this update")
    parser.add_argument("--last-outcome", help="scheduler last-outcome text")
    parser.add_argument("--repo", dest="repos", action="append", help="ensure one repository record; repeatable")
    parser.add_argument("--repository-json", action="append", default=[], help="upsert one complete repository JSON object")
    parser.add_argument("--base-branch", help="with --repo: base branch, e.g. main")
    parser.add_argument("--feature-branch", help="with --repo: task feature branch")
    parser.add_argument("--deploy-target", help="with --repo: deploy target, if any")
    parser.add_argument("--pr-number", type=int, help="explicit positive PR identity; omitted scalar fields are preserved")
    parser.add_argument("--pr-url", help="explicit canonical GitHub PR identity; must agree with --pr-number")
    parser.add_argument("--pr-state", help="PR state, e.g. OPEN or MERGED")
    parser.add_argument("--pr-ci", help="short CI summary, e.g. pending, success, failed")
    parser.add_argument("--pr-task-link", help="task path linked from the PR")
    parser.add_argument("--pull-request-json", action="append", default=[], help="upsert JSON with repository plus canonical PR fields")
    parser.add_argument("--resume-prompt", help="handoff text for resuming the task")
    parser.add_argument("--transition-note", help="reason recorded on the transition entry")
    parser.add_argument("--timestamp", default=timestamp(), help="zoned ISO time to record (default: now)")
    return parser


def parse_transition(args: argparse.Namespace) -> TransitionRequest:
    if args.bookkeeping:
        execution_fields = (
            "phase", "run_state", "last_outcome", "repos", "repository_json", "base_branch",
            "feature_branch", "deploy_target", "pr_number", "pr_url", "pr_state", "pr_ci",
            "pr_task_link", "pull_request_json", "resume_prompt",
        )
        conflicts = ["--repo" if name == "repos" else "--" + name.replace("_", "-")
                     for name in execution_fields if getattr(args, name) not in (None, [])]
        if conflicts:
            raise SystemExit("--bookkeeping cannot combine with execution/metadata controls: " + ", ".join(conflicts))
    fields = vars(args).copy()
    del fields["path"]
    for key in ("repos", "repository_json", "pull_request_json"):
        fields[key] = tuple(fields[key] or ())
    return TransitionRequest(**fields)


def emit_update(kanban_path: Path, previous_lane: str, transition: Transition, bookkeeping: bool) -> None:
    print(
        f"updated {kanban_path}: {format_lane(previous_lane)} -> "
        f"{format_lane(transition.lane)} / {transition.substate} "
        f"({'bookkeeping; scheduler preserved' if bookkeeping else transition.run_state})"
    )


def main(selected_workspace: str | None = None) -> int:
    args = build_parser().parse_args()
    request = parse_transition(args)
    try:
        transition_task(args.path, request, selected_workspace=selected_workspace, emit_update=emit_update)
    except TransitionRefusal as error:
        raise SystemExit(str(error)) from error
    return 0


if __name__ == "__main__":
    raise SystemExit(main(os.environ.get("PIVAN_WORKSPACE_ROOT")))
