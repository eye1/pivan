#!/usr/bin/env python3
"""Lint one Pivan task version for plan/checklist action-step duplication.

This check is intentionally single-task scoped. It is for new or explicitly
reviewed task artifacts, not a historical repository-wide guardrail.
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path


CHECKBOX_RE = re.compile(r"^\s*[-*]\s+\[[ xX]\]\s+(.+?)\s*$")
PLAN_LIST_RE = re.compile(r"^\s*(?:\d+[.)]|[-*])\s+(.+?)\s*$")
PHASE_PREFIX_RE = re.compile(r"^phase\s+\S+\s+(?:[-–—:]\s*)?", re.IGNORECASE)


def normalize_item(text: str) -> str:
    """Normalize a list item enough to detect duplicated action steps."""
    text = re.sub(r"`([^`]+)`", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"<[^>]+>", " ", text)
    text = text.strip().lower()
    text = PHASE_PREFIX_RE.sub("", text)
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def actionable_plan_items(plan_text: str) -> list[tuple[int, str, str]]:
    """Return normalized plan list items that look like execution actions."""
    items: list[tuple[int, str, str]] = []
    in_code = False
    for lineno, line in enumerate(plan_text.splitlines(), start=1):
        if line.strip().startswith("```"):
            in_code = not in_code
            continue
        if in_code:
            continue
        match = PLAN_LIST_RE.match(line)
        if not match:
            continue
        raw = match.group(1).strip()
        normalized = normalize_item(raw)
        # Avoid flagging tiny bullets, pure labels, and navigational fragments.
        if len(normalized.split()) < 4:
            continue
        items.append((lineno, raw, normalized))
    return items


def checklist_items(checklist_text: str) -> dict[str, list[str]]:
    items: dict[str, list[str]] = {}
    in_code = False
    for line in checklist_text.splitlines():
        if line.strip().startswith("```"):
            in_code = not in_code
            continue
        if in_code:
            continue
        match = CHECKBOX_RE.match(line)
        if not match:
            continue
        raw = match.group(1).strip()
        normalized = normalize_item(raw)
        if len(normalized.split()) < 4:
            continue
        items.setdefault(normalized, []).append(raw)
    return items


def resolve_paths(target: Path) -> tuple[Path, Path]:
    """Resolve target path to (plan.md, checklist.md)."""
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


def lint(plan: Path, checklist: Path) -> list[str]:
    checklist_norms = checklist_items(checklist.read_text())
    violations: list[str] = []
    for lineno, raw, normalized in actionable_plan_items(plan.read_text()):
        if normalized in checklist_norms:
            sample = checklist_norms[normalized][0]
            violations.append(
                f"RPL1: plan line {lineno} duplicates checklist action item: '{raw}' (checklist: '{sample}')"
            )
    return violations


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="pivan-harness plan-checklist-lint",
        description="Lint one Pivan task for duplicated plan/checklist action steps"
    )
    parser.add_argument("target", help="Path to task directory, plan.md, or checklist.md")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    try:
        plan, checklist = resolve_paths(Path(args.target))
        violations = lint(plan, checklist)
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    if violations:
        for violation in violations:
            print(violation, file=sys.stderr)
        return 1
    print("✅ plan/checklist action-step split valid")
    return 0


if __name__ == "__main__":
    sys.exit(main())
