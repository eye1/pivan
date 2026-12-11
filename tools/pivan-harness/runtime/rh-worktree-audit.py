#!/usr/bin/env python3

from __future__ import annotations

import argparse
import json
import os
from dataclasses import asdict
from pathlib import Path

from worktree_audit import build_audit
from audit_rules import relative_path, worktree_report_lines


def main() -> int:
    parser = argparse.ArgumentParser(
        prog="pivan-harness worktree-audit", formatter_class=argparse.RawDescriptionHelpFormatter,
        description="Read-only report of task worktrees under the app-owned root and why each would be\n"
                    "kept, reviewed or is safe to remove (task status, PR state, dirt, running processes).\n\n"
                    "  pivan-harness worktree-audit [--json]\n\n"
                    "Removes nothing: worktree disposal is scheduler-owned. For why a closed task's\n"
                    "resources were not removed yet, see 'pivan-harness task-retention inspect'.")
    parser.add_argument("--json", action="store_true", help="emit JSON instead of a human-readable report")
    args = parser.parse_args()

    workspace = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", str(Path(__file__).resolve().parents[1]))).resolve()
    items, roots = build_audit(workspace)
    if args.json:
        print(json.dumps([asdict(item) for item in items], indent=2))
    elif not items:
        print("No worktrees found under " + ", ".join(relative_path(root, workspace) for root in roots))
    else:
        for line in worktree_report_lines(items):
            print(line)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
