#!/usr/bin/env python3
"""Disposable native-continuation smoke. Substitute raw Pi/provider only.

Prepare a fresh task-scratch child with --prepare ROOT. Launch the dev app with
isolated HOME, this bin/pi, system Pi selection and the source harness runtime.
Use normal Kanban Start, then native operator input: 'status only', 'resolve gate'.
Only this fixture's exact task is accepted; it has local Git and no remotes.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime, timezone

REPO = Path(__file__).resolve().parents[4]


def append(path, value):
    with path.open("a") as stream:
        stream.write(json.dumps(value) + "\n")


def prepare(root):
    root.mkdir(parents=True, exist_ok=False)
    workspace = root / "workspace"
    task = workspace / "epics/E9999-fixture/T0999-continuation"
    task.mkdir(parents=True)
    (workspace / ".agents/skills").mkdir(parents=True)
    shutil.copytree(REPO / "src-tauri/workspace-scaffold/.agents/prompts", workspace / ".agents/prompts")
    (workspace / "AGENTS.md").write_text("# Disposable live-continuation smoke\nNo provider, remote Git or operator workspace access.\n")
    (workspace / "README.md").write_text("# Disposable workspace\n\n| Epic | Status |\n|---|---|\n| E9999-fixture | In progress |\n")
    (task.parent / "epic.md").write_text("# Epic — Fixture\n\n**Status:** 🟡 In progress\n\n## Goal\nNative continuation smoke.\n")
    (task / "checklist.md").write_text("# Task T0999 — Native continuation fixture\n## Status: 🟡 Not started\n**Epic:** E9999-fixture\n**Created by:** Fixture\n**Created at:** 2026-09-27T10:00:00Z\n**Task creation state:** finalized\n**Technical specification:** not applicable — disposable fixture\n## 👉 What's left\n- [ ] Phase 1 — Verify continuation\n## Goal\nProve native same-worker continuation without a provider.\n## Phases\n### Phase 1 — Verify continuation\n- [ ] Exercise native authority and remaining gates\n")
    (task / "plan.md").write_text("# Plan\nExercise only disposable native authority; no delivery or production effects.\n")
    (task / "trace.md").write_text("# Trace\nDisposable native continuation fixture.\n")
    (task.parent / "INDEX.md").write_text("# Fixture index\n\n| # | Slug | Checklist | Progress | Status |\n|---|---|---|---|---|\n| T0999 | [continuation](T0999-continuation/checklist.md) | root | □□□□□□□□□□ 0% | 🟡 Not started |\n")
    (workspace / ".gitignore").write_text("/tmp/\n/.pivan/\n")
    for args in (["init", "-b", "main"], ["config", "user.name", "Fixture"], ["config", "user.email", "fixture@example.invalid"], ["add", "."], ["commit", "-m", "Disposable continuation fixture"]):
        subprocess.run(["git", "-C", str(workspace), *args], check=True, capture_output=True)
    assert subprocess.check_output(["git", "-C", str(workspace), "rev-parse", "--show-toplevel"], text=True).strip() == str(workspace)
    assert not subprocess.check_output(["git", "-C", str(workspace), "remote"], text=True).strip()
    (root / "bin").mkdir()
    (root / "bin/pi").symlink_to(Path(__file__).resolve())
    (root / "task-path").write_text(str(task))
    print(workspace)


def rpc():
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    assert (workspace / "AGENTS.md").read_text().startswith("# Disposable live-continuation smoke")
    root = workspace.parent
    task = Path((root / "task-path").read_text())
    assert task == workspace / "epics/E9999-fixture/T0999-continuation"
    args = sys.argv[1:]
    session = Path(args[args.index("--session") + 1])
    session.parent.mkdir(parents=True, exist_ok=True)
    if not session.exists():
        append(session, {"type": "session", "version": 3, "id": str(uuid.uuid4()), "timestamp": datetime.now(timezone.utc).isoformat(), "cwd": str(workspace)})
    append(root / "workers.jsonl", {"pid": os.getpid(), "session": str(session), "task": str(task)})
    name = "Continuation fixture"
    model = {"id": "smoke", "provider": "fixture", "name": "No provider", "contextWindow": 200000, "maxTokens": 4096, "reasoning": True, "input": ["text"], "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}}
    output = threading.Lock()
    running = threading.Event()

    def emit(value):
        with output:
            print(json.dumps(value), flush=True)

    def cli(*args, required=True):
        result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/cli.py"), "--workspace", str(workspace), *args], cwd=workspace, capture_output=True, text=True, timeout=25)
        append(root / "helpers.jsonl", {"command": args[0], "code": result.returncode, "stdout": result.stdout, "stderr": result.stderr})
        if required and result.returncode:
            raise RuntimeError(f"{args[0]} failed; inspect fixture helper log")
        return result

    def checkpoint(required=True):
        checklist = task / "checklist.md"
        candidate = workspace / "tmp/E9999/T0999/checklist-candidate.md"
        candidate.parent.mkdir(parents=True, exist_ok=True)
        candidate.write_text(checklist.read_text().replace("🟡 Not started", "🟡 In progress"))
        metadata = json.loads((task / "kanban.json").read_text())
        return cli("checklist", "update", str(checklist), "--content-file", str(candidate),
                   "--expected-sha256", hashlib.sha256(checklist.read_bytes()).hexdigest(),
                   "--expected-kanban-sha256", hashlib.sha256((task / "kanban.json").read_bytes()).hexdigest(),
                   "--run-id", metadata["scheduler"]["runId"], "--phase", "qa", "--next-action", "Inspect native continuation", "--evidence", "Disposable native helper checkpoint", required=required)

    def execute(message):
        try:
            emit({"type": "agent_start"})
            if message == "resolve gate":
                result = cli("task-continue", str(task), "--operator-message", "latest", "--phase", "implementation", "--next-action", "Inspect continuation smoke", "--evidence", "Explicit fixture operator resolved the design gate; remaining gates preserved", required=False)
                if result.returncode == 0:
                    checkpoint()
                append(root / "resolution.jsonl", {"code": result.returncode, "pid": os.getpid(), "session": str(session)})
            elif message == "status only":
                append(root / "status-only.jsonl", {"pid": os.getpid()})
            elif "Task path:" in message:
                assert f"Task path: {task}" in message
                deadline = time.monotonic() + 10
                while json.loads((task / "kanban.json").read_text())["scheduler"]["runState"] != "running":
                    if time.monotonic() > deadline:
                        raise RuntimeError("Dispatcher startup not acknowledged")
                    time.sleep(.05)
                checkpoint()
                subprocess.run([sys.executable, str(REPO / "scripts/kanban_session_transition.py"), str(task), "--phase", "needs-operator", "--next-action", "Resolve the fixture design choice", "--evidence", "Explicit operator design choice required"], check=True, capture_output=True, timeout=20)
                refusal = checkpoint(required=False)
                assert refusal.returncode != 0 and "cannot start/resume/settle" in refusal.stderr
                (root / "gate-ready").touch()
            else:
                raise RuntimeError("Unexpected fixture input")
        except Exception as error:
            append(root / "errors.jsonl", {"error": str(error)})
            emit({"type": "error", "message": str(error)})
        finally:
            running.clear()
            emit({"type": "agent_end", "messages": []})
            emit({"type": "agent_settled"})

    for line in sys.stdin:
        request = json.loads(line)
        kind, data = request.get("type"), {}
        if kind == "set_session_name":
            name = request["name"]
            append(session, {"type": "session_info", "id": str(uuid.uuid4()), "parentId": None, "timestamp": datetime.now(timezone.utc).isoformat(), "name": name})
        if kind == "get_state":
            data = {"sessionName": name, "sessionFile": str(session), "sessionId": session.stem, "isStreaming": running.is_set(), "model": model, "thinkingLevel": "medium", "messageCount": 0}
        elif kind == "get_available_models": data = {"models": [model]}
        elif kind == "get_available_thinking_levels": data = {"levels": ["off", "medium", "high"]}
        elif kind == "get_messages": data = {"messages": []}
        elif kind == "get_commands": data = {"commands": []}
        elif kind == "get_session_stats": data = {"cost": 0, "tokens": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}
        elif kind == "set_model": data = model
        emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
        if kind == "prompt":
            running.set()
            threading.Thread(target=execute, args=(request.get("message", ""),), daemon=True).start()


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--prepare": prepare(Path(sys.argv[2]).resolve())
    elif "--version" in sys.argv: print("0.87.1")
    else: rpc()
