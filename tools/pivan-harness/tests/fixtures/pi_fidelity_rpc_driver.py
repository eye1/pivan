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

    def persist_entry(kind, fields):
        nonlocal parent_id
        entry_id = str(uuid.uuid4())
        with session.open("a") as file:
            file.write(json.dumps({"type": kind, "id": entry_id, "parentId": parent_id,
                                   "timestamp": datetime.now(timezone.utc).isoformat(), **fields}) + "\n")
        parent_id = entry_id

    def persist(message):
        persist_entry("message", {"message": message})

    def saved_name(entries):
        return next((entry["name"] for entry in reversed(entries)
                     if entry.get("type") == "session_info" and isinstance(entry.get("name"), str)), "Pi fidelity fixture")

    if not session.exists():
        session.write_text(json.dumps({"type": "session", "version": 3, "id": identity, "cwd": str(workspace)}) + "\n")
    else:
        original = [json.loads(line) for line in session.read_text().splitlines()]
        identity = original[0]["id"]
        parent_id = original[-1].get("id") if len(original) > 1 else None
        name = saved_name(original)
    model = {"id": "smoke", "provider": "fixture", "name": "Offline fidelity fixture", "contextWindow": 200000}
    for line in sys.stdin:
        request = json.loads(line)
        kind = request.get("type")
        data = {}
        if kind == "set_session_name":
            name = request["name"]
            persist_entry("session_info", {"name": name})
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
            name = saved_name(original)
            active = False
        elif kind == "get_entries":
            data = {"entries": [json.loads(line) for line in session.read_text().splitlines()[1:]]}
        elif kind == "get_messages":
            data = {"messages": [entry["message"] for line in session.read_text().splitlines()[1:]
                                 if (entry := json.loads(line)).get("type") == "message"]}
        elif kind == "get_state":
            data = {"sessionId": identity, "sessionFile": str(session), "sessionName": name,
                    "isStreaming": active, "isCompacting": False, "pendingMessageCount": 0,
                    "model": model, "thinkingLevel": "off",
                    "messageCount": sum(json.loads(line).get("type") == "message" for line in session.read_text().splitlines()[1:])}
        elif kind == "get_session_stats":
            data = {"sessionId": identity, "sessionFile": str(session), "cost": 0,
                    "assistantMessages": 1, "tokens": {"input": 0, "cacheRead": 0, "cacheWrite": 0},
                    "contextUsage": {"tokens": 100000, "contextWindow": 200000}}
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
        if text in ("timing-short", "timing-long", "timing-only"):
            stamp = int(time.time() * 1000)
            message = {"role": "assistant", "id": str(uuid.uuid4()), "timestamp": stamp,
                       "content": [], "stopReason": "stop", "provider": "fixture", "model": "smoke"}
            emit({"type": "message_start", "message": message})

            def update(kind, delta="", **extra):
                emit({"type": "message_update", "message": message,
                      "assistantMessageEvent": {"type": kind, "delta": delta, "contentIndex": 0, **extra}})

            time.sleep(1)  # known pre-output wait
            update("thinking_start")
            # Real supported queue facts provide semantic flushes even in a hidden
            # WebView; assertions here prove event-driven DOM, not animation clocks.
            for _ in range(20 if text == "timing-long" else 10):
                update("thinking_delta", "Synthetic thinking. ")
                emit({"type": "queue_update", "steering": [], "followUp": []})
                time.sleep(0.25)
            update("thinking_end")
            if text != "timing-only":
                update("text_start")
                for _ in range(10):
                    update("text_delta", "A measured answer burst. ")
                    emit({"type": "queue_update", "steering": [], "followUp": []})
                    time.sleep(0.3)
                update("text_end")
                call_id = str(uuid.uuid4())
                call = {"type": "toolCall", "id": call_id, "name": "bash", "arguments": {"command": "echo synthetic-only"}}
                update("toolcall_start", id=call_id, toolName="bash")
                update("toolcall_delta", json.dumps(call["arguments"]))
                time.sleep(2.5)
                update("toolcall_end", toolCall=call)
                message["content"] = [{"type": "thinking", "thinking": "Synthetic visible thinking."},
                                      {"type": "text", "text": "A measured answer burst. " * 10}, call]
            else:
                message["content"] = [{"type": "thinking", "thinking": "Synthetic visible thinking."}]
            message["usage"] = {"output": 999, "input": 0}  # deliberately not the answer numerator
            emit({"type": "message_end", "message": message})
            emit({"type": "turn_end", "message": message})
            persist(message)
            if text != "timing-only":
                for tool_id in (call_id, call_id + "-overlap"):
                    emit({"type": "tool_execution_start", "toolCallId": tool_id, "toolName": "bash", "args": call["arguments"]})
                time.sleep(2.5)
                content = [{"type": "text", "text": "Synthetic overlapping execution; never sum durations into wall time."}]
                for tool_id in (call_id, call_id + "-overlap"):
                    emit({"type": "tool_execution_end", "toolCallId": tool_id, "toolName": "bash", "result": {"content": content}, "isError": False, "durationMs": 2500})
                    persist({"role": "toolResult", "toolCallId": tool_id, "toolName": "bash", "content": content,
                             "isError": False, "durationMs": 2500, "timestamp": int(time.time() * 1000)})
            active = False
            emit({"type": "agent_settled", "aborted": False})
            continue
        if text in ("widget-evidence", "widget-evidence-live"):
            # Targeted Indicators fixture: real raw wire/native projection, no tools/providers.
            for index in range(12):
                for tool_name, args, failed in (
                    ("read", {"path": str(workspace / f"generated-evidence-{index}.txt"), "offset": index, "limit": 80}, False),
                    ("read", {"path": str(workspace / f"generation-{index}/.agents/skills/task/SKILL.md"), "offset": 0, "limit": None}, False),
                    ("bash", {"command": f"synthetic-command-{index} --summary"}, False),
                    ("bash", {"command": f"synthetic-failure-{index} --summary"}, True),
                ):
                    tool_id = f"widget-{tool_name}-{index}-{uuid.uuid4()}"
                    tool = {"type": "toolCall", "id": tool_id, "name": tool_name, "arguments": args}
                    emit({"type": "message_update", "assistantMessageEvent": {"type": "toolcall_end", "contentIndex": 0, "toolCall": tool}})
                    persist({"role": "assistant", "content": [tool], "timestamp": int(time.time() * 1000)})
                    emit({"type": "tool_execution_start", "toolCallId": tool_id, "toolName": tool_name, "args": args})
                    content = [{"type": "text", "text": f"Synthetic {tool_id} result. " + "x" * 6200}]
                    emit({"type": "tool_execution_end", "toolCallId": tool_id, "toolName": tool_name, "result": {"content": content}, "isError": failed, "durationMs": 6000 + index})
                    persist({"role": "toolResult", "toolCallId": tool_id, "toolName": tool_name, "content": content, "isError": failed, "durationMs": 6000 + index, "timestamp": int(time.time() * 1000)})
            if text != "widget-evidence-live":
                active = False
                emit({"type": "agent_settled", "aborted": False})
            continue
        if text == "inline-diffs":
            # Real edit/write wire shapes against fixture files: an edit, a write over
            # an existing file and a write that creates a file (empty previous content).
            (workspace / "smoke-edit.txt").write_text("alpha\nline two\n")
            (workspace / "smoke-over.txt").write_text("old content\n")
            (workspace / "smoke-new.txt").unlink(missing_ok=True)
            steps = (
                ("edit", {"path": str(workspace / "smoke-edit.txt"), "edits": [{"oldText": "alpha", "newText": "beta"}]},
                 {"diff": "-1 alpha\n+1 beta\n 2 line two"}, "alpha\nline two\n", "beta\nline two\n"),
                ("write", {"path": str(workspace / "smoke-over.txt"), "content": "new content\n"}, None, None, "new content\n"),
                ("write", {"path": str(workspace / "smoke-new.txt"), "content": "created from empty\n"}, None, None, "created from empty\n"),
            )
            for tool_name, args, details, _before, after in steps:
                tool_id = f"inline-{tool_name}-{uuid.uuid4()}"
                tool = {"type": "toolCall", "id": tool_id, "name": tool_name, "arguments": args}
                emit({"type": "message_update", "assistantMessageEvent": {"type": "toolcall_end", "contentIndex": 0, "toolCall": tool}})
                persist({"role": "assistant", "content": [tool], "timestamp": int(time.time() * 1000)})
                emit({"type": "tool_execution_start", "toolCallId": tool_id, "toolName": tool_name, "args": args})
                Path(args["path"]).write_text(after)
                content = [{"type": "text", "text": f"Synthetic {tool_name} result."}]
                result = {"content": content, **({"details": details} if details else {})}
                emit({"type": "tool_execution_end", "toolCallId": tool_id, "toolName": tool_name, "result": result, "isError": False, "durationMs": 40})
                persist({"role": "toolResult", "toolCallId": tool_id, "toolName": tool_name, "content": content,
                         **({"details": details} if details else {}), "isError": False, "durationMs": 40,
                         "timestamp": int(time.time() * 1000)})
            active = False
            emit({"type": "agent_settled", "aborted": False})
            continue
        if text.startswith("You are a dedicated Pivan widget-analysis session"):
            # The normal prompt was persisted above; capture only, never publish tickets.
            active = False
            emit({"type": "agent_settled", "aborted": False})
            continue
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
