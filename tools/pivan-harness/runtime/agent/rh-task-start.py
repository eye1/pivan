#!/usr/bin/env python3
import argparse
import json
import sys

from caller_paths import resolve_arg
from task_ready import handoff
from task_ready_policy import rejection
from task_start import delegated_request, request
from task_start_policy import SelectionCapabilityUnavailable, SelectionError, THINKING_LEVELS, parse_selection, read_review_request


NEEDS_ASSISTANT = "Only an epic assistant can do this without `--operator-message` naming the task."
RESUME_NEEDS_ASSISTANT = "Only an epic assistant can use `--resume`; otherwise use the task's Resume control."


HELP = """Request a session or chain change. Only the Pivan app checks consent and launches.

Modes (after the task path):
  Start (no flag)        Epic assistant starts a created or watched task. Otherwise,
                         only an opted-in guided Create can request early handoff, without choices.
  --resume               Epic assistant opens the retained worker without sending a prompt.
                         Explicit choices need confirmation. Never start your own worker.
  --review --stdin       Review a Done task; pass the operator's original request (1–8192 bytes).
  --friction             Inspect a Done task's friction read-only, without stdin.
  --approve-chain        Approve the declared chain from this predecessor.
  --revoke               Revoke the approved chain from this predecessor.

Review and friction need an in-scope epic assistant, Duty or --operator-message.
--operator-message latest (or a native message ID) must name the action and target.
For chain changes an epic assistant may omit it only if all affected tasks are in scope.
Model/thinking choices apply to session launch, not chains. Omitted choices use defaults;
rejected choices stop before task input. A reopened task's idle worker isn't an owner.

JSON: exit 0 accepted/submitted/live-session, exit 1 rejected. A live-session result
names its ID and role for task-message. Inspect refusal or uncertain outcomes; never
retry blindly or use another launch path. Missing capability needs an app/runtime upgrade."""


def main():
    parser = argparse.ArgumentParser(prog="pivan-harness task-start", description=HELP,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("task", type=resolve_arg, help="Absolute canonical task directory (epics/E000N-*/TNNNN-*)")
    parser.add_argument("--operator-message", help="Native message ID or latest; you attest that this explicit operator message names this action and target")
    parser.add_argument("--no-subscribe", action="store_true", help="Do not watch the task after a successful Start, review, friction launch or chain approval")
    parser.add_argument("--model", help="Explicit provider/model identity for this session")
    parser.add_argument("--thinking-level", help="Explicit Pi thinking level: " + ", ".join(THINKING_LEVELS))
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--approve-chain", action="store_true",
                         help="Approve the successor chain currently declared in this task's kanban.json")
    actions.add_argument("--revoke", action="store_true", help="Revoke this task's approved successor chain")
    actions.add_argument("--resume", action="store_true", help="Resume the retained worker (epic assistants only)")
    actions.add_argument("--review", action="store_true", help="Launch a reviewer for this Done task; requires --stdin")
    actions.add_argument("--friction", action="store_true", help="Inspect friction for this Done task; no --stdin")
    parser.add_argument("--stdin", action="store_true", help="Read the operator's original request for --review")
    args = parser.parse_args()
    if args.review != args.stdin:
        parser.error("--review and --stdin go together")
    try:
        selection = parse_selection(args.model, args.thinking_level, args.approve_chain or args.revoke)
        action = ("approve-chain" if args.approve_chain else "revoke" if args.revoke
                  else "resume" if args.resume else "review" if args.review else "friction" if args.friction else "start")
        review = {"review_request": read_review_request(sys.stdin.buffer)} if args.review else {}
        if args.operator_message and args.resume:
            raise SelectionError(RESUME_NEEDS_ASSISTANT)
        if args.operator_message:
            options = {"selection": selection} if selection else {}
            if args.no_subscribe:
                options["no_subscribe"] = True
            result = request(args.task, args.operator_message, action, **options, **review)
        else:
            result = delegated_request(args.task, action, args.no_subscribe, selection=selection or None, **review)
            if result is None:
                if args.resume:
                    raise SelectionError(RESUME_NEEDS_ASSISTANT)
                if args.review or args.friction or selection:
                    raise SelectionError(f"{NEEDS_ASSISTANT} No request was published.")
                if action != "start":
                    result = {"status": "rejected", "message": NEEDS_ASSISTANT}
                else:
                    try:
                        result = handoff(args.task)
                    except (OSError, ValueError, KeyError, TypeError) as error:
                        result = rejection(error)
                        result["message"] = f"{NEEDS_ASSISTANT} " + result.get("message", "")
        print(json.dumps(result))
        return 1 if result.get("status") == "rejected" else 0
    except SelectionError as error:
        print(json.dumps({"status": "rejected", "message": str(error)}))
        return 1
    except SelectionCapabilityUnavailable as error:
        print(json.dumps({"status": "rejected", "message": f"{error}; no request was published."}))
        return 1
    except (OSError, ValueError, KeyError, TypeError):
        print(json.dumps({"status": "rejected", "message": "No compatible session/operator consent or canonical target. Inspect task-start capability and task metadata; do not fabricate consent or use another launch API."}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
