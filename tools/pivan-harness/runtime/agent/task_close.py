"""Task-bound resumable deterministic close; native notification is not admission."""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

from task_delivery import assess, identity
from task_state_io import atomic_text, task_writer, read_task_metadata
from lifecycle_records import record_path

OPERATION = "close-operation.json"
RECEIPT = "closure.json"
LIMIT = 4 * 1024 * 1024
DELIVERY_LIMIT = 256 * 1024


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def encoded(value):
    return json.dumps(value, indent=2, ensure_ascii=False) + "\n"


def read_record(task, name, limit=LIMIT):
    from task_completion import load
    value = load("task-successor").read_record(record_path(task, name), limit=limit, category="task close record")
    if value.get("version") != 1 or value.get("taskIdentity") != identity(task):
        raise ValueError("Task close record identity/version mismatch")
    return value


def completed(task):
    if not record_path(task, RECEIPT).exists():
        return None
    receipt = read_record(task, RECEIPT, DELIVERY_LIMIT)
    if receipt.get("closure") != "closed":
        return None
    operation = read_record(task, OPERATION)
    if operation.get("state") != "completed" or operation.get("id") != receipt.get("operationId"):
        raise ValueError("Closed receipt operation mismatch; cannot replay unverified closure")
    if digest((task / "checklist.md").read_text()) != operation["checklistDigest"]:
        raise ValueError("Closed task checklist changed; cannot replay close over newer edits")
    metadata, _ = read_task_metadata(task)
    if metadata.get("currentLane") != "Done" or metadata.get("substate") != "Complete":
        raise ValueError("Closed lifecycle state changed; automatic reopening is forbidden")
    return receipt


def prepare(ctx, effects, metadata, metadata_text, checklist, assessment, owner):
    task = ctx.task_dir
    at = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    import re
    candidate = re.sub(r"^## Status:.*$", "## Status: ✅ Done", checklist, count=1, flags=re.MULTILINE)
    if candidate == checklist and "## Status: ✅ Done" not in checklist.splitlines():
        raise ValueError("Canonical task status missing")
    target = json.loads(encoded(metadata))
    target["currentLane"] = "Done"
    target["substate"] = "Complete"
    target["lastUpdated"] = at
    target["phaseDeclaredAt"] = at
    target["handoffNextAction"] = "Task closed; native notification is a separate outcome."
    target["transitions"].append({"at": at, "fromLane": metadata["currentLane"], "toLane": "Done", "reason": "finalize helper — task closed"})
    # Physical worker facts remain owned by native settlement, never by closure.
    target_text = encoded(target)
    if len(target_text.encode()) > 1024 * 1024:
        raise ValueError("Closed task metadata would exceed 1 MiB; no effects applied")
    if len(encoded(assessment).encode()) + 4096 > DELIVERY_LIMIT:
        raise ValueError("Accepted delivery summary would exceed 256 KiB; no effects applied")
    facts = record_path(task, "delivery-facts.json").read_text()
    accepted = {"assessment": assessment, "factsDigest": digest(facts), "checklistDigest": digest(checklist), "metadataDigest": digest(encoded(metadata))}
    operation_id = digest(identity(task) + encoded(accepted))
    operation = {"version": 1, "taskIdentity": identity(task), "id": operation_id, "owner": owner,
                 "state": "prepared", "createdAt": at, "accepted": accepted,
                 "originalChecklistDigest": digest(checklist), "originalMetadataDigest": digest(metadata_text),
                 "checklistDigest": digest(candidate), "metadataDigest": digest(target_text),
                 "checklistTarget": candidate, "metadataTarget": target_text,
                 "lockDigest": digest(ctx.lock_path.read_text()) if ctx.lock_path.exists() else None,
                 "effects": [], "dependents": dependent_paths(ctx, effects)}
    if len(encoded(operation).encode()) > LIMIT:
        raise ValueError("Task close operation exceeds budget; retain evidence for review")
    return operation


def dependent_paths(ctx, effects):
    ref = effects.task_ref(ctx.epic_slug, ctx.task_id)
    from checklist_progress import canonical_blocker_lines
    return [str(path) for path in effects.dependent_checklists(ctx)
            if any(line.startswith("Blocked by: " + ref + " ") for _, line in canonical_blocker_lines(path.read_text()))]


def resume_file(path, original_digest, target_digest, target):
    current = path.read_text()
    if digest(current) == target_digest:
        return
    if digest(current) != original_digest:
        raise ValueError("Close interrupted by newer task edits: " + path.name)
    atomic_text(path, target)


def finish_committed_tail(ctx, effects, result, owner, *, dry_run=False):
    """Only an owned retained unlock may follow committed truth; never reassess."""
    task = ctx.task_dir
    # Establish task-bound committed truth before translating only tail errors.
    # Done prose, a raw receipt or conflicting canonical state is insufficient.
    if not completed(task):
        raise ValueError("Committed close proof unavailable")
    result.closure = "dry-run" if dry_run else "closed"
    try:
        if ctx.lock_path.exists():
            operation = read_record(task, OPERATION)
            if operation["owner"] != owner or not effects.verify_lock_owner(ctx, result, owner):
                raise ValueError("Committed close lock belongs to another task writer")
            if operation.get("lockDigest") != digest(ctx.lock_path.read_text()):
                raise ValueError("Committed close lock changed; cannot remove a newer lock")
            _, text = read_task_metadata(task, current_writer=True)
            if digest(text) != operation["metadataDigest"]:
                raise ValueError("Committed close metadata changed; cannot finish over newer edits")
            if not dry_run:
                effects.remove_lock(ctx, result)
    except (OSError, ValueError) as error:
        result.outcome = "closed-cleanup-pending"
        result.cleanup = "refused" if isinstance(error, ValueError) else "pending"
        result.blockers.append(f"Committed close cleanup {result.cleanup}: {error}")
        result.next_action = "Task durably closed; lock cleanup unfinished. Retain evidence; retry only the unchanged owned tail after resolving cleanup. Do not reopen, replay notification or relaunch."
        return result
    result.outcome = "finalized"
    result.cleanup = "not-attempted" if dry_run else "complete"
    result.next_action = "Committed close inspected; no effects applied." if dry_run else "Durably closed; retained unlock finished, no close or notification replay."
    return result


