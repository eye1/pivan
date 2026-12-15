import json
from pathlib import Path
from subprocess import SubprocessError
import time

from atomic_write import write_atomic
from checklist_dependencies import blocker_refs
from git_mutation_lock import UnsafeLock, WriterBusy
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


def verify(task, workspace, *, idle=False):
    workspace = workspace.resolve(strict=True)
    absolute = task.absolute()
    task = task.resolve(strict=True)
    validate_target_path(absolute == task and task.is_relative_to(workspace))
    validate_target_parts(task.relative_to(workspace).parts)
    if not task.is_dir():
        raise ValueError("task target must be a directory")
    identity = task.stat()
    checklist = consumed_text(task / "checklist.md")
    validate_checklist(checklist, require_finalized=idle)
    if idle and blocker_refs(checklist.splitlines()):
        raise ValueError("a dependent ticket is not an independent idle start")
    if lock_present(task):
        raise ValueError("task is already locked")
    kanban = task / "kanban.json"
    if kanban_present(kanban):
        validate_kanban(json.loads(consumed_text(kanban)))
    current = task.stat()
    if task.resolve(strict=True) != task or (current.st_dev, current.st_ino) != (identity.st_dev, identity.st_ino):
        raise ValueError("task directory replaced during verification")
    return target_digest(task, identity.st_dev, identity.st_ino)


def verified_target(task, workspace, *, idle=False):
    try:
        return verify(task, workspace, idle=idle), snapshot(task, workspace)
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise Refusal("target-rejected") from error


def ready_origin(channel):
    try:
        if not canonical_channel(channel) or not channel.is_dir():
            raise ValueError("noncanonical channel")
        identity = channel.lstat()
    except (OSError, ValueError) as error:
        raise Refusal("origin-channel-unavailable") from error
    context = read_record(channel / "context.json", "origin-channel-unavailable")
    validate_context(context)
    workspace = Path(context["workspaceRoot"])
    if not workspace.is_absolute():
        raise Refusal("origin-channel-unavailable")
    capability = read_record(channel / "ready-capability.json", "capability-unavailable")
    require_capability(capability)
    return workspace, context["origin"], (identity.st_dev, identity.st_ino)


def produce(channel, task, *, expected_origin=None):
    workspace, origin, identity = ready_origin(channel)
    idle = expected_origin is not None
    if idle:
        expected_workspace, origin_id, expected_event = expected_origin
        if (workspace, origin) != (expected_workspace, origin_id):
            raise Refusal("origin-channel-unavailable")
    try:
        relative = task.resolve(strict=True).relative_to(workspace).as_posix()
    except (OSError, ValueError) as error:
        raise Refusal("target-rejected") from error
    def current_event():
        receipts = [read_record(p, "publication-invalid") for p in channel.glob("receipt-*.json")]
        return publication_event(receipts, relative, origin)

    event = current_event()
    if idle and event != expected_event:
        raise Refusal("publication-invalid")
    request = channel / f"ready-{event}.json"
    result = channel / f"outcome-{event}.json"
    if request.exists() or (idle and result.exists()):
        return relative, result
    verified_target(task, workspace, idle=idle)
    try:
        with ready_producer_lock(channel, idle=idle) as verify:
            def check_origin():
                verify()
                if ready_origin(channel) != (workspace, origin, identity):
                    raise Refusal("origin-channel-unavailable")
                if current_event() != event:
                    raise Refusal("publication-invalid")

            check_origin()
            if request.exists() or (idle and result.exists()):
                return relative, result
            initial_digest, initial_chain = verified_target(task, workspace, idle=idle)
            try:
                sync_creator_progress(task, workspace, initial_digest)
            except (OSError, SubprocessError) as error:
                raise Refusal("sync-failed") from error
            digest, chain = verified_target(task, workspace, idle=idle)
            if (digest, chain) != (initial_digest, initial_chain):
                raise Refusal("target-rejected")
            payload = {"schemaVersion": 1, "publicationId": event, "taskPath": relative, "digest": digest,
                       "chainSnapshot": chain}
            try:
                write_atomic(request, json.dumps(payload), exclusive=True, before_publish=check_origin)
            except FileExistsError:
                if not request.is_file():
                    raise Refusal("handoff-unavailable") from None
    except WriterBusy as error:
        if not request.exists() and not (idle and result.exists()):
            raise Refusal("handoff-busy") from error
    except (UnsafeLock, OSError) as error:
        raise Refusal("handoff-unavailable") from error
    return relative, result


def produce_on_idle(channel, task, workspace, origin, event):
    try:
        produce(channel, task, expected_origin=(workspace, origin, event))
    except Refusal as error:
        status = {"target-rejected": "skipped", "sync-failed": "sync-failed"}
        return {"status": status.get(error.reason, "unavailable")}
    return {"status": "retained"}


def handoff(task):
    origin = channel_value("PIVAN_TASK_CREATED_CHANNEL")
    if not origin:
        raise Refusal("origin-channel-missing")
    relative, result = produce(Path(origin), task)
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if result.exists():
            outcome = read_record(result, "handoff-unavailable")
            if outcome.get("status") != "claimed":
                return outcome
        time.sleep(0.1)
    return {"status": "unknown", "taskPath": relative, "message": "Request retained; launch outcome unknown. Do not retry or write this ticket. Inspect Kanban/session evidence before manual recovery."}
