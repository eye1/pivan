#!/usr/bin/env python3
import argparse
import json
import sys

from caller_paths import resolve_arg
from task_watch import request

MAX_BYTES = 256


def main(argv):
    parser = argparse.ArgumentParser(
        prog="pivan-harness notify",
        description="Ask for the operator's attention with a macOS notification from a live Pivan session.",
        epilog=(
            "The reason may be read aloud. Write one short, plain sentence that names the work in words "
            "and says what the operator needs to do, for example: Approve the signing prompt for the Pivan release. "
            "Leave out ticket and PR numbers, hashes, paths, branch names, commands, links, and symbols. "
            "Pivan shows the ticket number on screen. "
            "Prints one JSON result. Exit 0 only when macOS accepted the notification. Never retries."
        ),
    )
    parser.add_argument("--stdin", action="store_true", required=True, help="Read a reason of up to 256 UTF-8 bytes")
    parser.add_argument("--task", type=resolve_arg, help="Task to show and fall back to (default: target session's task)")
    parser.add_argument("--session", help="Exact live session ID to open on click (default: caller's session)")
    args = parser.parse_args(argv)
    try:
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("Notification reason exceeds 256 UTF-8 bytes")
        text = raw.decode("utf-8")
        if not text.strip():
            raise ValueError("Supply a nonblank notification reason on stdin")
        result = request({
            "action": "notify", "text": text,
            "task": str(args.task) if args.task is not None else None,
            "session": args.session,
        })
    except UnicodeError:
        result = {"status": "rejected", "message": "Notification reason must be valid UTF-8"}
    except ValueError as error:
        result = {"status": "rejected", "message": str(error)}
    print(json.dumps(result))
    return 0 if result["status"] == "delivered" else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
