#!/usr/bin/env python3
"""Provider-free Pi 1.5.0 wire-shape fixture; no real execution/timing claims."""
import json
from datetime import datetime, timezone
import os
from pathlib import Path
import sys
import time
import uuid


def main():
    if "--version" in sys.argv:
        print("1.5.0")
        return
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    if (workspace / "AGENTS.md").read_text() != "# Disposable Pi fidelity smoke\n":
        raise ValueError("Pi fidelity fixture requires its disposable workspace")
    folder = Path.home() / ".pi/agent/sessions"
    folder.mkdir(parents=True, exist_ok=True)
    session = (Path(sys.argv[sys.argv.index("--session") + 1]) if "--session" in sys.argv else folder / f"{uuid.uuid4()}.jsonl").resolve()
    session.relative_to(folder.resolve())
    identity = str(uuid.uuid4())
    name = "Pi fidelity fixture"
    active = False
    parent_id = None

    def emit(event):
        print(json.dumps(event), flush=True)

    def persist(message):
        nonlocal parent_id
        entry_id = str(uuid.uuid4())
        with session.open("a") as file:
            file.write(json.dumps({"type": "message", "id": entry_id, "parentId": parent_id,
                                   "timestamp": datetime.now(timezone.utc).isoformat(), "message": message}) + "\n")
        parent_id = entry_id

    if not session.exists():
        session.write_text(json.dumps({"type": "session", "version": 3, "id": identity, "cwd": str(workspace)}) + "\n")
    else:
        original = [json.loads(line) for line in session.read_text().splitlines()]
        identity = original[0]["id"]
        parent_id = original[-1].get("id") if len(original) > 1 else None
    model = {"id": "smoke", "provider": "fixture", "name": "Offline fidelity fixture", "contextWindow": 200000}
    for line in sys.stdin:
        request = json.loads(line)
        kind = request.get("type")
        data = {}
        if kind == "set_session_name":
            name = request["name"]
        elif kind in ("switch_session", "resume_session"):
            candidate = Path(request["sessionPath"]).resolve()
            candidate.relative_to(folder.resolve())
            header = json.loads(candidate.read_text().splitlines()[0])
            if header.get("type") != "session" or header.get("cwd") != str(workspace):
                raise ValueError("Foreign fidelity saved session")
            session = candidate
            identity = header["id"]
            original = [json.loads(line) for line in session.read_text().splitlines()[1:]]
            parent_id = original[-1].get("id") if original else None
            active = False
        elif kind == "get_entries":
            data = {"entries": [json.loads(line) for line in session.read_text().splitlines()[1:]]}
        elif kind == "get_state":
            data = {"sessionId": identity, "sessionFile": str(session), "sessionName": name,
                    "isStreaming": active, "isCompacting": False, "pendingMessageCount": 0,
                    "model": model, "thinkingLevel": "off"}
        elif kind == "get_session_stats":
            data = {"sessionId": identity, "sessionFile": str(session), "cost": 0,
                    "assistantMessages": 1, "tokens": {"input": 0, "cacheRead": 0, "cacheWrite": 0}}
        elif kind == "get_available_models":
            data = {"models": [model]}
        elif kind == "get_available_thinking_levels":
            data = {"levels": ["off"]}
        elif kind == "get_commands":
            data = {"commands": [{"name": "handled", "description": "Handled without a run", "source": "extension"}]}
        elif kind == "prompt":
            text = request.get("message", "")
            persist({"role": "user", "content": text, "timestamp": int(time.time() * 1000)})
            data = {"disposition": "handled" if text == "/handled" else "started"}
        emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
        if kind == "abort":
            active = False
            emit({"type": "agent_settled", "aborted": True})
        if kind != "prompt" or data["disposition"] == "handled":
            continue
        active = True
        emit({"type": "agent_start"})
        emit({"type": "turn_start"})
        emit({"type": "queue_update", "steering": ["fixture"], "followUp": ["fixture"]})
        emit({"type": "queue_update", "steering": [], "followUp": []})
        call_id = str(uuid.uuid4())
        call = {"type": "toolCall", "id": call_id, "name": "bash", "arguments": {"command": "echo offline-fixture"}}
        emit({"type": "message_update", "assistantMessageEvent": {"type": "toolcall_start", "contentIndex": 0, "id": call_id, "toolName": "bash"}})
        emit({"type": "message_update", "assistantMessageEvent": {"type": "toolcall_delta", "contentIndex": 0, "delta": json.dumps(call["arguments"])}})
        if text == "stream":
            continue  # Allows inspection of early identity/arguments before Stop.
        emit({"type": "message_update", "assistantMessageEvent": {"type": "toolcall_end", "contentIndex": 0, "toolCall": call}})
        persist({"role": "assistant", "content": [call], "timestamp": int(time.time() * 1000)})
        emit({"type": "tool_execution_start", "toolCallId": call_id, "toolName": "bash", "args": call["arguments"]})
        if text == "hold":
            continue  # Allows live execution timer and cancellation inspection.
        content = [{"type": "text", "text": "Offline fixture result; duration is synthetic."}]
        emit({"type": "tool_execution_end", "toolCallId": call_id, "toolName": "bash", "result": {"content": content}, "isError": False, "durationMs": 6000})
        persist({"role": "toolResult", "toolCallId": call_id, "toolName": "bash", "content": content, "isError": False, "durationMs": 6000, "timestamp": int(time.time() * 1000)})
        active = False
        emit({"type": "agent_settled", "aborted": False})


if __name__ == "__main__":
    main()
