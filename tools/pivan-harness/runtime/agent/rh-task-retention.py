#!/usr/bin/env python3
"""Read-only report of which closed tasks' resources are eligible for scheduled cleanup."""
import argparse
import json
import os
from pathlib import Path
import signal
import sys

import task_retention


def main():
    parser = argparse.ArgumentParser(
        prog="pivan-harness task-retention", formatter_class=argparse.RawDescriptionHelpFormatter,
        description="Read-only report of which closed tasks' worktrees, scratch and feature branches the\n"
                    "Pivan scheduler will clean up, and why others are kept (e.g. missing Closed at).\n\n"
                    "  pivan-harness task-retention inspect\n\n"
                    "Prints JSON; writes nothing. Cleanup itself runs only in the app's scheduler\n"
                    "(App Settings > Scheduled cleanup expiration); never from a task session.")
    parser.add_argument("command", choices=("inspect",), help="inspect: read-only eligibility report")
    args = parser.parse_args()
    try:
        root = Path(os.environ["PIVAN_WORKSPACE_ROOT"])
        signal.signal(signal.SIGTERM, task_retention.cancel)
        result = task_retention.sweep(root, apply=False)
        print(json.dumps(result, sort_keys=True))
        return 1 if result["counts"]["failed"] else 0
    except (OSError, ValueError, RuntimeError, KeyError) as error:
        print(json.dumps({"schemaVersion": 1, "state": "failed", "error": str(error)[:1000]}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
