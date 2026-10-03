#!/usr/bin/env python3
"""Task-state intent/checkpoint facade, never worker or delivery authority."""
import argparse
import json
from pathlib import Path
import sys

from checklist_checkpoint import update
from kanban_checkpoint_policy import CHECKPOINT_PHASES
from task_state_intent import IntentRefused
from task_state_reconcile import reconcile
from task_state_snapshot import read_state


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="operation", required=True)
    read = commands.add_parser("read")
    read.add_argument("task", type=Path)
    read.add_argument("--json", action="store_true")
    checkpoint = commands.add_parser("checkpoint")
    checkpoint.add_argument("task", type=Path)
    checkpoint.add_argument("--expected", required=True)
    checkpoint.add_argument("--content-file", type=Path, required=True)
    checkpoint.add_argument("--phase", choices=CHECKPOINT_PHASES, required=True)
    checkpoint.add_argument("--condition", choices=("working", "blocked", "needs-operator"), default="working")
    checkpoint.add_argument("--reason")
    checkpoint.add_argument("--next-action", required=True)
    checkpoint.add_argument("--evidence", required=True)
    intent = commands.add_parser("update")
    intent.add_argument("task", type=Path)
    intent.add_argument("--complete", action="append", default=[])
    intent.add_argument("--section")
    intent.add_argument("--next-action")
    intent.add_argument("--expect-next-action")
    intent.add_argument("--phase", choices=CHECKPOINT_PHASES)
    intent.add_argument("--expect-phase", choices=CHECKPOINT_PHASES)
    intent.add_argument("--condition", choices=("working", "blocked", "needs-operator"))
    intent.add_argument("--reason")
    intent.add_argument("--evidence")
    commands.add_parser("reconcile").add_argument("task", type=Path)
    args = parser.parse_args(argv)
    try:
        if args.operation == "read":
            result = read_state(args.task)
        elif args.operation == "reconcile":
            result = reconcile(args.task)
        elif args.operation == "update":
            if not (args.complete or args.next_action is not None or args.phase):
                raise ValueError("At least one --complete, --next-action or --phase intent is required")
            result = update(args.task / "checklist.md", None, None, intent=vars(args))
        else:
            result = {"result": update(args.task / "checklist.md", args.content_file.read_bytes().decode("utf-8"),
                None, args.phase, next_action=args.next_action, evidence=args.evidence,
                expected_token=args.expected, condition=args.condition, reason=args.reason)}
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except (ValueError, OSError, KeyError, TypeError) as error:
        result = {"result": "rejected", "task": args.task.name[:5], "operation": args.operation, "cause": str(error)}
        if isinstance(error, IntentRefused):
            result["recovery"] = error.recovery
        print(json.dumps(result, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
