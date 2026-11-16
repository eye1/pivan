#!/usr/bin/env python3
"""Isolated actual helper/native/dispatcher smoke; replaces only Pi transport/provider."""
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
from task_created_rpc_driver import prepare, REPO
from task_ready_fixture import finalize


def append(path, value):
    with path.open("a") as stream:
        stream.write(json.dumps(value) + "\n")


def persist_fixture(workspace):
    # Dev native sync is off; the actual publisher requires clean generated paths.
    subprocess.run(["git", "add", "--", "epics", "README.md"], cwd=workspace, check=True, capture_output=True)
    dirty = subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=workspace)
    if dirty.returncode:
        subprocess.run(["git", "commit", "-m", "Persist isolated smoke state"], cwd=workspace, check=True, capture_output=True)
        subprocess.run(["git", "push", "origin", "HEAD:main"], cwd=workspace, check=True, capture_output=True)


def rough_idea(message):
    # Only operator fixture data selects failure/multi modes, never incidental
    # words in mandatory generated guidance (for example 'partial effects').
    marker = "### Operator additions — rough idea from creation dialog\n\n"
    if marker in message:
        return message.split(marker, 1)[1].split("\n\nEnd of operator additions.", 1)[0]
    if "Operator's rough idea:\n" in message:
        return message.split("Operator's rough idea:\n", 1)[1].split("\n\n", 1)[0]
    return message  # Direct small fixture inputs retain their original semantics.


def create_tickets(workspace, root, message):
    enabled = "Autostart implementation — captured" in message
    idea = rough_idea(message)
    env = {**os.environ, "PIVAN_HARNESS_RUNTIME_ROOT": str(REPO / "tools/pivan-harness/runtime")}
    epic = "E9998-other-epic" if "changed-epic" in idea else "E9999-test-epic"
    created = []
    for _ in range(2 if "multi" in idea else 1):
        persist_fixture(workspace)
        command = [sys.executable, str(REPO / "tools/pivan-harness/runtime/agent/rh-create-task-stub.py"), f"epics/{epic}", "ready-smoke", "--title", "Ready smoke", "--json"]
        if "attempt-recovery" in idea:
            from task_creation_attempt_fixture import recover_attempt
            result = recover_attempt(command, workspace, root, env)
        else:
            result = subprocess.run(command, cwd=workspace, env=env, capture_output=True, text=True, timeout=30)
        if result.returncode:
            (root / "producer-error.log").write_text(result.stdout + result.stderr)
            raise RuntimeError("publication failed; see producer-error.log")
        channel = Path(os.environ["PIVAN_TASK_CREATED_CHANNEL"])
        receipt = json.loads(sorted(channel.glob("receipt-*.json"))[-1].read_text())
        task = workspace / receipt["taskPath"]
        checklist = task / "checklist.md"
        creator_metadata = [line for line in checklist.read_text().splitlines() if line.startswith(("**Created by:", "**Created at:"))]
        finalize(task)
        checklist.write_text(checklist.read_text().replace("**Task creation state:", "\n".join(creator_metadata) + "\n**Task creation state:", 1))
        if "incomplete" in idea or "proposed" in idea:
            path = task / "checklist.md"
            path.write_text(path.read_text().replace("finalized", "creating") if "incomplete" in idea else path.read_text().replace("🟡 Not started", "🔵 Proposed"))
        if "partial" in idea:
            (root / "fail-next-start").touch()
        if "manual-race" in idea:
            (root / "ready-waiting.json").write_text(json.dumps({"taskPath": str(task)}))
            deadline = time.monotonic() + 60
            while not (root / "release-ready").exists():
                if time.monotonic() > deadline:
                    raise RuntimeError("manual race fixture release deadline exceeded")
                time.sleep(0.1)
        # Wait for actual receipt assignment/cost persistence before the next clean publish.
        # Native acknowledgment follows the frontend's awaited assignment effects.
        deadline = time.monotonic() + 30
        acknowledged = channel / "acknowledged"
        while not acknowledged.exists() or int(acknowledged.read_text()) < receipt["sequence"]:
            if time.monotonic() > deadline:
                raise RuntimeError("native publication acknowledgment deadline exceeded")
            time.sleep(0.1)
        created.append(task)
    # Publish/finalize the batch before workers can mutate shared generated state.
    # Keep the actual publisher's clean-path guard intact; do not retry publication.
    for task in created:
        if enabled:
            command = [sys.executable, str(REPO / "tools/pivan-harness/runtime/agent/rh-task-ready.py"), str(task)]
            result = subprocess.run(command, cwd=workspace, env=env, capture_output=True, text=True, timeout=30)
            append(root / "handoff.jsonl", {"taskPath": str(task), **json.loads(result.stdout)})
            replay = subprocess.run(command, cwd=workspace, env=env, capture_output=True, text=True, timeout=30)
            append(root / "replay.jsonl", {"taskPath": str(task), **json.loads(replay.stdout)})
        else:
            append(root / "opt-out.jsonl", {"taskPath": str(task), "status": "created-only"})


