#!/usr/bin/env python3
import argparse
import json
from pathlib import Path
import sys

from task_watch import request

# Repair reads the provider and publishes a task; the app answers when both are done.
WAIT = {"list": 40, "close": 40, "repair": 420, "decline": 200}


def main(argv):
    parser = argparse.ArgumentParser(
        prog="pivan-harness duty",
        description="Commands of a live duty session. Prints JSON.",
    )
    operations = parser.add_subparsers(dest="operation", required=True)
    operations.add_parser("list", help="List this epic's open duty items, failed runs, sessions and live task creators")
    close = operations.add_parser("close", help="Close this duty session when nothing is left")
    close.add_argument("--leave", action="append", default=[], metavar="TASK_OR_RUN",
                       help="Task directory or run ID to leave open for a later duty session; repeat as needed")
    repair = operations.add_parser("repair", help="Create a failed run's one repair task without starting it; "
                                                  "can take minutes and is safe to repeat")
    decline = operations.add_parser("decline", help="Record that a failed run needs no repair")
    for command in (repair, decline):
        command.add_argument("run_id", type=int, metavar="RUN_ID")
    decline.add_argument("--reason", required=True, help="One line, at most 120 characters")
    args = parser.parse_args(argv)
    closing = args.operation == "close"
    payload = {"action": "duty-" + args.operation}
    if closing:
        payload["leave"] = [Path(task).name for task in args.leave]
    if args.operation in ("repair", "decline"):
        payload["runId"] = args.run_id
    if args.operation == "decline":
        payload["reason"] = args.reason
    try:
        result = request(payload, wait=WAIT[args.operation])
    except ValueError as error:
        result = {"status": "refused", "reason": str(error)}
    if result["status"] == "rejected":
        result = {"status": "refused", "reason": result["message"]}
    if result["status"] == "unknown" and args.operation in ("repair", "decline"):
        result["message"] = "Outcome unknown. Check `pivan-harness duty list`; running the command again is safe."
    print(json.dumps(result))
    return 0 if result["status"] == ("closed" if closing else "ok") else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
