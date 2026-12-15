#!/usr/bin/env python3

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from plan_checklist_rules import checklist_items, goal_warnings, lint
from caller_paths import resolve_arg


def resolve_paths(target: Path) -> tuple[Path, Path]:
    target = target.resolve()
    if target.is_dir():
        plan = target / "plan.md"
        checklist = target / "checklist.md"
    elif target.name == "plan.md":
        plan = target
        checklist = target.with_name("checklist.md")
    elif target.name == "checklist.md":
        checklist = target
        plan = target.with_name("plan.md")
    else:
        raise ValueError("target must be a task directory, plan.md, or checklist.md")
    missing = [str(path) for path in (plan, checklist) if not path.is_file()]
    if missing:
        raise FileNotFoundError("missing required file(s): " + ", ".join(missing))
    return plan, checklist


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="pivan-harness plan-checklist-lint",
        description="Lint one Pivan task for duplicated plan/checklist action steps"
    )
    parser.add_argument("target", help="Path to task directory, plan.md, or checklist.md")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    try:
        plan, checklist = resolve_paths(resolve_arg(args.target))
        items = checklist_items(checklist.read_text())
        violations = lint(plan.read_text(), items)
        warnings = goal_warnings(checklist.read_text())
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    for warning in warnings:
        print(warning, file=sys.stderr)
    if violations:
        for violation in violations:
            print(violation, file=sys.stderr)
        return 1
    print("✅ plan/checklist action-step split valid")
    return 0


if __name__ == "__main__":
    sys.exit(main())
