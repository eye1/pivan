#!/usr/bin/env python3

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from task_index_audit import AuditError, audit, audit_and_repair
from task_index_rules import Issue

ROOT = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", Path.cwd())).resolve()


def report_fixes(issues: list[Issue]) -> None:
    for issue in issues:
        print(f"FIX {issue.format()}")


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="pivan-harness index-audit", description="Audit or repair Pivan epic INDEX.md task rows.")
    parser.add_argument("--epic", help="Scope to one epic slug or unique E000N prefix.")
    parser.add_argument(
        "--scope",
        nargs="*",
        help="Scope audit to one or more epic/task directories; use --scope with no values for an empty audit set.",
    )
    parser.add_argument("--repair", action="store_true", help="Rewrite inconsistent INDEX.md task tables.")
    parser.add_argument(
        "--strict-active-progress",
        action="store_true",
        help="Treat active-task progress warnings as failures (used by explicit repair flows).",
    )
    parser.add_argument("--root", type=Path, default=ROOT, help=argparse.SUPPRESS)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv or sys.argv[1:])
    root = args.root.resolve()
    try:
        if args.repair:
            result = audit_and_repair(root, args.epic, args.scope, report_fixes)
            if result.remaining:
                for issue in result.remaining:
                    print(f"REMAINING {issue.format()}", file=sys.stderr)
                return 1
            if result.changed:
                print(f"✅ repaired INDEX.md tables: {', '.join(result.changed)}")
            else:
                print("✅ INDEX.md audit clean; no repair needed")
            return 0

        issues = audit(root, args.epic, args.scope)
        warnings = [
            issue for issue in issues
            if not issue.fatal and not args.strict_active_progress
        ]
        failures = [
            issue for issue in issues
            if issue.fatal or args.strict_active_progress
        ]
        for issue in warnings:
            print(f"WARN {issue.format()}")
        if failures:
            for issue in failures:
                print(issue.format())
            print(f"❌ INDEX.md audit found {len(failures)} inconsistency(s)", file=sys.stderr)
            return 1
        if warnings:
            print(f"✅ INDEX.md audit clean ({len(warnings)} active progress warning(s))")
        else:
            print("✅ INDEX.md audit clean")
        return 0
    except AuditError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
