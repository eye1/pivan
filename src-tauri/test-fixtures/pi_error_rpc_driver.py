#!/usr/bin/env python3
"""Deterministic Pi 0.85.1 transport for isolated live/history error smoke.

No provider calls, credentials, task writes or normalized GUI events. Prepare a
new scratch root, launch with its bin/pi and HOME, then send quota/auth/retry.
Create ROOT/release-retry to permit the recovering attempt to finish.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime, timezone

QUOTA = "You have hit your ChatGPT usage limit (plus plan). Try again in ~2624 min."
AUTH = "Provided authentication token is expired."


def prepare(root):
    root.mkdir(parents=True, exist_ok=False)
    for name in ("home", "workspace", "repositories", "worktrees", "bin", "tmp", "screenshots"):
        (root / name).mkdir()
    workspace = root / "workspace"
    (workspace / "AGENTS.md").write_text("# Disposable Pi error smoke workspace\n")
    (workspace / "epics").mkdir()
    (workspace / "README.md").write_text("# Disposable Pi error smoke\n")
    (workspace / ".agents/skills").mkdir(parents=True)
    state_dir = root / "home/Library/Application Support/com.pivan.app"
    state_dir.mkdir(parents=True)
    (state_dir / "workspace.json").write_text(json.dumps({"workspaceRoot": str(workspace)}))
    subprocess.run(["git", "init", "-b", "main", str(workspace)], check=True, capture_output=True)
    (root / "bin/pi").symlink_to(Path(__file__).resolve())
    print(workspace)


def rpc():
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    assert (workspace / "AGENTS.md").read_text().startswith("# Disposable Pi error smoke"), workspace
    root = workspace.parent
    args = sys.argv[1:]
    folder = Path.home() / ".pi/agent/sessions" / ("--" + str(workspace).lstrip("/").replace("/", "-") + "--")
    folder.mkdir(parents=True, exist_ok=True)
    session = Path(args[args.index("--session") + 1]) if "--session" in args else folder / (str(uuid.uuid4()) + ".jsonl")
    state = {"name": "Pi error fixture", "active": False}
    lock = threading.Lock()
    model = {"id": "smoke", "provider": "fixture", "name": "Protocol fixture (no provider)", "contextWindow": 200000, "maxTokens": 4096, "reasoning": True, "input": ["text"], "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}}

    def persist(entry):
        entry = {"id": str(uuid.uuid4()), "parentId": None, "timestamp": datetime.now(timezone.utc).isoformat(), **entry}
        with session.open("a") as file:
            file.write(json.dumps(entry) + "\n")

    if not session.exists():
        persist({"type": "session", "version": 3, "cwd": str(workspace)})
    (root / "last-session-path").write_text(str(session))

    def emit(event):
        with lock:
            print(json.dumps(event), flush=True)

    def assistant(error=None):
        message = {"role": "assistant", "content": [] if error else [{"type": "text", "text": "Recovery succeeded; session is idle."}], "api": "openai-responses", "provider": "fixture", "model": "smoke", "stopReason": "error" if error else "stop", "timestamp": time.time_ns() // 1000000, "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0, "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}}
        if error:
            message["errorMessage"] = error
        emit({"type": "message_end", "message": message})
        persist({"type": "message", "message": message})
        emit({"type": "turn_end", "message": message, "toolResults": []})
        return message

    def run(message):
        state["active"] = True
        persist({"type": "message", "message": {"role": "user", "content": message, "timestamp": time.time_ns() // 1000000}})
        emit({"type": "agent_start"})
        emit({"type": "turn_start"})
        error = QUOTA if message == "quota" else AUTH if message == "auth" else "Temporary provider refusal; retry scheduled"
        attempt = assistant(error)
        retry = message == "retry"
        emit({"type": "agent_end", "messages": [attempt], "willRetry": retry})
        if retry:
            emit({"type": "auto_retry_start", "attempt": 1, "maxAttempts": 3, "delayMs": 2000, "errorMessage": error})
            deadline = time.monotonic() + 120
            while not (root / "release-retry").exists() and time.monotonic() < deadline:
                time.sleep(0.05)
            if not (root / "release-retry").exists():
                emit({"type": "auto_retry_end", "success": False, "attempt": 1, "finalError": "Fixture retry release timed out"})
            else:
                emit({"type": "agent_start"})
                emit({"type": "turn_start"})
                attempt = assistant()
                emit({"type": "auto_retry_end", "success": True, "attempt": 1})
                emit({"type": "agent_end", "messages": [attempt], "willRetry": False})
        state["active"] = False
        emit({"type": "agent_settled"})

    for line in sys.stdin:
        request = json.loads(line)
        kind = request.get("type")
        data = {}
        if kind == "set_session_name":
            state["name"] = request["name"]
            persist({"type": "session_info", "name": state["name"]})
        elif kind == "get_state":
            data = {"sessionName": state["name"], "sessionFile": str(session), "sessionId": session.stem, "isStreaming": state["active"], "model": model, "thinkingLevel": "medium", "messageCount": 1}
        elif kind == "get_available_models":
            data = {"models": [model]}
        elif kind == "get_available_thinking_levels":
            data = {"levels": ["off", "medium", "high"]}
        elif kind == "get_messages":
            data = {"messages": [entry["message"] for entry in map(json.loads, session.read_text().splitlines()) if entry.get("type") == "message"]}
        elif kind == "get_commands":
            data = {"commands": []}
        elif kind == "get_session_stats":
            data = {"cost": 0, "tokens": {"input": 0, "output": 0, "total": 0}}
        elif kind == "set_model":
            data = model
        emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
        if kind == "prompt":
            threading.Thread(target=run, args=(request.get("message", ""),), daemon=True).start()


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--prepare":
        prepare(Path(sys.argv[2]).resolve())
    elif "--version" in sys.argv:
        print("0.85.1")
    else:
        try:
            rpc()
        except Exception as error:
            print(f"Error: Pi smoke fixture failed: {type(error).__name__}: {error}", file=sys.stderr, flush=True)
            raise
