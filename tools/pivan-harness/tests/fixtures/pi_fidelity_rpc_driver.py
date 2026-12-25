#!/usr/bin/env python3
import json
from datetime import datetime, timezone
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
import uuid


TINY_PNG = ("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
TOOL_LINK_COMMANDS = (
    'mkdir -p "$PIVAN_TASK_SCRATCH" && printf \'first line\\nlast line\\n\' > "$PIVAN_TASK_SCRATCH/x.log"\n'
    'tail -n 1 "$PIVAN_TASK_SCRATCH/x.log"\n'
    '{ echo \'{"checked":true}\'; echo "CI wait started" >&2; }'
    ' > "$PIVAN_TASK_SCRATCH/ci-wait.progress.json" 2> "$PIVAN_TASK_SCRATCH/ci-wait.progress"\n'
    '{ echo "Merge preflight started" >&2; } 2> "$PIVAN_TASK_SCRATCH/checked-merge.stderr"',
    'n=$(wc -l < "$PIVAN_TASK_SCRATCH/x.log" | tr -d " ")\n'
    'cat > "$PIVAN_TASK_SCRATCH/report.json" <<EOF\n{"lines": $n, "log": "$PIVAN_TASK_SCRATCH/x.log"}\nEOF\n'
    'printf \'log=%s\\n\' "$PIVAN_TASK_SCRATCH/x.log"',
    'log="$PIVAN_TASK_SCRATCH/build.log"; { echo building; echo done; } > "$log" 2>&1; echo "exit=$? log=$log"',
    f'printf %s {TINY_PNG} | base64 --decode > "$PIVAN_TASK_SCRATCH/shot.png"\n'
    'ls "$PIVAN_TASK_SCRATCH/shot.png" "$PIVAN_TASK_SCRATCH/report.json"',
    'tail "$PIVAN_TASK_SCRATCH/missing.log" 2>/dev/null || echo "no missing.log yet"\n'
    'L=$(mktemp -u); tail "$L.log" 2>/dev/null; echo checked',
    'sleep 1; tail -n 2 "$PIVAN_TASK_SCRATCH/x.log"',
)


def run_tool_links(workspace, identity, emit, persist, settle):
    scratch = workspace / "scratch.noindex/E0001/T0001"
    task = workspace / "epics/E0001-fixture/T0001-tool-links"
    task.mkdir(parents=True, exist_ok=True)
    values = {"PIVAN_TASK_SCRATCH": str(scratch), "PIVAN_TASK_PATH": str(task),
              "PIVAN_WORKSPACE_ROOT": str(workspace)}
    gate = workspace / "release-tool-links"

    def step(index, command):
        call_id = f"tool-links-{index}-{uuid.uuid4()}"
        call = {"type": "toolCall", "id": call_id, "name": "bash", "arguments": {"command": command}}
        emit({"type": "message_update", "assistantMessageEvent": {"type": "toolcall_end", "contentIndex": 0, "toolCall": call}})
        persist({"role": "assistant", "content": [call], "timestamp": int(time.time() * 1000)})
        emit({"type": "tool_execution_start", "toolCallId": call_id, "toolName": "bash", "args": call["arguments"]})
        origin = {"schemaVersion": 1, "workspaceRoot": str(workspace), "cwd": str(workspace), "values": values,
                  "pathAliases": {}, "sessionId": identity, "toolCallId": call_id}
        emit({"type": "tool_execution_update", "toolCallId": call_id, "toolName": "bash", "args": call["arguments"],
              "partialResult": {"content": [], "details": {"pivanOrigin": origin, "pivanOriginOnly": True}}})
        if index == len(TOOL_LINK_COMMANDS) - 1:
            while not gate.exists():
                time.sleep(0.2)
            gate.unlink()
        result = subprocess.run(["/bin/bash", "-c", command], cwd=workspace, capture_output=True, text=True,
                                timeout=30, env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), **values})
        content = [{"type": "text", "text": (result.stdout + result.stderr) or "(no output)"}]
        details = {"pivanOrigin": origin}
        emit({"type": "tool_execution_end", "toolCallId": call_id, "toolName": "bash",
              "result": {"content": content, "details": details}, "isError": result.returncode != 0, "durationMs": 40})
        persist({"role": "toolResult", "toolCallId": call_id, "toolName": "bash", "content": content, "details": details,
                 "isError": result.returncode != 0, "durationMs": 40, "timestamp": int(time.time() * 1000)})

    for index, command in enumerate(TOOL_LINK_COMMANDS[:-1]):
        step(index, command)

    def finish():
        step(len(TOOL_LINK_COMMANDS) - 1, TOOL_LINK_COMMANDS[-1])
        settle()

    threading.Thread(target=finish, daemon=True).start()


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
    queue = None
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
            queue = None
        elif kind == "get_entries":
            data = {"entries": [json.loads(line) for line in session.read_text().splitlines()[1:]]}
        elif kind == "get_messages":
            data = {"messages": [entry["message"] for line in session.read_text().splitlines()[1:]
                                 if (entry := json.loads(line)).get("type") == "message"]}
        elif kind == "get_state":
            data = {"sessionId": identity, "sessionFile": str(session), "sessionName": name,
                    "isStreaming": active, "isCompacting": False,
                    "pendingMessageCount": sum(map(len, queue.values())) if queue else 0,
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
        elif kind == "clear_queue" and queue is not None:
            data = {mode: texts[:] for mode, texts in queue.items()}
            for texts in queue.values():
                texts.clear()
        elif kind == "prompt":
            text = request.get("message", "")
            route = request.get("streamingBehavior")
            if queue is not None and route in ("steer", "followUp"):
                queue["steering" if route == "steer" else "followUp"].append(text)
                emit({"type": "response", "command": kind, "id": request.get("id"), "success": True,
                      "data": {"disposition": "queued"}})
                emit({"type": "queue_update", **queue})
                if text.startswith("Disconnect with queue\n"):
                    return
                continue
            persist({"role": "user", "content": text, "timestamp": int(time.time() * 1000)})
            data = {"disposition": "handled" if text == "/handled" else "started"}
        emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
        if kind == "clear_queue" and queue is not None:
            emit({"type": "queue_update", **queue})
        if kind == "abort":
            queue = None
            active = False
            emit({"type": "agent_settled", "aborted": True})
        if kind != "prompt" or data["disposition"] == "handled":
            continue
        active = True
        emit({"type": "agent_start"})
        emit({"type": "turn_start"})
        if text == "queue-edit":
            queue = {"steering": [], "followUp": []}
            continue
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

            time.sleep(1)
            update("thinking_start")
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
            message["usage"] = {"output": 999, "input": 0}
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
        if text == "source-availability":
            result = subprocess.run(
                ["/bin/bash", "-c", 'echo "$PIVAN_SOURCE_AVAILABLE"'],
                cwd=workspace, capture_output=True, text=True, timeout=10,
            )
            value = result.stdout.strip()
            if result.returncode or value not in ("1", "0"):
                value = "unavailable"
            answer = f"Source availability from Bash: {value}"
            message = {"role": "assistant", "id": str(uuid.uuid4()), "timestamp": int(time.time() * 1000),
                       "content": [{"type": "text", "text": answer}], "stopReason": "stop",
                       "provider": "fixture", "model": "smoke"}
            emit({"type": "message_update", "message": message,
                  "assistantMessageEvent": {"type": "text_delta", "contentIndex": 0, "delta": answer}})
            emit({"type": "message_end", "message": message})
            persist(message)
            active = False
            emit({"type": "agent_settled", "aborted": False})
            continue
        if text == "tool-links":
            def settle():
                nonlocal active
                active = False
                emit({"type": "agent_settled", "aborted": False})

            run_tool_links(workspace, identity, emit, persist, settle)
            continue
        if text.startswith("You are a dedicated Pivan widget-analysis session"):
            active = False
            emit({"type": "agent_settled", "aborted": False})
            continue
        call_id = str(uuid.uuid4())
        call = {"type": "toolCall", "id": call_id, "name": "bash", "arguments": {"command": "echo offline-fixture"}}
        emit({"type": "message_update", "assistantMessageEvent": {"type": "toolcall_start", "contentIndex": 0, "id": call_id, "toolName": "bash"}})
        emit({"type": "message_update", "assistantMessageEvent": {"type": "toolcall_delta", "contentIndex": 0, "delta": json.dumps(call["arguments"])}})
        if text == "stream":
            continue
        emit({"type": "message_update", "assistantMessageEvent": {"type": "toolcall_end", "contentIndex": 0, "toolCall": call}})
        persist({"role": "assistant", "content": [call], "timestamp": int(time.time() * 1000)})
        emit({"type": "tool_execution_start", "toolCallId": call_id, "toolName": "bash", "args": call["arguments"]})
        if text == "hold":
            continue
        content = [{"type": "text", "text": "Offline fixture result; duration is synthetic."}]
        emit({"type": "tool_execution_end", "toolCallId": call_id, "toolName": "bash", "result": {"content": content}, "isError": False, "durationMs": 6000})
        persist({"role": "toolResult", "toolCallId": call_id, "toolName": "bash", "content": content, "isError": False, "durationMs": 6000, "timestamp": int(time.time() * 1000)})
        active = False
        emit({"type": "agent_settled", "aborted": False})


if __name__ == "__main__":
    main()
