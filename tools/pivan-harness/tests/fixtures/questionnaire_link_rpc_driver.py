#!/usr/bin/env python3
# Provider-free smoke driver: answers any prompt with one questionnaire whose
# prompt links a workspace file and whose option description links a web URL.
import json
import os
from pathlib import Path
import sys
import time
import uuid

QUESTIONNAIRE = {
    "type": "pivan-questionnaire",
    "title": "Clarify mockup review",
    "questions": [
        {
            "id": "mockup_choice",
            "label": "Mockup",
            "prompt": "Compare [the mockup](mockups/review.md) before choosing.",
            "options": [
                {
                    "value": "approve",
                    "label": "Approve the mockup",
                    "description": "See the [reference page](https://example.com/reference)",
                },
                {"value": "revise", "label": "Ask for changes"},
            ],
            "allowOther": False,
        }
    ],
}


def assistant_message(text):
    stamp = int(time.time() * 1000)
    return {
        "role": "assistant",
        "content": [{"type": "text", "text": text}],
        "api": "fixture",
        "provider": "fixture",
        "model": "smoke",
        "stopReason": "stop",
        "timestamp": stamp,
        "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0,
                  "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}},
    }


def main():
    if "--version" in sys.argv:
        print("0.87.1")
        return
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    if (workspace / "AGENTS.md").read_text() != "# Disposable questionnaire-link smoke\n":
        raise ValueError("questionnaire-link fixture requires its disposable workspace")
    folder = Path.home() / ".pi/agent/sessions"
    folder.mkdir(parents=True, exist_ok=True)
    session = folder / f"{uuid.uuid4()}.jsonl"
    session.write_text(json.dumps({"type": "session", "version": 3, "id": str(uuid.uuid4()),
                                   "timestamp": "2026-12-11T10:00:00Z", "cwd": str(workspace)}) + "\n")
    model = {"id": "smoke", "provider": "fixture", "name": "Offline fixture", "contextWindow": 200000}

    def persist(message):
        with session.open("a") as file:
            file.write(json.dumps({"id": str(uuid.uuid4()), "parentId": None,
                                   "timestamp": "2026-12-11T10:00:00Z", "type": "message",
                                   "message": message}) + "\n")

    def emit(event):
        print(json.dumps(event), flush=True)

    for line in sys.stdin:
        request = json.loads(line)
        kind = request.get("type")
        data = {}
        if kind == "get_state":
            data = {"sessionId": session.stem, "sessionFile": str(session), "sessionName": "Questionnaire link smoke",
                    "isStreaming": False, "isCompacting": False, "pendingMessageCount": 0,
                    "model": model, "thinkingLevel": "off"}
        elif kind == "get_session_stats":
            data = {"sessionId": session.stem, "sessionFile": str(session), "cost": 0,
                    "assistantMessages": 0, "tokens": {"input": 0, "cacheRead": 0, "cacheWrite": 0}}
        elif kind == "get_available_models":
            data = {"models": [model]}
        elif kind == "get_available_thinking_levels":
            data = {"levels": ["off"]}
        elif kind == "get_commands":
            data = {"commands": []}
        elif kind == "get_messages":
            data = {"messages": []}
        elif kind == "get_entries":
            data = {"entries": [], "leafId": None}
        emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
        if kind == "prompt":
            text = "Questionnaire fixture reply.\n\n~~~json\n" + json.dumps(QUESTIONNAIRE) + "\n~~~"
            message = assistant_message(text)
            emit({"type": "message_end", "message": message})
            persist(message)
            emit({"type": "agent_end", "messages": []})
            emit({"type": "agent_settled"})


if __name__ == "__main__":
    main()
