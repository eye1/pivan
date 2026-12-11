#!/usr/bin/env python3

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

from task_stub_files import workspace_root
from task_stub_reservation import reserve
from task_stub_rules import ReservationError


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="pivan-harness reserve-task-id", description="Atomically reserve the next Pivan task ID")
    parser.add_argument("epic_path", help="Path to an E000N-* epic directory")
    parser.add_argument("slug", help="Task slug to append after the reserved TNNNN")
    parser.add_argument("--json", action="store_true", help="Print machine-readable JSON")
    return parser.parse_args(argv)


def print_result(result: dict[str, str], as_json: bool) -> None:
    if as_json:
        print(json.dumps(result, sort_keys=True))
        return
    print(f"TASK_ID={result['task_id']}")
    print(f"TASK_DIR={result['task_dir']}")
    print(f"TASK_STATE_DIR={result['version_dir']}")


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    try:
        result = reserve(Path(args.epic_path), args.slug, workspace=workspace_root())
    except ReservationError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print_result(result, args.json)
    return 0


if __name__ == "__main__":
    sys.exit(main())
