#!/usr/bin/env python3
"""Verified guided-create handoff. Publication and launch are separate transactions."""
import argparse
import hashlib
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

AGENT = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name, AGENT / f"rh-{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def verify(task, workspace):
    workspace = workspace.resolve(strict=True)
    absolute = task.absolute()
    task = task.resolve(strict=True)
    if absolute != task or not task.is_relative_to(workspace):
        raise ValueError("task path must be canonical inside the originating workspace")
    parts = task.relative_to(workspace).parts
    if len(parts) != 3 or parts[0] != "epics" or not re.fullmatch(r"E\d{4}-.+", parts[1]) or not re.fullmatch(r"T\d{4}-.+", parts[2]):
        raise ValueError("invalid canonical task path")
    texts = {}
    for name in ("checklist.md", "plan.md", "trace.md"):
        path = task / name
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 1024 * 1024:
            raise ValueError(f"unsafe artifact: {name}")
        texts[name] = path.read_text()
        if not texts[name].strip():
            raise ValueError(f"empty artifact: {name}")
    checklist = texts["checklist.md"]
    if not re.search(r"^\*\*Task creation state:\*\* finalized\s*$", checklist, re.M):
        raise ValueError("creation is not explicitly finalized")
    # Engineering/dependency observations do not veto explicitly requested work.
    # Automatic successors separately retain their unattempted-target exclusion.
    if not re.search(r"^## Status: (?:🟡 Not started|🟡 In progress|🔴 Blocked)\s*$", checklist, re.M):
        raise ValueError("worker start requires an unfinished finalized ticket")
    spec = task / "tech-spec.md"
    if spec.exists():
        if spec.is_symlink() or not spec.is_file() or spec.stat().st_size > 1024 * 1024:
            raise ValueError("unsafe technical specification")
        texts["tech-spec.md"] = spec.read_text()
        if not texts["tech-spec.md"].strip():
            raise ValueError("empty technical specification")
    elif not re.search(r"Technical specification:\*?\*?\s*not applicable\s*[—-]\s*\S", checklist, re.I):
        raise ValueError("missing applicable tech spec or explicit exemption reason")
    errors = load("checklist").verify(task / "checklist.md")
    errors += load("plan-checklist-lint").lint(task / "plan.md", task / "checklist.md")
    if errors:
        raise ValueError("; ".join(errors)[:600])
    for name, text in texts.items():
        required = ["checklist.md"] if name != "checklist.md" else ["plan.md", "trace.md"]
        if name == "tech-spec.md":
            required.append("plan.md")
        if any(f"]({link})" not in text for link in required):
            raise ValueError(f"missing canonical navigation in {name}")
        for link in re.findall(r"\]\(([^\s)]+)\)", text):
            if "://" in link or link.startswith(("#", "mailto:")):
                continue
            destination = (task / link.split("#", 1)[0]).resolve()
            if not destination.exists():
                raise ValueError(f"broken local artifact link in {name}")
    # The canonical sync formatter, not a second progress policy, proves this row is current.
    sync = load("sync-progress")
    status, _, percent = sync.parse_checklist(task / "checklist.md")
    expected = sync.format_task_index_row(task, parts[2].split("-", 1)[0], sync.make_progress_bar(percent), status)
    index = task.parent / "INDEX.md"
    if index.is_symlink() or not index.is_file() or index.stat().st_size > 10 * 1024 * 1024:
        raise ValueError("unsafe generated task index")
    if expected not in index.read_text().splitlines():
        raise ValueError("generated task progress is not synchronized")
    if (task / ".lock").exists():
        raise ValueError("task is already locked")
    kanban = task / "kanban.json"
    if kanban.exists():
        if kanban.is_symlink() or not kanban.is_file() or kanban.stat().st_size > 1024 * 1024:
            raise ValueError("unsafe Kanban metadata")
        json.loads(kanban.read_text())  # Current eligibility is reread under the shared launch claim.
        # Planning-cost attribution may legitimately write Kanban metadata after publication;
        # the readiness digest binds creator-owned artifacts, not that independent projection.
    digest = hashlib.sha256()
    for name, text in sorted(texts.items()):
        digest.update(name.encode() + b"\0" + text.encode() + b"\0")
    return digest.hexdigest()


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
