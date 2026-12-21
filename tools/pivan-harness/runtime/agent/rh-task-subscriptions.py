#!/usr/bin/env python3
import argparse
import json
import sys

from caller_paths import resolve_arg
from task_start_policy import THINKING_LEVELS, parse_selection
from task_watch import TEXT_LIMIT, request, request_selection_message

ACTIONS = {
    "task-subscribe": ("subscribe", "Watch a task for session idle events in this conversation."),
    "task-unsubscribe": ("unsubscribe", "Stop watching a task from this conversation."),
    "task-subscriptions": ("list", "List watched tasks (including stale paths) and delegated creator request IDs."),
    "task-message": ("message", "Send direction or a coordinator decision. Task watchers receive the latest reply in session.idle. Unconfirmed settings changes withhold the message."),
}


def main(command, argv):
    action, description = ACTIONS[command]
    parser = argparse.ArgumentParser(prog=f"pivan-harness {command}", description=description,
                                     epilog="Requires a live Pivan session and matching app/runtime. Prints JSON.")
    if action == "message":
        target = parser.add_mutually_exclusive_group(required=True)
        target.add_argument("task", nargs="?", type=resolve_arg, help="Canonical task directory in this workspace")
        target.add_argument("--creator", metavar="REQUEST_ID", help="Request ID of a watched delegated creator before publication")
        parser.add_argument("--role", choices=("planning", "implementation"), help="Required if both task roles are live")
        parser.add_argument("--stdin", action="store_true", required=True, help="Read up to 8192 UTF-8 bytes from stdin")
        parser.add_argument("--model", metavar="PROVIDER/MODEL", help="Switch a settled idle session before messaging; requires Act as operator")
        parser.add_argument("--thinking-level", metavar="LEVEL", help="Set thinking before messaging: " + ", ".join(THINKING_LEVELS))
    elif action != "list":
        parser.add_argument("task", type=resolve_arg, help="Canonical task directory in this workspace")
    args = parser.parse_args(argv)
    payload = {"action": action}
    if action == "message" and args.creator is not None:
        payload["creatorRequestId"] = args.creator
    elif action != "list":
        payload["task"] = str(args.task)
    try:
        if action == "message":
            raw = sys.stdin.buffer.read(TEXT_LIMIT + 1)
            if len(raw) > TEXT_LIMIT:
                raise ValueError("Message exceeds 8192 UTF-8 bytes")
            payload.update(role=args.role, text=raw.decode("utf-8"))
            selection = parse_selection(args.model, args.thinking_level, False)
            if selection:
                payload["selection"] = selection
        result = request_selection_message(payload) if "selection" in payload else request(payload)
    except UnicodeError:
        result = {"status": "rejected", "message": "Message must be valid UTF-8"}
    except ValueError as error:
        result = {"status": "rejected", "message": str(error)}
    print(json.dumps(result))
    return 0 if result["status"] == "ok" else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2:]))
