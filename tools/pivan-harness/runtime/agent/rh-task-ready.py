#!/usr/bin/env python3
"""Legacy guided-creator launch handoff by default; prefer task-start for opted-in creators.
Use --verify-only WORKSPACE for read-only target inspection, which may reject a locked task.
Neither mode grants execution authorization to an already-started worker.
"""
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


# Only these fixed diagnostics cross the public helper boundary. Private records and
# incidental exception text must never become messages, paths, or correlation IDs.
REFUSALS = {
    "origin-channel-missing": ("origin", "inspect-kanban", "Missing guided-creator handoff channel; do not use this operation to reauthorize an already-started worker. This refusal alone does not determine worker authority. Inspect the exact existing session and current controls; use manual Kanban Start only if no worker exists."),
    "origin-channel-unavailable": ("origin", "inspect-kanban", "Originating app channel is unavailable or malformed; inspect recorded session evidence before normal Kanban recovery."),
    "capability-unavailable": ("capability", "upgrade-app-runtime", "Guided autostart capability is unavailable; upgrade app/runtime together or inspect session evidence for normal Kanban recovery."),
    "capability-unsupported": ("capability", "upgrade-app-runtime", "Guided autostart capability is unsupported; upgrade app/runtime together, never use another launch API."),
    "autostart-disabled": ("capability", "inspect-kanban", "Guided autostart was not enabled for this origin; inspect session evidence and use normal Kanban Start if no worker exists."),
    "publication-missing": ("publication", "inspect-kanban", "No matching originating-session publication receipt; a persisted ticket alone is not consent. Inspect session evidence before normal Kanban recovery; do not republish to force launch."),
    "publication-ambiguous": ("publication", "inspect-kanban", "Originating-session publication is ambiguous; preserve receipts and inspect session evidence before normal Kanban recovery."),
    "publication-invalid": ("publication", "inspect-kanban", "Originating publication evidence is invalid or unavailable; preserve it and inspect session evidence before normal Kanban recovery."),
    "target-rejected": ("target", "inspect-kanban", "Guided handoff target is unavailable, unsafe or ineligible; inspect canonical task and session evidence before normal Kanban recovery."),
    "sync-failed": ("sync", "inspect-kanban", "Creator progress synchronization failed; inspect task/session evidence before normal Kanban recovery. No launch request was submitted by this call."),
    "handoff-unavailable": ("handoff", "inspect-session", "Guided handoff transport or outcome is unavailable; inspect recorded Kanban/session evidence. A request may be retained; never blindly retry."),
    "unclassified-failure": ("handoff", "inspect-session", "Guided handoff failed for an unclassified reason; inspect recorded Kanban/session evidence. A request may be retained; never blindly retry."),
}


class Refusal(ValueError):
    def __init__(self, reason):
        self.reason = reason
        super().__init__(REFUSALS[reason][2])


def rejection(error):
    reason = error.reason if isinstance(error, Refusal) else "unclassified-failure"
    stage, recovery, message = REFUSALS[reason]
    return {"status": "rejected", "message": message, "reason": reason,
            "stage": stage, "recovery": recovery}


def read_record(path, reason):
    try:
        record = json.loads(path.read_text())
        if not isinstance(record, dict):
            raise ValueError("not an object")
        return record
    except (OSError, ValueError, TypeError) as error:
        raise Refusal(reason) from error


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


def verified_target(task, workspace):
    try:
        return verify(task, workspace), load("task-start").snapshot(task, workspace)
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise Refusal("target-rejected") from error


