#!/usr/bin/env python3
import argparse
import json
import os
from pathlib import Path
import sys

from task_watch import request


def main(argv):
    parser = argparse.ArgumentParser(
        prog="pivan-harness session-brief",
        description="Link or replace the brief shown for this live epic assistant or duty session.",
        epilog="Prints one JSON result: status and path, or status and message. "
               "Exit 0 only when the app confirmed the saved link. Running it again is safe.",
    )
    parser.add_argument("path", help="Existing .md file directly in this epic's briefs/ folder; relative to your directory")
    args = parser.parse_args(argv)
    try:
        caller = Path(os.environ.get("PIVAN_INVOKER_CWD") or Path.cwd())
        result = request({"action": "session-brief", "path": str(caller / args.path)})
    except (OSError, ValueError) as error:
        result = {"status": "rejected", "message": str(error)}
    print(json.dumps(result))
    return 0 if result["status"] == "ok" else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
