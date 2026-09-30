"""Coupled checklist/phase update. Two atomic replacements, not a transaction."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sys

from checklist_progress import visible_lines
from kanban_checkpoint_policy import (
    CHECKPOINT_PHASES, PHASE_DEFAULTS, load_runtime, status_of,
    declare_phase, validate_declaration, validate_metadata,
)
from task_resource_fence import admission, invalidate
from task_scratch import task_scratch_path, task_workspace
from task_state_io import atomic_text, task_writer


def digest(content):
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def assert_identity(content, task):
    lines = list(visible_lines(content))
    if not any(re.match(rf"^# Task {re.escape(task.name[:5])}\s", line) for line in lines):
        raise ValueError("Candidate task identity differs from its canonical task directory")
    if f"**Epic:** {task.parent.name}" not in lines:
        raise ValueError("Candidate Epic differs from its canonical epic directory")


def update(path, candidate, expected_sha256, phase=None, run_id=None, next_action=None, evidence=None, expected_kanban_sha256=None, *, expected_token=None, condition="working", reason=None):
    path = Path(os.path.abspath(path))
    if path.name != "checklist.md":
        raise ValueError("Checkpoint requires the canonical root checklist.md")
    task = path.parent
    workspace = task_workspace(task)
    scratch = task_scratch_path(task)
    recovery = scratch / "checkpoint-incomplete.json"
    with admission(workspace), task_writer(task):
        identity = (task.stat().st_dev, task.stat().st_ino)
        if recovery.exists():
            raise ValueError(f"Incomplete checkpoint retained at {recovery}; inspect both live files and reconcile before a new update")
        original = path.read_bytes().decode("utf-8")
        if path.is_symlink():
            raise ValueError("Refusing redirected checklist.md")
        if expected_token is None and digest(original) != expected_sha256:
            raise ValueError("Checklist changed since read; reread and rebuild candidate, do not overwrite")
        errors = load_runtime("rh-checklist")._verify_content(candidate, path)
        if errors:
            raise ValueError("Candidate checklist invalid: " + "; ".join(errors))
        assert_identity(candidate, task)
        old_status, status = status_of(original), status_of(candidate)
        if old_status in {"✅ Done", "❌ Cancelled"} or status in {"✅ Done", "❌ Cancelled"}:
            raise ValueError("Checkpoint cannot finalize, cancel or reopen a task; use lifecycle tooling")
        kanban_path = task / "kanban.json"
        if kanban_path.is_symlink():
            raise ValueError("Refusing redirected kanban.json")
        metadata_text = kanban_path.read_bytes().decode("utf-8") if kanban_path.exists() else None
        metadata = json.loads(metadata_text) if metadata_text is not None else None
        if metadata is not None:
            validate_metadata(metadata, old_status)
        if expected_token is not None:
            if metadata is None:
                raise ValueError("Task-state checkpoint requires existing Kanban metadata; no automatic creation")
            from task_state_snapshot import validate_token
            validate_token(expected_token, task, original, metadata)
            run_id = (metadata.get("scheduler") or {}).get("runId")
        scheduler = (metadata or {}).get("scheduler") or {}
        managed = (metadata or {}).get("modeType") == "Dispatcher-managed" and (
            bool(scheduler.get("runId")) or scheduler.get("runState") not in {None, "idle"}
        )
        if managed or phase is not None:
            if phase not in CHECKPOINT_PHASES:
                raise ValueError("Kanban execution update requires explicit --phase implementation|qa|review-pr|integrate, even when unchanged")
            if expected_token is None and (not expected_kanban_sha256 or digest(metadata_text) != expected_kanban_sha256):
                raise ValueError("Missing/stale --expected-kanban-sha256; reread fresh workflow/PR/gate facts before rebuilding the checkpoint")
            if not run_id or run_id != scheduler.get("runId"):
                raise ValueError("Missing/stale --run-id; reread canonical scheduler identity")
            if not scheduler.get("taskPath") or Path(scheduler["taskPath"]).resolve() != task:
                raise ValueError("Scheduler taskPath differs from checkpoint task identity")
            explicit = metadata.get("schemaVersion") == 3
            if not explicit and scheduler.get("runState") != "running":
                raise ValueError("Checkpoint cannot start/resume/settle a non-running worker. A compatible live worker uses task-recover after native required-check receipts resolve its recorded failure, or task-continue after explicit operator gate resolution. Missing capability cannot be backfilled. Only a disconnected worker uses native Resume. Never launch a duplicate worker.")
            if status != "🟡 In progress" and not (explicit and condition != "working" and status == "🔴 Blocked"):
                raise ValueError("Running checkpoint requires In progress; blocked/terminal status uses lifecycle routing")
            if not next_action or not next_action.strip() or not evidence or not evidence.strip():
                raise ValueError("Checkpoint requires non-empty --next-action and --evidence")
            at = datetime.now(timezone.utc).isoformat(timespec="seconds")
            if explicit:
                if condition != "working" and not (reason and reason.strip()):
                    raise ValueError("Blocked/operator-waiting checkpoint requires a nonempty --reason")
                previous = metadata["currentLane"]
                declaration_evidence = evidence if condition == "working" else f"{evidence}\nWork condition reason: {reason}"
                declare_phase(metadata, phase, condition, status, at, next_action, declaration_evidence)
                declaration = metadata["currentLane"]
            else:
                if condition != "working":
                    raise ValueError("Work conditions require schemaVersion 3; no silent migration")
                declaration = PHASE_DEFAULTS[phase]
                validate_declaration(metadata, declaration, status)
                previous = (metadata["currentLane"], metadata["substate"], scheduler["runState"])
                if previous != declaration:
                    metadata["transitions"].append({
                        "at": at, "phase": phase, "fromLane": metadata["currentLane"],
                        "toLane": declaration[0], "reason": "Explicit checklist checkpoint",
                        "evidence": evidence, "nextAction": next_action,
                    })
                metadata["currentLane"], metadata["substate"], _ = declaration
                metadata["lastUpdated"] = at
                metadata["handoffEvidence"] = evidence
                metadata["handoffNextAction"] = next_action
            # No scheduler settlement, timing, consent, gate or first-start writes.
            if not explicit:
                scheduler.pop("deadline", None)
            validate_metadata(metadata, status)
            rendered = json.dumps(metadata, indent=2, ensure_ascii=False) + "\n"
        else:
            if run_id:
                raise ValueError("No managed execution exists for this --run-id")
            rendered = metadata_text
        # Prevalidation above leaves both live files untouched. A durable recovery
        # record is retained on any interruption after this point, including SIGKILL.
        invalidate(workspace, task)
        task_scratch_path(task, create=True)
        atomic_text(recovery, json.dumps({
            "task": str(task), "runId": run_id, "phase": phase,
            "taskDevice": identity[0], "taskInode": identity[1],
            "originalChecklist": original, "candidateChecklist": candidate,
            "originalKanban": metadata_text, "candidateKanban": rendered,
        }, ensure_ascii=False, indent=2) + "\n")
        try:
            if (task.stat().st_dev, task.stat().st_ino) != identity:
                raise ValueError("Task directory identity changed during checkpoint")
            if path.read_bytes().decode("utf-8") != original or (kanban_path.read_bytes().decode("utf-8") if kanban_path.exists() else None) != metadata_text:
                raise ValueError("Concurrent external edit detected; reread and reconcile")
            atomic_text(path, candidate)
            if rendered != metadata_text:
                atomic_text(kanban_path, rendered)
            if path.read_bytes().decode("utf-8") != candidate or (kanban_path.read_bytes().decode("utf-8") if kanban_path.exists() else None) != rendered:
                raise ValueError("Concurrent external edit detected after replacement")
            recovery.unlink()
        except (OSError, ValueError) as error:
            raise ValueError(f"INCOMPLETE checkpoint: {error}; inspect/reconcile both live files using {recovery}; do not blindly retry") from error
    return "Checkpoint complete" + (f": {phase} (explicit reaffirmation)" if managed and previous == declaration else f": {phase or 'non-Kanban bookkeeping'}")


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    parser.add_argument("--content-file", type=Path, required=True)
    parser.add_argument("--expected-sha256", required=True)
    parser.add_argument("--expected-kanban-sha256")
    parser.add_argument("--phase", choices=CHECKPOINT_PHASES)
    parser.add_argument("--run-id")
    parser.add_argument("--next-action")
    parser.add_argument("--evidence")
    parser.add_argument("--condition", choices=("working", "blocked", "needs-operator"), default="working")
    parser.add_argument("--reason")
    args = parser.parse_args(argv)
    try:
        print(update(args.path, args.content_file.read_bytes().decode("utf-8"), args.expected_sha256,
                     args.phase, args.run_id, args.next_action, args.evidence, args.expected_kanban_sha256,
                     condition=args.condition, reason=args.reason))
        return 0
    except (ValueError, OSError) as error:
        print(f"Checkpoint rejected: {error}", file=sys.stderr)
        return 1
