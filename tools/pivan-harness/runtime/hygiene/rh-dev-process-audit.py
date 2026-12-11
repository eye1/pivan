#!/usr/bin/env python3

from __future__ import annotations

import argparse
import json
import os
import sys
from dataclasses import asdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dev_process_audit import build_audit
from audit_rules import dev_report_lines


def main() -> int:
    parser = argparse.ArgumentParser(
        prog="pivan-harness dev-process-audit", formatter_class=argparse.RawDescriptionHelpFormatter,
        description="Read-only report of local dev-server process trees (node/vite/tauri/...) and why each is\n"
                    "kept or considered stale (closed task, active task/PR, user-owned, needs review).\n\n"
                    "  pivan-harness dev-process-audit [--json]\n\n"
                    "Stops nothing. Safe stale task processes are terminated automatically by the Pivan app;\n"
                    "never kill processes from a task session.")
    parser.add_argument("--json", action="store_true", help="emit JSON instead of a human-readable report")
    args = parser.parse_args()
    workspace = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", str(Path(__file__).resolve().parents[2]))).resolve()
    groups, errors = build_audit(workspace)
    if args.json:
        print(json.dumps({"errors": errors, "groups": [asdict(group) for group in groups]}, indent=2))
    else:
        for line in dev_report_lines(groups, errors):
            print(line)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
