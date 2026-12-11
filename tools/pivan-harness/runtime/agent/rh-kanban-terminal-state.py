#!/usr/bin/env python3
"""Read-only structural inspection of task lifecycle state.

Completion is a caller-attributed judgment, not an evidence certificate. Legacy
RESULT names remain CLI-compatible: close-eligible means the saved lifecycle
handoff has a supported shape, never approval or proof of tests/merge/settlement.
Optional reports and supplied provider observations are not admission controls.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
from kanban_schema import CheckRunRef as CheckRunRef, PrState as PrState, parse_actions_run_id as parse_actions_run_id
from kanban_schema import parse_pr_item as parse_pr_item, kanban_requires_hosted_ci_gate as kanban_requires_hosted_ci_gate
from kanban_terminal_verification import Finding as Finding, Result as Result
from kanban_terminal_verification import parse_checklist_status as parse_checklist_status, verify as verify

def load_pr_metadata(path: Path | None) -> list[PrState]:
    if path is None:
        return []
    raw = json.loads(path.read_text())
    items = raw if isinstance(raw, list) else [raw]
    if not all(isinstance(item, dict) for item in items):
        raise ValueError("PR observation input must contain objects")
    return [parse_pr_item(item) for item in items]


def resolve_paths(path: Path) -> tuple[Path, Path]:
    path = path.absolute()
    if path.is_file():
        if path.name not in {"kanban.json", "checklist.md"}:
            raise ValueError("Expected task directory, kanban.json or checklist.md")
        path = path.parent
    return path / "kanban.json", path / "checklist.md"


def print_result(result):
    print(f"RESULT: {result.outcome}")
    print("Lifecycle inspection: attributed/1; evidence certification: none; authority: none")
    for finding in result.findings:
        print(f"- {finding.severity}: {finding.message}")


def exit_code(outcome):
    return 0 if outcome in {"safe-to-continue", "close-eligible"} else 3


def main(argv=None):
    parser = argparse.ArgumentParser(prog="pivan-harness kanban-terminal-state", description=__doc__)
    parser.add_argument("path", nargs="?", default=".")
    parser.add_argument("--pr-json", type=Path, help="optional provider observations to display, never lifecycle permission")
    parser.add_argument("--soft-exit", "--report-only", action="store_true")
    args = parser.parse_args(argv)
    try:
        result = verify(*resolve_paths(Path(args.path)), load_pr_metadata(args.pr_json))
    except (OSError, ValueError, TypeError, KeyError) as error:
        result = Result("failed", [Finding("failed", str(error))])
    print_result(result)
    return 0 if args.soft_exit else exit_code(result.outcome)


if __name__ == "__main__":
    sys.exit(main())
