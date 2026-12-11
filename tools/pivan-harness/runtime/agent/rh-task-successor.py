#!/usr/bin/env python3
"""Register a native-authorized successor; never launch or grant consent."""
import argparse
import json
from pathlib import Path
import sys

from task_successor import register


def main():
    parser = argparse.ArgumentParser(prog="pivan-harness task-successor", description=__doc__)
    parser.add_argument("successor", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(register(args.successor)))
        return 0
    except (OSError, ValueError, KeyError, TypeError):
        print(json.dumps({"status": "rejected", "message": "No compatible current-run successor grant. Inspect native edge consent and Kanban; coordinate upgrade/manual recovery, never use task-ready or a direct spawn."}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
