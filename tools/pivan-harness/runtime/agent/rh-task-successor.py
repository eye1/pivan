#!/usr/bin/env python3
"""Register a native-authorized successor; never launch or grant consent."""
import argparse
import json
import os
from pathlib import Path
import stat
import sys
import tempfile

FIELDS = {"schemaVersion", "workspaceRoot", "predecessor", "successor", "revision", "requestId", "predecessorIdentity", "successorIdentity", "runId", "rpcSessionId", "sessionPath"}


# Parity with native task_successor record budgets; bytes, not characters.
BINDING_LIMIT = 16 * 1024
REQUEST_LIMIT = 256 * 1024
METADATA_LIMIT = 1024 * 1024


def read_bytes(path, *, limit=BINDING_LIMIT, category="binding"):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        metadata = os.fstat(stream.fileno())
        if not stat.S_ISREG(metadata.st_mode):
            raise ValueError(f"invalid {category} record type")
        if metadata.st_size > limit:
            raise ValueError(f"{category} record exceeds {limit} bytes")
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ValueError(f"{category} record exceeds {limit} bytes")
    return raw


def read_record(path, *, limit=BINDING_LIMIT, category="binding"):
    raw = read_bytes(path, limit=limit, category=category)
    try:
        return json.loads(raw)
    except (ValueError, UnicodeError) as error:
        raise ValueError(f"invalid {category} record JSON") from error


def read_metadata(path):
    return read_record(path, limit=METADATA_LIMIT, category="task metadata")


def channel_context():
    value = os.environ.get("PIVAN_TASK_SUCCESSOR_CHANNEL")
    if not value:
        raise ValueError("successor capability unavailable; coordinate app/runtime upgrade or use manual Start")
    channel = Path(value)
    if not channel.is_absolute() or channel.resolve(strict=True) != channel:
        raise ValueError("noncanonical successor channel")
    context = read_record(channel / "context.json")
    if set(context) != FIELDS or context["schemaVersion"] != 1:
        raise ValueError("incompatible successor protocol; upgrade app/runtime together")
    if any(not isinstance(context[key], str) or not context[key] for key in FIELDS - {"schemaVersion"}):
        raise ValueError("invalid successor context")
    return channel, context


def publish(path, context, *, limit=BINDING_LIMIT, category="binding"):
    """Immutable atomic publication; replay cannot overwrite a different run."""
    payload = json.dumps(context, ensure_ascii=False).encode("utf-8")
    if len(payload) > limit:
        raise ValueError(f"{category} record exceeds {limit} bytes")
    fd, temporary = tempfile.mkstemp(prefix=".successor-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        try:
            os.link(temporary, path)
        except FileExistsError:
            if read_record(path, limit=limit, category=category) != context:
                raise ValueError("successor record conflicts; inspect retained outcome before recovery")
        directory = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        os.unlink(temporary)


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
        if not stat.S_ISDIR(metadata.st_mode) or path.resolve(strict=True) != path or f"{metadata.st_dev}:{metadata.st_ino}" != context[identity_key]:
            raise ValueError("task directory replaced since authorization")
    metadata = read_metadata(task / "kanban.json")
    scheduler = metadata.get("scheduler", {})
    if scheduler.get("runId") != context["runId"] or scheduler.get("piSessionPath") != context["sessionPath"]:
        raise ValueError("predecessor run/session changed")
    if scheduler.get("pauseRequested") or scheduler.get("stopRequested"):
        raise ValueError("predecessor continuation was paused or stopped")
    if completed:
        from task_completion import lifecycle_completed
        if not lifecycle_completed(task, metadata) or metadata.get("currentLane") != "Done" or metadata.get("substate") != "Complete" or (task / ".lock").exists():
            raise ValueError("predecessor finalization/ownership release is incomplete")
    elif scheduler.get("runState") not in {"running", "succeeded"}:
        raise ValueError("predecessor is not an active successful run")


def register(successor):
    channel, context = channel_context()
    if str(successor.absolute()) != context["successor"] or successor.resolve(strict=True) != successor.absolute():
        raise ValueError("successor is not the operator-authorized edge")
    verify_run(context, context["predecessor"])
    publish(channel / "request.json", context)
    return {"status": "registered", "message": "Registered, not started. Finish the canonical finalizer and end this worker turn. Native reconciliation retains all gates."}


def complete(task):
    """Called only by the canonical finalizer after its entire successful tail."""
    if not os.environ.get("PIVAN_TASK_SUCCESSOR_CHANNEL"):
        return
    channel, context = channel_context()
    if not (channel / "request.json").exists():
        return
    if read_record(channel / "request.json") != context:
        raise ValueError("successor registration binding changed")
    verify_run(context, task, completed=True)
    publish(channel / "completion.json", context)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("successor", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(register(args.successor)))
        return 0
    except (OSError, ValueError, KeyError, TypeError):
        # Never echo private channel paths, capability records or arbitrary file contents.
        print(json.dumps({"status": "rejected", "message": "No compatible current-run successor grant. Inspect native edge consent and Kanban; coordinate upgrade/manual recovery, never use task-ready or a direct spawn."}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