def handoff(task):
    channel_value = os.environ.get("PIVAN_TASK_CREATED_CHANNEL")
    if not channel_value:
        raise Refusal("origin-channel-missing")
    channel = Path(channel_value)
    try:
        if not channel.is_absolute() or channel.resolve(strict=True) != channel or not channel.is_dir():
            raise ValueError("noncanonical channel")
    except (OSError, ValueError) as error:
        raise Refusal("origin-channel-unavailable") from error
    context = read_record(channel / "context.json", "origin-channel-unavailable")
    if not all(isinstance(context.get(key), str) and context[key] for key in ("workspaceRoot", "origin")):
        raise Refusal("origin-channel-unavailable")
    workspace = Path(context["workspaceRoot"])
    if not workspace.is_absolute():
        raise Refusal("origin-channel-unavailable")
    capability = read_record(channel / "ready-capability.json", "capability-unavailable")
    if (type(capability.get("taskReady")) is not int or capability["taskReady"] != 1
            or type(capability.get("enabled")) is not bool
            or set(capability) != {"taskReady", "enabled"}):
        raise Refusal("capability-unsupported")
    if not capability["enabled"]:
        raise Refusal("autostart-disabled")
    try:
        relative = task.resolve(strict=True).relative_to(workspace).as_posix()
    except (OSError, ValueError) as error:
        raise Refusal("target-rejected") from error
    receipts = [read_record(p, "publication-invalid") for p in channel.glob("receipt-*.json")]
    if any(not all(isinstance(r.get(key), str) for key in ("taskPath", "origin", "eventId")) for r in receipts):
        raise Refusal("publication-invalid")
    matches = [r for r in receipts if r["taskPath"] == relative and r["origin"] == context["origin"]]
    if not matches:
        raise Refusal("publication-missing")
    if len(matches) != 1:
        raise Refusal("publication-ambiguous")
    event = matches[0]["eventId"]
    if not re.fullmatch(r"[0-9a-fA-F]{40}|[0-9a-fA-F]{64}", event):
        raise Refusal("publication-invalid")
    request = channel / f"ready-{event}.json"
    result = channel / f"outcome-{event}.json"
    if not request.exists():
        verified_target(task, workspace)  # No lock file or creator writes for unsafe targets.
    with (channel / "ready-producer.lock").open("a") as producer_lock:
        fcntl.flock(producer_lock, fcntl.LOCK_EX)
        if not request.exists():
            # Serialize creator completion: concurrent/replayed requests must never sync
            # task files after an earlier request could have launched implementation.
            initial_digest, initial_chain = verified_target(task, workspace)  # Recheck under producer exclusion.
            try:
                subprocess.run([sys.executable, str(AGENT / "rh-sync-progress.py"), task.parent.name, task.name.split("-", 1)[0], "--handoff-digest", initial_digest], cwd=workspace, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, env={**os.environ, "PIVAN_WORKSPACE_ROOT": str(workspace)})
            except (OSError, subprocess.SubprocessError) as error:
                raise Refusal("sync-failed") from error
            digest, chain = verified_target(task, workspace)
            if (digest, chain) != (initial_digest, initial_chain):
                raise Refusal("target-rejected")
            payload = {"schemaVersion": 1, "publicationId": event, "taskPath": relative, "digest": digest,
                       "chainSnapshot": chain}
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
            outcome = read_record(result, "handoff-unavailable")
            if outcome.get("status") != "claimed":
                return outcome
        time.sleep(0.1)
    return {"status": "unknown", "taskPath": relative, "message": "Request retained; launch outcome unknown. Do not retry or write this ticket. Inspect Kanban/session evidence before manual recovery."}


def main():
    parser = argparse.ArgumentParser(prog="pivan-harness task-ready", description=__doc__)
    parser.add_argument("task", type=Path)
    parser.add_argument("--verify-only", type=Path, metavar="WORKSPACE",
                        help="inspect the canonical target without creator sync or launch; not a worker authorization check")
    args = parser.parse_args()
    try:
        if args.verify_only:
            try:
                print(verify(args.task, args.verify_only))
            except (OSError, ValueError, KeyError, TypeError) as error:
                raise Refusal("target-rejected") from error
        else:
            print(json.dumps(handoff(args.task)))
        return 0
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        print(json.dumps(rejection(error)))
        return 1


if __name__ == "__main__":
    sys.exit(main())
