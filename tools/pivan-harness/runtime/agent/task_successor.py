from pathlib import Path
import stat

from task_channel_io import canonical_channel, channel_value
from task_channel_records import TASK_METADATA_LIMIT, publish, read_record
from task_successor_policy import same_directory, validate_context, validate_run


def channel_context():
    value = channel_value("PIVAN_TASK_SUCCESSOR_CHANNEL")
    if not value:
        raise ValueError("successor capability unavailable; coordinate app/runtime upgrade or use manual Start")
    channel = Path(value)
    if not canonical_channel(channel):
        raise ValueError("noncanonical successor channel")
    context = read_record(channel / "context.json")
    validate_context(context)
    return channel, context


def verify_run(context, task, *, completed=False):
    task = Path(task)
    workspace = Path(context["workspaceRoot"])
    if task.absolute() != task.resolve(strict=True) or str(task) != context["predecessor"]:
        raise ValueError("successor capability belongs to a different predecessor")
    if not task.is_relative_to(workspace):
        raise ValueError("foreign predecessor workspace")
    for key, identity_key in (("predecessor", "predecessorIdentity"), ("successor", "successorIdentity")):
        path = Path(context[key])
        metadata = path.lstat()
        if not stat.S_ISDIR(metadata.st_mode) or path.resolve(strict=True) != path or not same_directory(context[identity_key], f"{metadata.st_dev}:{metadata.st_ino}"):
            raise ValueError("task directory replaced since authorization")
    metadata = read_record(task / "kanban.json", limit=TASK_METADATA_LIMIT)
    validate_run(metadata, context, completed=completed)
    if completed and (task / ".lock").exists():
        raise ValueError("predecessor finalization/ownership release is incomplete")


def register(successor):
    channel, context = channel_context()
    if str(successor.absolute()) != context["successor"] or successor.resolve(strict=True) != successor.absolute():
        raise ValueError("successor is not the operator-authorized edge")
    verify_run(context, context["predecessor"])
    publish(channel / "request.json", context)
    return {"status": "registered", "message": "Registered, not started. Finish the canonical finalizer and end this worker turn. Native reconciliation retains all gates."}


def complete(task):
    if not channel_value("PIVAN_TASK_SUCCESSOR_CHANNEL"):
        return
    channel, context = channel_context()
    if not (channel / "request.json").exists():
        return
    if read_record(channel / "request.json") != context:
        raise ValueError("successor registration binding changed")
    verify_run(context, task, completed=True)
    publish(channel / "completion.json", context)
