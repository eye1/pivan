#!/usr/bin/env python3
import argparse
import json
from pathlib import Path
import sys

from task_watch import request


def main(argv):
    parser = argparse.ArgumentParser(
        prog="pivan-harness duty",
        description="Commands of a live duty session. Prints JSON.",
    )
    operations = parser.add_subparsers(dest="operation", required=True)
    operations.add_parser("list", help="List this epic's open duty items, their sessions and live task creators")
    close = operations.add_parser("close", help="Close this duty session when nothing is left")
    close.add_argument("--leave", action="append", default=[], metavar="TASK",
                       help="Task directory to leave open for a later duty session; repeat as needed")
    args = parser.parse_args(argv)
    closing = args.operation == "close"
    payload = {"action": "duty-list"}
    if closing:
        payload = {"action": "duty-close", "leave": [Path(task).name for task in args.leave]}
    try:
        result = request(payload, wait=12)
    except ValueError as error:
        result = {"status": "refused", "reason": str(error)}
    if result["status"] == "rejected":
        result = {"status": "refused", "reason": result["message"]}
    print(json.dumps(result))
    return 0 if result["status"] == ("closed" if closing else "ok") else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
