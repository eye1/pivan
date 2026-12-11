#!/usr/bin/env python3
"""Legacy guided-creator launch handoff by default; prefer task-start for opted-in creators.
Use --verify-only WORKSPACE for read-only target inspection, which may reject a locked task.
Neither mode grants execution authorization to an already-started worker.
"""
import argparse
import json
from pathlib import Path
from subprocess import SubprocessError
import sys

from task_ready import handoff, verify
from task_ready_policy import Refusal, rejection


def main():
    parser = argparse.ArgumentParser(prog="pivan-harness task-ready", description=__doc__)
    parser.add_argument("task", type=Path)
    parser.add_argument("--verify-only", type=Path, metavar="WORKSPACE",
                        help="inspect the canonical target without creator sync or launch; not a worker authorization check")
    args = parser.parse_args()
    try:
        if args.verify_only:
            try:
                print(verify(args.task, args.verify_only))
            except (OSError, ValueError, KeyError, TypeError) as error:
                raise Refusal("target-rejected") from error
        else:
            print(json.dumps(handoff(args.task)))
        return 0
    except (OSError, ValueError, KeyError, TypeError, SubprocessError) as error:
        print(json.dumps(rejection(error)))
        return 1


if __name__ == "__main__":
    sys.exit(main())
