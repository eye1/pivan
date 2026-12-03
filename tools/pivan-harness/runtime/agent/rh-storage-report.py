#!/usr/bin/env python3
"""Read-only storage cleanup report for the selected workspace.

  pivan-harness storage-report [--json] [--top N]

Measures Main repos build output, Worktrees, Artifacts, Disposable scratches and
Other scratches (task files in epics/ are excluded) with bounded, no-follow,
same-device traversal. Each item has its size, exact path, owner task, status,
Closed at, age, verdict (candidate or kept) and reasons. Gains count each inode
once and never include artifacts. Incomplete or unknown evidence is reported as
such, never as zero or eligibility. Writes nothing; removal of exact named paths
is a separate, explicit step.
"""
import argparse
import json
import os
from pathlib import Path
import sys

import storage_report


def top_count(value):
    number = int(value)
    if not 1 <= number <= storage_report.MAX_TOP:
        raise argparse.ArgumentTypeError(f"--top must be between 1 and {storage_report.MAX_TOP}")
    return number


def main():
    parser = argparse.ArgumentParser(prog="pivan-harness storage-report",
                                     formatter_class=argparse.RawDescriptionHelpFormatter,
                                     description=__doc__)
    parser.add_argument("--json", action="store_true", help="print the full machine-readable report")
    parser.add_argument("--top", type=top_count, default=storage_report.DEFAULT_TOP,
                        help=f"candidates and large kept items per category (default {storage_report.DEFAULT_TOP}, "
                             f"max {storage_report.MAX_TOP})")
    args = parser.parse_args()
    try:
        result = storage_report.build(Path(os.environ["PIVAN_WORKSPACE_ROOT"]), top=args.top)
    except (OSError, ValueError, KeyError) as exc:
        print(json.dumps({"schemaVersion": storage_report.SCHEMA_VERSION, "state": "failed",
                          "error": str(exc)[:1000]}) if args.json else f"storage-report failed: {exc}",
              file=sys.stdout if args.json else sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True) if args.json else storage_report.render(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
