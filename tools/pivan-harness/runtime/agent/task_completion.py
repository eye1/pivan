"""Canonical close-tail proof and acknowledgment-only publication.

These receipts retain the existing session-channel trust boundary. They are not
portable grants: native live authority and settlement still decide acceptance.
"""
import importlib.util
import os
from pathlib import Path
import stat

RECEIPT_LIMIT = 32 * 1024
CHANNELS = (
    ("PIVAN_TASK_START_CHANNEL", "task-start", "start-close-tail.json"),
    ("PIVAN_TASK_SUCCESSOR_CHANNEL", "task-successor", "successor-close-tail.json"),
)


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), Path(__file__).with_name(f"rh-{name}.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def identity(task):
    metadata = task.lstat()
    if not stat.S_ISDIR(metadata.st_mode) or task.resolve(strict=True) != task:
        raise ValueError("noncanonical completion task directory")
    return f"{metadata.st_dev}:{metadata.st_ino}"


def capture(task):
    """Capture original contexts before close effects, never from completed prose."""
    channels = []
    for variable, helper, receipt in CHANNELS:
        if not os.environ.get(variable):
            continue
        module = load(helper)
        channel, binding = module.context() if helper == "task-start" else module.channel_context()
        if (channel / "completion-invalidated.json").exists():
            raise ValueError("original native completion authority invalidated")
        if helper == "task-start":
            if binding.get("taskPath") is None:
                continue  # Ordinary manual/resumed sessions have no completion grant.
            if binding["taskPath"] != str(task):
                raise ValueError("completion authority belongs to another task")
        elif not (channel / "request.json").exists():
            continue
        elif binding["predecessor"] != str(task):
            raise ValueError("completion authority belongs to another predecessor")
        channels.append((module, channel, binding, receipt))
    return channels


def lifecycle_completed(task, metadata):
    if metadata.get("schemaVersion") == 3:
        from task_close import completed
        return completed(task) is not None
    return False  # Historical scheduler outcomes are readable, not close/launch proof.


def proof(task, binding):
    return {"schemaVersion": 1, "taskIdentity": identity(task), "binding": binding}


def record_tail(task, channels):
    """Only called after verification, dependent/index sync and lock release."""
    records = load("task-successor")
    for _, channel, binding, receipt in channels:
        records.publish(channel / receipt, proof(task, binding), limit=RECEIPT_LIMIT, category="close-tail receipt")


def acknowledge(task, channels):
    """No task writes, delivery, unblock, sync, lock or launch effects."""
    if not channels:
        raise ValueError("no original bound completion channel; acknowledgment recovery unavailable")
    records = load("task-successor")
    current = capture(task)
    if [(c, b, r) for _, c, b, r in current] != [(c, b, r) for _, c, b, r in channels]:
        raise ValueError("original completion channel changed")
    # Validate every retained proof before publishing any completion.
    for _, channel, binding, receipt in channels:
        if records.read_record(channel / receipt, limit=RECEIPT_LIMIT, category="close-tail receipt") != proof(task, binding):
            raise ValueError("close-tail proof conflicts with original task/channel identity")
    for module, _, _, _ in channels:
        module.complete(task)
    return "published"  # NOT native acceptance; settlement remains authoritative.


def retry(task):
    return acknowledge(task, capture(task))
