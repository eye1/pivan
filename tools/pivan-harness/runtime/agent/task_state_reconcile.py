"""Exact retained-pair reconciliation, shared by explicit and intent mutation."""
import json
import os
from pathlib import Path

from kanban_checkpoint_policy import load_runtime, status_of, validate_metadata
from task_scratch import task_scratch_path, task_workspace
from task_state_io import atomic_text, task_writer, read_task_metadata
from task_resource_fence import admission, invalidate


def reconcile_locked(task, *, automatic=False, intent=None):
    from checklist_checkpoint import assert_identity, digest
    scratch = task_scratch_path(task)
    journal = scratch / "checkpoint-incomplete.json"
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
    if automatic:
        metadata, _ = read_task_metadata(task, current_writer=True)
        from task_state_intent import apply_intent
        # Eligibility checks both sides, not just the live half of the pair.
        old, new = json.loads(original[1]), json.loads(candidate[1])
        if record.get("runId") != (metadata.get("scheduler") or {}).get("runId"):
            raise ValueError("Interrupted pair owner changed; reviewed reconciliation required")
        declaration = {"currentLane", "substate", "phaseDeclaredAt", "lastUpdated", "handoffNextAction", "handoffEvidence", "transitions"}
        if {k: v for k, v in old.items() if k not in declaration} != {k: v for k, v in new.items() if k not in declaration}:
            raise ValueError("Interrupted pair changes authority/evidence; automatic reconciliation refused")
        scheduler = metadata.get("scheduler") or {}
        if (scheduler.get("stopRequested") or scheduler.get("pauseRequested")) and (
                original[0] != candidate[0] or new.get("substate") == "Working"):
            raise ValueError("Stop/pause prevents productive interrupted-save recovery")
        for text, data in ((original[0], old), (candidate[0], new)):
            validate_metadata(data, status_of(text))
            # Do not apply targets/preconditions until recovery has been reported.
            apply_intent(text, data, {"phase": intent.get("phase"), "condition": intent.get("condition"),
                                      "evidence": intent.get("evidence"), "complete": intent.get("complete") if
                                      (data.get("scheduler") or {}).get("stopRequested") or
                                      (data.get("scheduler") or {}).get("pauseRequested") else []})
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


def reconcile(task):
    task = Path(os.path.abspath(task))
    with admission(task_workspace(task)), task_writer(task, allow_incomplete=True):
        return reconcile_locked(task)