def close(ctx, effects, result, *, owner, pr_items, dry_run=False):
    """Hold the existing inode writer through canonical effects and lock release.

    The journal precedes each replacement. A retry accepts only original/target
    files and repeats idempotent sync, never source work or successor launch.
    """
    task = ctx.task_dir
    with task_writer(task):
        receipt = completed(task)
        if receipt:
            return finish_committed_tail(ctx, effects, result, owner, dry_run=dry_run)
        if not effects.verify_lock_owner(ctx, result, owner):
            result.outcome, result.closure = "blocked", "refused"
            return result
        metadata, metadata_text = read_task_metadata(task, current_writer=True)
        operation = read_record(task, OPERATION) if record_path(task, OPERATION).exists() else None
        resuming = operation is not None
        if operation is None:
            answer = assess(metadata, task, "close", pr_items=pr_items)
            if answer["state"] != "eligible":
                result.outcome = "blocked"
                result.blockers.extend(r["code"] + ": " + r["message"] for r in answer["reasons"])
                result.next_action = "Resolve structured close findings; no close effects applied."
                return result
            operation = prepare(ctx, effects, metadata, metadata_text, ctx.checklist_path.read_text(), answer, owner)
            if dry_run:
                result.outcome, result.closure = "finalized", "dry-run"
                result.next_action = "Dry run; no durable effects or notification."
                return result
            atomic_text(record_path(task, OPERATION, create=True), encoded(operation))
        elif dry_run:
            result.outcome, result.closure = "blocked", "incomplete"
            result.next_action = "Retained close is incomplete; inspect then retry ordinary authorized finalization."
            return result
        if operation["owner"] != owner:
            raise ValueError("Interrupted close belongs to another task writer")
        if resuming:
            answer = assess(metadata, task, "close", pr_items=pr_items)
            if answer["state"] != "eligible":
                result.outcome, result.closure = "blocked", "incomplete"
                result.blockers.extend(r["code"] + ": " + r["message"] for r in answer["reasons"])
                result.next_action = "Interrupted close retains current delivery gates; no further effects applied."
                return result
        if digest(record_path(task, "delivery-facts.json").read_text()) != operation["accepted"]["factsDigest"]:
            raise ValueError("Accepted delivery facts changed during close")
        # Refuse conflicting edits before making any further deterministic effect.
        for path, before, after in ((ctx.checklist_path, "originalChecklistDigest", "checklistDigest"),
                                    (ctx.kanban_path, "originalMetadataDigest", "metadataDigest")):
            if digest(path.read_text()) not in (operation[before], operation[after]):
                raise ValueError("Close interrupted by newer task edits: " + path.name)
        for stage, effect in (
            ("checklist", lambda: resume_file(ctx.checklist_path, operation["originalChecklistDigest"], operation["checklistDigest"], operation["checklistTarget"])),
            ("metadata", lambda: resume_file(ctx.kanban_path, operation["originalMetadataDigest"], operation["metadataDigest"], operation["metadataTarget"])),
            ("verify", lambda: effects.verify_checklist(ctx, result)),
            ("dependents", lambda: sync_dependents(ctx, effects, result, operation["dependents"])),
            ("index", lambda: effects.run_index_row_sync(ctx, result)),
        ):
            if stage not in operation["effects"]:
                outcome = effect()
                if outcome is False:
                    result.outcome, result.closure = "failed", "incomplete"
                    result.next_action = "Fix deterministic close tail; lock retained. Retry same authorized finalizer."
                    return result
                operation["effects"].append(stage)
                atomic_text(record_path(task, OPERATION), encoded(operation))
        receipt = {"version": 1, "taskIdentity": operation["taskIdentity"], "operationId": operation["id"],
                   "closure": "incomplete", "closedAt": operation["createdAt"],
                   "evidenceDigest": digest(encoded(operation["accepted"])), "delivery": operation["accepted"]["assessment"]}
        atomic_text(record_path(task, RECEIPT), encoded(receipt))
        operation["state"] = "completed"
        atomic_text(record_path(task, OPERATION), encoded(operation))
        receipt["closure"] = "closed"
        # Both records and canonical effects are durable before releasing the
        # operational lock. If unlink fails, committed replay finishes only it.
        atomic_text(record_path(task, RECEIPT), encoded(receipt))
        result = finish_committed_tail(ctx, effects, result, owner)
        if result.cleanup == "complete":
            result.next_action = "Durable close complete; native notification/acceptance remains independent."
        return result


def sync_dependents(ctx, effects, result, paths):
    completed_ref = effects.task_ref(ctx.epic_slug, ctx.task_id)
    for value in paths:
        path = Path(value)
        path.relative_to(ctx.workspace / "epics")
        effects.remove_completed_blockers(path, completed_ref)
        if not effects.verify_checklist_path(ctx, result, path):
            return False
        if not effects.sync_task_progress(ctx, result, path.parent.parent.name, path.parent.name[:5]):
            return False
    return True