def run(prompt_handler=None):
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    assert (workspace / "AGENTS.md").read_text().startswith("# Disposable task-created smoke")
    root = workspace.parent.parent
    args = sys.argv[1:]
    session = Path(args[args.index("--session") + 1]) if "--session" in args else root / f"{uuid.uuid4()}.jsonl"
    session.parent.mkdir(parents=True, exist_ok=True)
    name = "Ready smoke"
    if not session.exists():
        append(session, {"type": "session", "version": 3, "id": str(uuid.uuid4()), "timestamp": datetime.now(timezone.utc).isoformat(), "cwd": str(workspace)})
    model = {"id": "smoke", "provider": "fixture", "name": "No provider", "contextWindow": 200000, "maxTokens": 4096, "reasoning": True, "thinkingLevels": ["off", "medium", "high"], "input": ["text"], "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}}
    catalog = [model, {**model, "id": "worker", "name": "Implementation fixture", "thinkingLevels": ["off", "high", "adaptive"]}, {**model, "id": "unavailable", "name": "Failure fixture"}]
    thinking = "medium"
    output_lock = threading.Lock()
    running = threading.Event()

    def emit(value):
        with output_lock:
            print(json.dumps(value), flush=True)

    def prompt(message):
        try:
            emit({"type": "agent_start"})
            if prompt_handler is not None:
                prompt_handler(workspace, root, message, emit, session, model, thinking)
            elif "PIVAN_TASK_CREATED_CHANNEL" in os.environ:
                create_tickets(workspace, root, message)
            else:
                append(root / "implementation.jsonl", {"session": str(session), "prompt": message, "model": model["id"], "thinking": thinking})
        except Exception as error:
            append(root / "fixture-errors.jsonl", {"error": str(error)})
            emit({"type": "error", "message": str(error)})
        finally:
            running.clear()
            emit({"type": "agent_end", "messages": []})
            emit({"type": "agent_settled"})

    # Metadata requests remain responsive while the real helper waits for native delivery.
    # This models Pi RPC concurrency, not an alternate receipt producer or dispatcher.
    for line in sys.stdin:
        request = json.loads(line)
        kind = request.get("type")
        data = {}
        # Fixture-only sequencing evidence: no credentials or prompt bodies in this log.
        append(root / "preferences.jsonl", {"session": str(session), "creator": "PIVAN_TASK_CREATED_CHANNEL" in os.environ, "command": kind, "model": model["id"], "thinking": thinking})
        if kind in ("new_session", "clone", "fork", "switch_session") and (root / "fail-next-identity").exists():
            # Fixture-only: Pi refuses one identity change, so native must not renew.
            (root / "fail-next-identity").unlink()
            emit({"type": "response", "command": kind, "id": request.get("id"), "success": False, "error": "Fixture refused identity change"})
            continue
        if kind == "set_model":
            if request["modelId"] == "unavailable":
                emit({"type": "response", "command": kind, "id": request.get("id"), "success": False, "error": "Fixture model unavailable"})
                continue
            model = next(candidate for candidate in catalog if candidate["id"] == request["modelId"] and candidate["provider"] == request["provider"])
        elif kind == "set_thinking_level":
            thinking = request["level"]
        if kind == "set_session_name":
            if session.name.startswith("kanban__") and (root / "fail-next-start").exists():
                (root / "fail-next-start").unlink()
                emit({"type": "response", "command": kind, "id": request.get("id"), "success": False, "error": "Fixture injected partial startup failure"})
                continue
            name = request["name"]
            append(session, {"type": "session_info", "id": str(uuid.uuid4()), "parentId": None, "timestamp": datetime.now(timezone.utc).isoformat(), "name": name})
        elif kind in ("resume_session", "switch_session"):
            session = Path(request["sessionPath"])
            for row in session.read_text().splitlines():
                entry = json.loads(row)
                if entry.get("type") == "session_info":
                    name = entry["name"]
            data = {"sessionPath": str(session)}
        if kind == "get_state":
            data = {"sessionName": name, "sessionFile": str(session), "sessionId": session.stem, "isStreaming": running.is_set(), "model": model, "thinkingLevel": thinking, "messageCount": 0}
        elif kind == "get_available_models":
            data = {"models": catalog}
        elif kind == "get_available_thinking_levels":
            data = {"levels": model["thinkingLevels"]}
        elif kind == "get_messages":
            data = {"messages": []}
        elif kind == "get_commands":
            data = {"commands": []}
        elif kind == "get_session_stats":
            data = {"cost": 0, "tokens": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}
        elif kind == "set_model":
            data = model
        emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
        if kind == "prompt":
            if running.is_set():
                raise RuntimeError("fixture received overlapping prompts")
            running.set()
            threading.Thread(target=prompt, args=(request.get("message", ""),), daemon=True).start()


def prepare_ready(root):
    prepare(root)
    (root / "bin/pi").unlink()
    (root / "bin/pi").symlink_to(Path(__file__).resolve())
    workspace = root / "scenario/ws"
    for template in (REPO / "src-tauri/workspace-scaffold/.agents/prompts").glob("*.md"):
        shutil.copyfile(template, workspace / ".agents/prompts" / template.name)
    second = workspace / "epics/E9998-other-epic"
    second.mkdir()
    for name in ("epic.md", "INDEX.md"):
        text = (workspace / "epics/E9999-test-epic" / name).read_text()
        (second / name).write_text(text.replace("E9999-test-epic", "E9998-other-epic").replace("E9999", "E9998"))
    persist_fixture(workspace)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--prepare":
        prepare_ready(Path(sys.argv[2]).resolve())
    elif "--version" in sys.argv:
        print("0.85.1")
    else:
        run()
