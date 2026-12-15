#!/usr/bin/env python3

from __future__ import annotations

import argparse
from dataclasses import asdict
import json

from caller_paths import resolve_arg
from task_creation_check import check_task


def main() -> int:
    parser = argparse.ArgumentParser(
        prog="pivan-harness task-creation-check",
        description="Check one new task packet before or after finalization: checklist, plan/checklist split, Kanban creation "
                    "configuration and relative Markdown links. Read-only; does not sync progress or authorize Start.",
    )
    parser.add_argument("task", type=resolve_arg, help="absolute canonical new task directory")
    parser.add_argument("--json", action="store_true", help="emit a JSON report instead of text")
    args = parser.parse_args()

    error = None
    try:
        checks = check_task(args.task)
    except (OSError, ValueError, RuntimeError) as exc:
        checks, error = [], str(exc)
    ok = error is None and all(check.passed for check in checks)
    if args.json:
        print(json.dumps({"ok": ok, "error": error, "checks": [asdict(check) for check in checks]}))
    elif error is not None:
        print(f"FAIL task: {error}")
    else:
        for check in checks:
            print(f"{'PASS' if check.passed else 'FAIL'} {check.name}")
            for diagnostic in check.diagnostics:
                print(f"  {diagnostic}")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
