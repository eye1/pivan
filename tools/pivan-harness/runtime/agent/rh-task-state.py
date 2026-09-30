#!/usr/bin/env python3
"""Read/checkpoint facade; never worker launch, recovery or delivery authority."""
import argparse
import json
import os
from pathlib import Path
import sys

from checklist_checkpoint import update, assert_identity, digest
from kanban_checkpoint_policy import CHECKPOINT_PHASES, load_runtime, status_of, validate_metadata
from task_scratch import task_scratch_path, task_workspace
from task_state_io import atomic_text, task_writer
from task_state_snapshot import read_state
from task_resource_fence import admission, invalidate


def reconcile(task):
    """Roll forward only this exact interrupted pair; newer facts always refuse."""
    task = Path(os.path.abspath(task))
    scratch = task_scratch_path(task)
    journal = scratch / "checkpoint-incomplete.json"
    with admission(task_workspace(task)), task_writer(task, allow_incomplete=True):
        if journal.is_symlink():
            raise ValueError("Refusing redirected checkpoint journal")
        record = json.loads(journal.read_bytes().decode("utf-8"))
        stat = task.stat()
        if (record.get("task"), record.get("taskDevice"), record.get("taskInode")) != (str(task), stat.st_dev, stat.st_ino):
            raise ValueError("Incomplete pair lacks matching task inode; retain for reviewed reconciliation")
        paths = [task / "checklist.md", task / "kanban.json"]
        original = [record["originalChecklist"], record["originalKanban"]]
        candidate = [record["candidateChecklist"], record["candidateKanban"]]
        if any(path.is_symlink() for path in paths):
            raise ValueError("Refusing redirected task state")
        current = [path.read_bytes().decode("utf-8") if path.exists() else None for path in paths]
        if any(value not in (old, new) for value, old, new in zip(current, original, candidate)):
            raise ValueError("Conflicting newer task state; deterministic reconciliation refused")
        errors = load_runtime("rh-checklist")._verify_content(candidate[0], paths[0])
        if errors:
            raise ValueError("Invalid retained checklist: " + "; ".join(errors))
        assert_identity(candidate[0], task)
        if status_of(candidate[0]) in {"✅ Done", "❌ Cancelled"}:
            raise ValueError("Reconciliation cannot finalize/cancel/reopen")
        if candidate[1] is not None:
            validate_metadata(json.loads(candidate[1]), status_of(candidate[0]))
        invalidate(task_workspace(task), task)
        for path, value, observed in zip(paths, candidate, current):
            if value != observed:
                if value is None:
                    raise ValueError("Reconciliation never removes canonical state")
                atomic_text(path, value)
        if [path.read_bytes().decode("utf-8") if path.exists() else None for path in paths] != candidate:
            raise ValueError("Concurrent external edit during reconciliation; retain journal")
        archive = scratch / ("checkpoint-reconciled-" + digest(journal.read_text()) + ".json")
        atomic_text(archive, json.dumps(record, ensure_ascii=False, indent=2) + "\n")
        journal.unlink()
        return {"result": "reconciled", "archive": str(archive)}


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
    commands.add_parser("reconcile").add_argument("task", type=Path)
    args = parser.parse_args(argv)
    try:
        if args.operation == "read":
            result = read_state(args.task)
        elif args.operation == "reconcile":
            result = reconcile(args.task)
        else:
            result = {"result": update(args.task / "checklist.md", args.content_file.read_bytes().decode("utf-8"),
                None, args.phase, next_action=args.next_action, evidence=args.evidence,
                expected_token=args.expected, condition=args.condition, reason=args.reason)}
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except (ValueError, OSError) as error:
        print(json.dumps({"result": "rejected", "task": args.task.name[:5], "operation": args.operation,
                          "cause": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
