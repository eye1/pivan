#!/usr/bin/env python3
"""Mechanical task-target verification. Publication and launch are separate transactions."""
import argparse
import hashlib
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import stat
import sys
import time

AGENT = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name, AGENT / f"rh-{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def consumed_text(path):
    """Read only a bounded regular file, without following aliases or blocking on FIFOs."""
    if not stat.S_ISREG(path.lstat().st_mode):
        raise ValueError(f"unsafe consumed file: {path.name}")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        metadata = os.fstat(stream.fileno())
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_size > 1024 * 1024:
            raise ValueError(f"unsafe consumed file: {path.name}")
        raw = stream.read(1024 * 1024 + 1)
        if len(raw) > 1024 * 1024:
            raise ValueError(f"unsafe consumed file: {path.name}")
        return raw.decode("utf-8")


def verify(task, workspace):
    workspace = workspace.resolve(strict=True)
    absolute = task.absolute()
    task = task.resolve(strict=True)
    if absolute != task or not task.is_relative_to(workspace):
        raise ValueError("task path must be canonical inside the originating workspace")
    parts = task.relative_to(workspace).parts
    if len(parts) != 3 or parts[0] != "epics" or not re.fullmatch(r"E\d{4}-.+", parts[1]) or not re.fullmatch(r"T\d{4}-.+", parts[2]):
        raise ValueError("invalid canonical task path")
    if not task.is_dir():
        raise ValueError("task target must be a directory")
    identity = task.stat()
    checklist = consumed_text(task / "checklist.md")
    # Protect an active creator and explicit lifecycle disposition, not packet quality.
    # Missing markers, navigation, spec/exemption, plan/trace and INDEX are advisory.
    if re.search(r"^\*\*Task creation state:\*\* creating\s*$", checklist, re.M):
        raise ValueError("task creation transaction is still in progress")
    if re.search(r"^## Status: (?:🔵 Proposed|❌ Cancelled|✅ Done)\s*$", checklist, re.M):
        raise ValueError("worker start requires an unfinished approved ticket")
    if os.path.lexists(task / ".lock"):
        raise ValueError("task is already locked")
    kanban = task / "kanban.json"
    if os.path.lexists(kanban):
        metadata = json.loads(consumed_text(kanban))
        if (not isinstance(metadata, dict) or type(metadata.get("schemaVersion")) is not int
                or metadata["schemaVersion"] != 1):
            raise ValueError("unsupported Kanban mutation representation; raw inspection remains available")
        # Actual eligibility/Stop/Pause/claims are reread by their native owners.
    current = task.stat()
    if task.resolve(strict=True) != task or (current.st_dev, current.st_ino) != (identity.st_dev, identity.st_ino):
        raise ValueError("task directory replaced during verification")
    # Bind the concrete target, not editorial bytes or an engineering certificate.
    # Existing publication/chain/message identities and worker claims stay independent.
    binding = f"task-target-v1\0{task}\0{identity.st_dev}:{identity.st_ino}"
    return hashlib.sha256(binding.encode()).hexdigest()


def handoff(task):
    channel_value = os.environ.get("PIVAN_TASK_CREATED_CHANNEL")
    if not channel_value:
        raise ValueError("no originating app channel; use manual Kanban Start")
    channel = Path(channel_value)
    context = json.loads((channel / "context.json").read_text())
    capability = json.loads((channel / "ready-capability.json").read_text())
    if capability != {"taskReady": 1, "enabled": True}:
        raise ValueError("autostart not authorized or incompatible app/runtime; use manual Kanban Start")
    workspace = Path(context["workspaceRoot"])
    relative = task.resolve().relative_to(workspace).as_posix()
    receipts = [json.loads(p.read_text()) for p in channel.glob("receipt-*.json")]
    matches = [r for r in receipts if r["taskPath"] == relative and r["origin"] == context["origin"]]
    if len(matches) != 1:
        raise ValueError("ticket has no unique publication from this creation session")
    event = matches[0]["eventId"]
    if not re.fullmatch(r"[0-9a-fA-F]{40}|[0-9a-fA-F]{64}", event):
        raise ValueError("invalid publication identity")
    request = channel / f"ready-{event}.json"
    result = channel / f"outcome-{event}.json"
    with (channel / "ready-producer.lock").open("a") as producer_lock:
        fcntl.flock(producer_lock, fcntl.LOCK_EX)
        if not request.exists():
            # Serialize creator completion: concurrent/replayed requests must never sync
            # task files after an earlier request could have launched implementation.
            subprocess.run([sys.executable, str(AGENT / "rh-sync-progress.py"), task.parent.name, task.name.split("-", 1)[0]], cwd=workspace, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, env={**os.environ, "PIVAN_WORKSPACE_ROOT": str(workspace)})
            digest = verify(task, workspace)
            payload = {"schemaVersion": 1, "publicationId": event, "taskPath": relative, "digest": digest,
                       "chainSnapshot": load("task-start").snapshot(task, workspace)}
            temporary = channel / f".ready-{os.getpid()}.tmp"
            with temporary.open("w") as stream:
                json.dump(payload, stream)
                stream.flush()
                os.fsync(stream.fileno())
            try:
                os.link(temporary, request)  # Immutable, atomic, no overwrite on concurrent requests.
            except FileExistsError:
                pass
            finally:
                temporary.unlink(missing_ok=True)
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if result.exists():
            outcome = json.loads(result.read_text())
            if outcome.get("status") != "claimed":
                return outcome
        time.sleep(0.1)
    return {"status": "unknown", "taskPath": relative, "message": "Request retained; launch outcome unknown. Do not retry or write this ticket. Inspect Kanban/session evidence before manual recovery."}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", type=Path)
    parser.add_argument("--verify-only", type=Path, metavar="WORKSPACE")
    args = parser.parse_args()
    try:
        if args.verify_only:
            print(verify(args.task, args.verify_only))
        else:
            print(json.dumps(handoff(args.task)))
        return 0
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        # OSError filenames can contain the private native origin capability.
        message = ("Task-ready channel or artifacts unavailable; upgrade app/runtime together or inspect the ticket for manual Kanban recovery."
                   if isinstance(error, OSError) else str(error)[:600])
        print(json.dumps({"status": "rejected", "message": message}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
