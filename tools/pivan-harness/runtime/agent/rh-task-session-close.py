#!/usr/bin/env python3
import argparse
import json
import sys

from caller_paths import resolve_arg
from task_watch import request


def main(argv):
    parser = argparse.ArgumentParser(
        prog="pivan-harness task-session-close",
        description="Close one eligible tab as an epic assistant or Duty, without deleting its transcript.",
    )
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("task", nargs="?", type=resolve_arg, help="Canonical task directory in this workspace")
    target.add_argument("--creator", metavar="REQUEST_ID", help="Watched creator request before publication")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--role", choices=("planning", "implementation", "review", "friction"), help="Select task role")
    mode.add_argument("--replaced", action="store_true", help="Close an earlier worker, never the live follow-up; Duty must have started the follow-up")
    parser.add_argument("--transcript", metavar="PATH", help="With --replaced, select the exact earlier transcript you reviewed")
    args = parser.parse_args(argv)
    if args.creator is not None and (args.role is not None or args.replaced):
        parser.error("--role and --replaced apply only to a task target")
    if args.transcript is not None and not args.replaced:
        parser.error("--transcript requires --replaced")
    if args.replaced:
        payload = {"action": "close-replaced", "task": str(args.task), "transcript": args.transcript}
    elif args.creator is not None:
        payload = {"action": "close", "creatorRequestId": args.creator}
    else:
        payload = {"action": "close", "task": str(args.task), "role": args.role}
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
