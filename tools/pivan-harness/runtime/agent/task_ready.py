import json
from pathlib import Path
from subprocess import SubprocessError
import time

from atomic_write import write_atomic
from task_channel_io import canonical_channel, channel_value, ready_producer_lock
from task_channel_records import read_object
from task_ready_io import consumed_text, kanban_present, lock_present, sync_creator_progress
from task_ready_policy import (
    Refusal, publication_event, require_capability, target_digest, validate_checklist,
    validate_context, validate_kanban, validate_target_parts, validate_target_path,
)
from task_start import snapshot


def read_record(path, reason):
    try:
        return read_object(path)
    except (OSError, ValueError, TypeError) as error:
        raise Refusal(reason) from error


def verify(task, workspace):
    workspace = workspace.resolve(strict=True)
    absolute = task.absolute()
    task = task.resolve(strict=True)
    validate_target_path(absolute == task and task.is_relative_to(workspace))
    validate_target_parts(task.relative_to(workspace).parts)
    if not task.is_dir():
        raise ValueError("task target must be a directory")
    identity = task.stat()
    validate_checklist(consumed_text(task / "checklist.md"))
    if lock_present(task):
        raise ValueError("task is already locked")
    kanban = task / "kanban.json"
    if kanban_present(kanban):
        validate_kanban(json.loads(consumed_text(kanban)))
    current = task.stat()
    if task.resolve(strict=True) != task or (current.st_dev, current.st_ino) != (identity.st_dev, identity.st_ino):
        raise ValueError("task directory replaced during verification")
    return target_digest(task, identity.st_dev, identity.st_ino)


def verified_target(task, workspace):
    try:
        return verify(task, workspace), snapshot(task, workspace)
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise Refusal("target-rejected") from error


def handoff(task):
    origin = channel_value("PIVAN_TASK_CREATED_CHANNEL")
    if not origin:
        raise Refusal("origin-channel-missing")
    channel = Path(origin)
    try:
        if not canonical_channel(channel) or not channel.is_dir():
            raise ValueError("noncanonical channel")
    except (OSError, ValueError) as error:
        raise Refusal("origin-channel-unavailable") from error
    context = read_record(channel / "context.json", "origin-channel-unavailable")
    validate_context(context)
    workspace = Path(context["workspaceRoot"])
    if not workspace.is_absolute():
        raise Refusal("origin-channel-unavailable")
    capability = read_record(channel / "ready-capability.json", "capability-unavailable")
    require_capability(capability)
    try:
        relative = task.resolve(strict=True).relative_to(workspace).as_posix()
    except (OSError, ValueError) as error:
        raise Refusal("target-rejected") from error
    receipts = [read_record(p, "publication-invalid") for p in channel.glob("receipt-*.json")]
    event = publication_event(receipts, relative, context["origin"])
    request = channel / f"ready-{event}.json"
    result = channel / f"outcome-{event}.json"
    if not request.exists():
        verified_target(task, workspace)
    with ready_producer_lock(channel):
        if not request.exists():
            initial_digest, initial_chain = verified_target(task, workspace)
            try:
                sync_creator_progress(task, workspace, initial_digest)
            except (OSError, SubprocessError) as error:
                raise Refusal("sync-failed") from error
            digest, chain = verified_target(task, workspace)
            if (digest, chain) != (initial_digest, initial_chain):
                raise Refusal("target-rejected")
            payload = {"schemaVersion": 1, "publicationId": event, "taskPath": relative, "digest": digest,
                       "chainSnapshot": chain}
            try:
                write_atomic(request, json.dumps(payload), exclusive=True)
            except FileExistsError:
                pass
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if result.exists():
            outcome = read_record(result, "handoff-unavailable")
            if outcome.get("status") != "claimed":
                return outcome
        time.sleep(0.1)
    return {"status": "unknown", "taskPath": relative, "message": "Request retained; launch outcome unknown. Do not retry or write this ticket. Inspect Kanban/session evidence before manual recovery."}
