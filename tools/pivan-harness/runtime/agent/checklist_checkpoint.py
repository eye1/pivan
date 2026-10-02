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
    CHECKPOINT_PHASES, load_runtime, status_of,
    declare_phase, validate_metadata,
)
from task_resource_fence import admission, invalidate
from task_scratch import task_scratch_path, task_workspace
from task_state_io import atomic_text, task_writer, read_task_metadata
from task_state_intent import apply_intent, IntentRefused


def digest(content):
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def assert_identity(content, task):
    lines = list(visible_lines(content))
    if not any(re.match(rf"^# Task {re.escape(task.name[:5])}\s", line) for line in lines):
        raise ValueError("Candidate task identity differs from its canonical task directory")
    if f"**Epic:** {task.parent.name}" not in lines:
        raise ValueError("Candidate Epic differs from its canonical epic directory")


def update(path, candidate, expected_sha256, phase=None, run_id=None, next_action=None, evidence=None, expected_kanban_sha256=None, *, expected_token=None, condition="working", reason=None, intent=None):
    path = Path(os.path.abspath(path))
    if path.name != "checklist.md":
        raise ValueError("Checkpoint requires the canonical root checklist.md")
    task = path.parent
    workspace = task_workspace(task)
    scratch = task_scratch_path(task)
    recovery = scratch / "checkpoint-incomplete.json"
    with admission(workspace), task_writer(task, allow_incomplete=intent is not None):
        identity = (task.stat().st_dev, task.stat().st_ino)
        recovered = None
        if intent is not None:
            read_task_metadata(task, current_writer=True)
            if recovery.exists():
                from task_state_reconcile import reconcile_locked
                recovered = reconcile_locked(task, automatic=True, intent=intent)
            try:
                return update_intent_locked(path, intent, recovered)
            except (ValueError, OSError) as error:
                raise IntentRefused(str(error), recovered) from error
        if recovery.exists():
            raise ValueError(f"Incomplete checkpoint retained at {recovery}; inspect both live files and reconcile before a new update")
        return update_locked(path, candidate, expected_sha256, phase, run_id, next_action, evidence,
                             expected_kanban_sha256, expected_token=expected_token,
                             condition=condition, reason=reason)


def update_intent_locked(path, intent, recovered):
    task = path.parent
    original = path.read_bytes().decode("utf-8")
    metadata, metadata_text = read_task_metadata(task, current_writer=True)
    validate_metadata(metadata, status_of(original))
    candidate, changed = apply_intent(original, metadata, intent)
    phase = intent.get("phase")
    # The existing save owner receives a freshly built candidate and token under
    # the same lease. No caller-controlled metadata/candidate reaches this path.
    from task_state_snapshot import token_for
    original_metadata = json.loads(metadata_text)
    result = update_locked(path, candidate, None, phase,
                           (metadata.get("scheduler") or {}).get("runId"),
                           intent.get("next_action") or metadata.get("handoffNextAction"),
                           intent.get("evidence"), expected_token=token_for(task, original, original_metadata),
                           condition=intent.get("condition") or "working", reason=intent.get("reason"),
                           intent_metadata=metadata)
    return {"result": "applied" if changed or phase else "already-satisfied", "recovery": recovered,
            "checkpoint": result}


def update_locked(path, candidate, expected_sha256, phase=None, run_id=None, next_action=None, evidence=None,
                  expected_kanban_sha256=None, *, expected_token=None, condition="working", reason=None,
                  intent_metadata=None):
        task = path.parent
        workspace = task_workspace(task)
        recovery = task_scratch_path(task) / "checkpoint-incomplete.json"
        identity = (task.stat().st_dev, task.stat().st_ino)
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
        if intent_metadata is not None:
            metadata, metadata_text = read_task_metadata(task, current_writer=True)
        else:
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
        if (managed or phase is not None) and not (intent_metadata is not None and phase is None):
            if phase not in CHECKPOINT_PHASES:
                raise ValueError("Kanban execution update requires explicit --phase implementation|qa|review-pr|integrate, even when unchanged")
            if expected_token is None and (not expected_kanban_sha256 or digest(metadata_text) != expected_kanban_sha256):
                raise ValueError("Missing/stale --expected-kanban-sha256; reread fresh workflow/PR/gate facts before rebuilding the checkpoint")
            if not run_id or run_id != scheduler.get("runId"):
                raise ValueError("Missing/stale --run-id; reread canonical scheduler identity")
            if not scheduler.get("taskPath") or Path(scheduler["taskPath"]).resolve() != task:
                raise ValueError("Scheduler taskPath differs from checkpoint task identity")
            if metadata.get("schemaVersion") != 3:
                raise ValueError("Historical task profiles are read-only; explicit schemaVersion 3 required, no automatic migration")
            if status != "🟡 In progress" and not (condition != "working" and status == "🔴 Blocked"):
                raise ValueError("Running checkpoint requires In progress; blocked/terminal status uses lifecycle routing")
            if not next_action or not next_action.strip() or not evidence or not evidence.strip():
                raise ValueError("Checkpoint requires non-empty --next-action and --evidence")
            at = datetime.now(timezone.utc).isoformat(timespec="seconds")
            if condition != "working" and not (reason and reason.strip()):
                raise ValueError("Blocked/operator-waiting checkpoint requires a nonempty --reason")
            previous = metadata["currentLane"]
            declaration_evidence = evidence if condition == "working" else f"{evidence}\nWork condition reason: {reason}"
            declare_phase(metadata, phase, condition, status, at, next_action, declaration_evidence)
            declaration = metadata["currentLane"]
            # No scheduler settlement, timing, consent, gate or first-start writes.
            validate_metadata(metadata, status)
            rendered = json.dumps(metadata, indent=2, ensure_ascii=False) + "\n"
        else:
            if run_id and intent_metadata is None:
                raise ValueError("No managed execution exists for this --run-id")
            if intent_metadata is not None:
                scheduler = metadata.get("scheduler") or {}
                if scheduler.get("taskPath") and Path(scheduler["taskPath"]).resolve() != task:
                    raise ValueError("Scheduler taskPath differs from intent task identity")
                assert_identity(original, task)
                validate_metadata(intent_metadata, status)
                rendered = (json.dumps(intent_metadata, indent=2, ensure_ascii=False) + "\n"
                            if intent_metadata != metadata else metadata_text)
            else:
                rendered = metadata_text
        if original == candidate and rendered == metadata_text and phase is None:
            return "No state changes"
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
        return "Checkpoint complete" + (f": {phase} (explicit reaffirmation)" if phase and managed and previous == declaration else f": {phase or 'bookkeeping'}")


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
