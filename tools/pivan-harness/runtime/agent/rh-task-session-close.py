#!/usr/bin/env python3
import argparse
import json
import sys

from caller_paths import resolve_arg
from task_watch import request


def main(argv):
    parser = argparse.ArgumentParser(
        prog="pivan-harness task-session-close",
        description="Ask the app to close one created or watched helper. Requires Coordinator mode.",
    )
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("task", nargs="?", type=resolve_arg, help="Canonical task directory in this workspace")
    target.add_argument("--creator", metavar="REQUEST_ID", help="Watched creator request before publication")
    parser.add_argument("--role", choices=("planning", "implementation", "review"), help="Select a role for a task target")
    args = parser.parse_args(argv)
    if args.creator is not None and args.role is not None:
        parser.error("--role applies only to a task target")
    payload = {"action": "close"}
    if args.creator is not None:
        payload["creatorRequestId"] = args.creator
    else:
        payload.update(task=str(args.task), role=args.role)
    try:
        result = request(payload, wait=12)
    except ValueError as error:
        result = {"status": "refused", "reason": str(error)}
    if result["status"] == "rejected":
        result = {"status": "refused", "reason": result["message"]}
    print(json.dumps(result))
    return 0 if result["status"] == "closed" else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
