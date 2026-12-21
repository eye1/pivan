from pathlib import Path
import time

from task_channel_io import canonical_channel, channel_value
from task_channel_records import START_REQUEST_LIMIT, TASK_METADATA_LIMIT, publish, read_record
from task_start_policy import (
    check_selection_capability, check_snapshot_visit, finalizer_released_run, start_request,
    successor_reference, validate_operator_message, validate_task_reference,
)
from task_successor import complete as complete_successor


def context():
    value = channel_value("PIVAN_TASK_START_CHANNEL")
    if not value:
        raise ValueError("Task-start capability unavailable; coordinate app/runtime upgrade, never use an alternate launch API")
    channel = Path(value)
    if not canonical_channel(channel):
        raise ValueError("Invalid task-start channel")
    record = read_record(channel / "start-context.json")
    if record.get("schemaVersion") != 1:
        raise ValueError("Incompatible task-start capability")
    return channel, record


def canonical(task, workspace):
    if task.absolute() != task.resolve(strict=True) or not task.is_dir():
        raise ValueError("Use an existing canonical task directory")
    relative = task.relative_to(workspace).as_posix()
    validate_task_reference(relative)
    return task.absolute()


def snapshot(task, workspace):
    nodes = []
    while True:
        task = canonical(task, workspace)
        check_snapshot_visit(nodes, str(task))
        metadata = read_record(task / "kanban.json", limit=TASK_METADATA_LIMIT) if (task / "kanban.json").exists() else {}
        reference = successor_reference(metadata)
        successor = canonical(workspace / reference, workspace) if reference else None
        identity = task.stat()
        nodes.append({"taskPath": str(task), "identity": f"{identity.st_dev}:{identity.st_ino}", "successor": str(successor) if successor else None})
        if successor is None:
            return nodes
        task = successor


def request(task, operator_message, action, wait=15, selection=None, no_subscribe=False):
    channel, binding = context()
    check_selection_capability(binding, selection)
    workspace = Path(binding["workspaceRoot"])
    task = canonical(task, workspace)
    message = read_record(channel / "operator-message.json")["id"] if operator_message == "latest" else operator_message
    validate_operator_message(message)
    identity = task.stat()
    payload = start_request(str(task), f"{identity.st_dev}:{identity.st_ino}", message, action,
                            snapshot(task, workspace) if action == "approve-chain" else [], selection,
                            no_subscribe and (channel / "session-watch-v1" / "capability.json").is_file())
    publish(channel / f"request-{payload['id']}.json", payload, limit=START_REQUEST_LIMIT)
    outcome = channel / f"outcome-{payload['id']}.json"
    deadline = time.monotonic() + wait
    while True:
        if outcome.exists():
            result = read_record(outcome)
            if result.get("status") not in {"claimed", "launching"}:
                return result
        if time.monotonic() >= deadline:
            return {"status": "unknown", "taskPath": str(task), "requestId": payload["id"],
                    "message": "Request retained; not proof of startup. Inspect native/target session evidence, never blindly retry."}
        time.sleep(0.1)


def complete(task):
    if not channel_value("PIVAN_TASK_START_CHANNEL"):
        return
    channel, binding = context()
    if binding.get("taskPath") is None:
        return
    if binding["taskPath"] != str(task.resolve(strict=True)):
        raise ValueError("Finalizer is not the channel-bound task")
    metadata = read_record(task / "kanban.json", limit=TASK_METADATA_LIMIT)
    if not finalizer_released_run(metadata, binding) or (task / ".lock").exists():
        raise ValueError("Incomplete finalizer release/run evidence")
    publish(channel / "start-completion.json", binding)


COMPLETION_ACKNOWLEDGMENTS = (
    ("PIVAN_TASK_SUCCESSOR_CHANNEL", "task-successor", complete_successor),
    ("PIVAN_TASK_START_CHANNEL", "task-start", complete),
)
