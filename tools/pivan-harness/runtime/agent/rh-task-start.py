#!/usr/bin/env python3
import argparse
import json
import sys

from caller_paths import resolve_arg
from task_ready import handoff
from task_ready_policy import rejection
from task_start import delegated_request, request
from task_start_policy import SelectionCapabilityUnavailable, SelectionError, THINKING_LEVELS, parse_selection, read_review_request


HELP = """Ask the Pivan app to start or review a task, or change its successor chain. This command
never starts a session itself; the app checks consent and launches the session.

Modes:
  pivan-harness task-start <task> [--model provider/model] [--thinking-level level]
      Start a created or watched task with Coordinator mode enabled. Without that grant,
      only opted-in guided Create without choices may request early handoff.
  pivan-harness task-start <task> --resume [--model provider/model] [--thinking-level level]
      Reopen the worker using Coordinator mode, without sending a prompt.
      Explicit choices must be confirmed before execution. Never start your own worker.
  pivan-harness task-start <task> --operator-message latest [--model provider/model] [--thinking-level level]
      Start that task in a separate background session, only when the operator's chat
      explicitly named it. A specific native message ID may replace latest. Omitted
      choices use defaults; rejected explicit choices stop before task input.
  pivan-harness task-start <task> --review --stdin [--operator-message latest] [--model provider/model] [--thinking-level level]
      Launch a reviewer for a Done task, with the operator's original request on stdin
      (at most 8192 bytes). Needs Coordinator mode or --operator-message.
  pivan-harness task-start <predecessor> --approve-chain --operator-message latest
  pivan-harness task-start <predecessor> --revoke --operator-message latest
      Approve or revoke the named chain. An enabled coordinator may omit
      --operator-message only when all affected tasks are in scope.

With a live owner (or, for --review, a live reviewer) this prints live-session with its ID and role.
Use task-message to contact that session; no new session was launched.
Prints JSON. Exit 0 accepted/submitted/live-session; exit 1 rejected (inspect "reason"/"recovery";
never retry blindly or start another way). Missing capability needs an app/runtime upgrade."""


def main():
    parser = argparse.ArgumentParser(prog="pivan-harness task-start", description=HELP,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("task", type=resolve_arg, help="Absolute canonical task directory (epics/E000N-*/TNNNN-*)")
    parser.add_argument("--operator-message", help="Native message ID or latest; you attest that this explicit operator message names this action and target")
    parser.add_argument("--no-subscribe", action="store_true", help="Do not watch the task after a successful Start, review or chain approval")
    parser.add_argument("--model", help="Explicit provider/model identity for this session")
    parser.add_argument("--thinking-level", help="Explicit Pi thinking level: " + ", ".join(THINKING_LEVELS))
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--approve-chain", action="store_true",
                         help="Approve the successor chain currently declared in this task's kanban.json")
    actions.add_argument("--revoke", action="store_true", help="Revoke this task's approved successor chain")
    actions.add_argument("--resume", action="store_true", help="Resume the retained worker using Coordinator mode")
    actions.add_argument("--review", action="store_true", help="Launch a reviewer for this Done task; requires --stdin")
    parser.add_argument("--stdin", action="store_true", help="Read the operator's original request for --review")
    args = parser.parse_args()
    if args.review != args.stdin:
        parser.error("--review and --stdin go together")
    try:
        selection = parse_selection(args.model, args.thinking_level, args.approve_chain or args.revoke)
        action = ("approve-chain" if args.approve_chain else "revoke" if args.revoke
                  else "resume" if args.resume else "review" if args.review else "start")
        review = {"review_request": read_review_request(sys.stdin.buffer)} if args.review else {}
        if args.operator_message and args.resume:
            raise SelectionError("--resume uses Coordinator mode; otherwise use the task's Resume control.")
        if args.operator_message:
            options = {"selection": selection} if selection else {}
            if args.no_subscribe:
                options["no_subscribe"] = True
            result = request(args.task, args.operator_message, action, **options, **review)
        else:
            result = delegated_request(args.task, action, args.no_subscribe, selection=selection or None, **review)
            if result is None:
                if args.review:
                    raise SelectionError("A review needs Coordinator mode or --operator-message naming the task; no request was published.")
                if selection:
                    raise SelectionError("Task-start choices require Coordinator mode or explicit --operator-message for Start; no request was published.")
                if action != "start":
                    result = {"status": "rejected", "message": "Coordinator mode is off or unavailable; cite explicit operator-message consent."}
                else:
                    try:
                        result = handoff(args.task)
                    except (OSError, ValueError, KeyError, TypeError) as error:
                        result = rejection(error)
                        result["message"] = "No live Coordinator mode grant; " + result.get("message", "ordinary Start requires operator consent.")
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
