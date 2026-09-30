"""Optimistic read tokens bind identity and task-owned state, not permission."""
import base64
import hashlib
import json
import os
from pathlib import Path

from kanban_checkpoint_policy import status_of, validate_metadata


def sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def owned_state(metadata):
    if metadata is None:
        return None
    if metadata.get("schemaVersion") != 3:
        return metadata  # Legacy writers retain whole-record concurrency.
    independent = {"remoteCi", "repositories", "planningSessionCostUsd", "lastUpdated"}
    owned = {key: value for key, value in metadata.items() if key not in independent | {"scheduler"}}
    owned["repositories"] = [{key: value for key, value in repository.items() if key != "pullRequests"}
                             for repository in metadata.get("repositories", [])]
    scheduler = metadata.get("scheduler")
    if scheduler is not None:
        # Cost/heartbeat/outcome observations may race a phase declaration. Actual
        # owner, cancellation and explicit Stop/Pause remain concurrency controls.
        owned["scheduler"] = {key: value for key, value in scheduler.items() if key not in
            {"sessionCostUsd", "lastHeartbeat", "lastOutcome", "runState", "deadline"}}
        owned["cancelled"] = scheduler.get("runState") == "cancelled"
    return owned


def token_for(task, checklist, metadata):
    stat = os.stat(task, follow_symlinks=False)
    payload = {"version": 1, "task": str(task), "device": stat.st_dev, "inode": stat.st_ino,
               "checklist": sha(checklist), "owned": sha(json.dumps(owned_state(metadata), sort_keys=True))}
    return base64.urlsafe_b64encode(json.dumps(payload, sort_keys=True).encode()).decode()


def validate_token(expected, task, checklist, metadata):
    if not expected or expected != token_for(task, checklist, metadata):
        raise ValueError("Snapshot conflict: task identity, checklist, phase, policy or owner changed; reread and rebuild")


def read_state(task):
    task = Path(os.path.abspath(task))
    if task.is_symlink() or (task / "checklist.md").is_symlink() or (task / "kanban.json").is_symlink():
        raise ValueError("Refusing redirected task state")
    # Keep canonical lexical task binding while verifying the actual directory.
    from task_state_io import task_writer
    with task_writer(task):
        checklist = (task / "checklist.md").read_bytes().decode("utf-8")
        from checklist_checkpoint import assert_identity
        assert_identity(checklist, task)
        with (task / "kanban.json").open("rb") as source:
            encoded = source.read(1024 * 1024 + 1)
        if len(encoded) > 1024 * 1024:
            raise ValueError("Task metadata exceeds the supported 1 MiB record budget")
        metadata = json.loads(encoded.decode("utf-8"))
        validate_metadata(metadata, status_of(checklist))
        return {"checklist": checklist, "metadata": metadata, "token": token_for(task, checklist, metadata)}
