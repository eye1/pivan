#!/usr/bin/env python3
"""Inspect terminal-task age eligibility or apply the selected-workspace retention policy."""
import argparse
import json
import os
from pathlib import Path
import signal
import sys

import task_retention


def main():
    parser = argparse.ArgumentParser(prog="pivan-harness task-retention", description=__doc__)
    parser.add_argument("command", choices=("inspect", "apply"))
    args = parser.parse_args()
    try:
        root = Path(os.environ["PIVAN_WORKSPACE_ROOT"])
        signal.signal(signal.SIGTERM, task_retention.cancel)
        result = task_retention.sweep(root, apply=args.command == "apply")
        print(json.dumps(result, sort_keys=True))
        return 1 if result["counts"]["failed"] else 0
    except (OSError, ValueError, RuntimeError, KeyError) as error:
        print(json.dumps({"schemaVersion": 1, "state": "failed", "error": str(error)[:1000]}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
