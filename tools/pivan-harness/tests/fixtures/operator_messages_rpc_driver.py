#!/usr/bin/env python3
"""Provider-free raw Pi RPC fixture for the saved operator-message indicator.

Only disposable, exactly marked workspaces are accepted. Stats deliberately omit
sessionUserMessageCount: the real native saved-file adapter must supply it.
"""
import json
import os
from pathlib import Path
import sys
import time
import uuid


def main():
    if "--version" in sys.argv:
        print("0.87.1")
        return
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    if (workspace / "AGENTS.md").read_text() != "# Disposable operator-message count smoke\n":
        raise ValueError("operator-message fixture requires its disposable workspace")
    folder = Path.home() / ".pi/agent/sessions"
    folder.mkdir(parents=True, exist_ok=True)
    session = Path(sys.argv[sys.argv.index("--session") + 1]) if "--session" in sys.argv else folder / f"{uuid.uuid4()}.jsonl"
    session = session.resolve()
    session.relative_to(folder.resolve())
    session.parent.mkdir(parents=True, exist_ok=True)

    def persist(entry):
        with session.open("a") as file:
            file.write(json.dumps({"id": str(uuid.uuid4()), "parentId": None,
                                   "timestamp": "2026-11-02T10:00:00Z", **entry}) + "\n")

    def entries():
        return [json.loads(line) for line in session.read_text().splitlines()]

    def emit(event):
        print(json.dumps(event), flush=True)

    if not session.exists():
        persist({"type": "session", "version": 3, "cwd": str(workspace)})
    name = "Operator count fixture"
    model = {"id": "smoke", "provider": "fixture", "name": "Offline fixture", "contextWindow": 200000}
    for line in sys.stdin:
        request = json.loads(line)
        kind = request.get("type")
        data = {}
        if kind == "set_session_name":
            name = request["name"]
            persist({"type": "session_info", "name": name})
        elif kind == "get_state":
            data = {"sessionId": entries()[0]["id"], "sessionFile": str(session), "sessionName": name,
                    "isStreaming": False, "isCompacting": False, "pendingMessageCount": 0,
                    "model": model, "thinkingLevel": "off"}
        elif kind == "get_session_stats":
            data = {"sessionId": entries()[0]["id"], "sessionFile": str(session), "cost": 0.25,
                    "assistantMessages": 0, "tokens": {"input": 100, "cacheRead": 300, "cacheWrite": 100}}
        elif kind == "get_available_models":
            data = {"models": [model]}
        elif kind == "get_available_thinking_levels":
            data = {"levels": ["off"]}
        elif kind == "get_commands":
            data = {"commands": []}
        elif kind == "get_messages":
            data = {"messages": [entry["message"] for entry in entries() if entry["type"] == "message"]}
        elif kind == "get_entries":
            data = {"entries": entries()[1:], "leafId": entries()[-1]["id"]}
        elif kind == "new_session":
            session = folder / f"{uuid.uuid4()}.jsonl"
            persist({"type": "session", "version": 3, "cwd": str(workspace)})
            data = {"cancelled": False}
        elif kind == "switch_session":
            candidate = Path(request["sessionPath"]).resolve()
            candidate.relative_to(folder.resolve())
            if not candidate.is_file():
                raise ValueError("fixture session unavailable")
            session = candidate
            data = {"cancelled": False}
        elif kind == "compact":
            persist({"type": "compaction", "summary": "synthetic compaction", "firstKeptEntryId": entries()[0]["id"], "tokensBefore": 100})
        emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
        if kind == "prompt":
            text = request.get("message", "")
            content = [{"type": "image", "mimeType": "image/png", "data": "fixture-only"}] if text == "image-only" else text
            persist({"type": "message", "message": {"role": "user", "content": content, "timestamp": int(time.time() * 1000)}})
            emit({"type": "agent_start"})
            emit({"type": "agent_settled"})


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError) as error:
        print(f"Error: operator-message fixture failed: {type(error).__name__}: {error}", file=sys.stderr, flush=True)
        raise
