#!/usr/bin/env python3
"""Provider-free raw Pi RPC fixture for the saved operator-message indicator.

Only disposable, exactly marked workspaces are accepted. Stats deliberately omit
sessionUserMessageCount: the real native saved-file adapter must supply it.
Optional context-control.json enables authored T1515 aggregate/lifecycle scenarios.
"""
import json
import os
from pathlib import Path
import sys
import threading
import time
import uuid


def emit_bash_reads(workspace, persist, emit):
    """One exact native read plus one Bash chain reading a skill and two sources.

    The Bash result carries the delegate's additive estimated-read details, sized
    from these fixture files; the production delegate itself is covered offline.
    """
    files = {
        ".agents/skills/demo/SKILL.md": "# Demo skill\n" + "Guidance line.\n" * 160,
        "src/alpha.ts": "export const alpha = 1;\n" * 400,
        "src/beta.ts": "export const beta = 2;\n" * 300,
    }
    for relative, text in files.items():
        (workspace / relative).parent.mkdir(parents=True, exist_ok=True)
        (workspace / relative).write_text(text)

    def size(relative, first=None, last=None):
        lines = (workspace / relative).read_text().splitlines(keepends=True)
        chosen = lines if first is None else lines[first - 1:last]
        return {"bytes": len("".join(chosen).encode()), "lines": len(chosen)}

    read_id = str(uuid.uuid4())
    read_args = {"path": str(workspace / "src/alpha.ts")}
    returned = [{"type": "text", "text": (workspace / "src/alpha.ts").read_text()[:6000]}]
    persist({"type": "message", "message": {"role": "assistant", "content": [{"type": "toolCall", "id": read_id, "name": "read", "arguments": read_args}]}})
    emit({"type": "tool_execution_start", "toolCallId": read_id, "toolName": "read", "args": read_args})
    persist({"type": "message", "message": {"role": "toolResult", "toolCallId": read_id, "toolName": "read", "content": returned, "isError": False}})
    emit({"type": "tool_execution_end", "toolCallId": read_id, "toolName": "read", "result": {"content": returned}, "isError": False})

    bash_id = str(uuid.uuid4())
    command = (f"cd '{workspace}'; cat .agents/skills/demo/SKILL.md; "
               "sed -n 1,300p src/alpha.ts && cat src/beta.ts")
    reads = [
        {"path": str(workspace / ".agents/skills/demo/SKILL.md"), "command": "cat", "startLine": None, "endLine": None, **size(".agents/skills/demo/SKILL.md")},
        {"path": str(workspace / "src/alpha.ts"), "command": "sed", "startLine": 1, "endLine": 300, **size("src/alpha.ts", 1, 300)},
        {"path": str(workspace / "src/beta.ts"), "command": "cat", "startLine": None, "endLine": None, **size("src/beta.ts")},
    ]
    details = {"pivanInferredReads": {"schemaVersion": 1, "reads": reads}}
    output = [{"type": "text", "text": "(fixture output omitted)"}]
    persist({"type": "message", "message": {"role": "assistant", "content": [{"type": "toolCall", "id": bash_id, "name": "bash", "arguments": {"command": command}}]}})
    emit({"type": "tool_execution_start", "toolCallId": bash_id, "toolName": "bash", "args": {"command": command}})
    persist({"type": "message", "message": {"role": "toolResult", "toolCallId": bash_id, "toolName": "bash", "content": output, "details": details, "isError": False}})
    emit({"type": "tool_execution_end", "toolCallId": bash_id, "toolName": "bash", "result": {"content": output, "details": details}, "isError": False})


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

    emit_lock = threading.Lock()

    def emit(event):
        with emit_lock:
            print(json.dumps(event), flush=True)

    def settle_stale():
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline and not (workspace / 'context-release-stale').exists():
            time.sleep(0.05)
        emit({"type": "agent_settled"})

    if not session.exists():
        persist({"type": "session", "version": 3, "cwd": str(workspace)})
    name = "Operator count fixture"
    model = {"id": "smoke", "provider": "fixture", "name": "Offline fixture", "contextWindow": 200000}
    for line in sys.stdin:
        request = json.loads(line)
        kind = request.get("type")
        control_path = workspace / "context-control.json"
        context = json.loads(control_path.read_text()) if control_path.exists() else None
        if context is not None:
            with (workspace / "context-reads.jsonl").open("a") as log:
                log.write(json.dumps({"command": kind, "id": request.get("id"), "at": time.monotonic()}) + "\n")
            if kind == "get_messages" and context.get("mode") == "timeout":
                continue
            if kind == "get_messages" and context.get("mode") == "error":
                emit({"type": "response", "command": kind, "id": request.get("id"), "success": False, "error": "Synthetic context read failure"})
                continue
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
        if context is not None:
            if kind == "get_state":
                data["messageCount"] = len(entries())
            elif kind == "get_messages":
                messages = [{"role": "user", "content": "Synthetic context"}]
                if context.get("tokens", 50000) == 0:
                    messages = []
                elif not context.get("partial"):
                    messages.insert(0, {"role": "system", "content": "Synthetic instructions", "toolsAdded": []})
                data = {"messages": messages}
            elif kind == "get_session_stats":
                data["contextUsage"] = {"contextWindow": 200000, "tokens": context.get("tokens", 50000)}
        emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
        if kind == "prompt":
            text = request.get("message", "")
            content = [{"type": "image", "mimeType": "image/png", "data": "fixture-only"}] if text == "image-only" else text
            persist({"type": "message", "message": {"role": "user", "content": content, "timestamp": int(time.time() * 1000)}})
            emit({"type": "agent_start"})
            if text == "file-reads":
                # Raw live and persisted reads share real IDs/paths/returned bytes.
                # No normalized frontend facts or counter scalars are injected.
                for index, path in enumerate(["docs/read rows.md", str(workspace / "docs/read rows.md"), str(workspace / "other/read rows.md")]):
                    call_id = str(uuid.uuid4())
                    arguments = {"path": path}
                    returned = [{"type": "text", "text": "x" * (3000 if index < 2 else 6000)}]
                    persist({"type": "message", "message": {"role": "assistant", "content": [{"type": "toolCall", "id": call_id, "name": "read", "arguments": arguments}]}})
                    emit({"type": "tool_execution_start", "toolCallId": call_id, "toolName": "read", "args": arguments})
                    persist({"type": "message", "message": {"role": "toolResult", "toolCallId": call_id, "toolName": "read", "content": returned, "isError": False}})
                    emit({"type": "tool_execution_end", "toolCallId": call_id, "toolName": "read", "result": {"content": returned}, "isError": False})
            if text == "bash-reads":
                emit_bash_reads(workspace, persist, emit)
            if context is not None and text == "context-stale":
                emit({"type": "message_update", "assistantMessageEvent": {"type": "text_delta", "delta": "Synthetic activity"}})
                threading.Thread(target=settle_stale, daemon=True).start()
            else:
                if context is not None and text == "context-compaction":
                    emit({"type": "compaction_start", "reason": "manual"})
                    persist({"type": "compaction", "summary": "synthetic context compaction", "firstKeptEntryId": entries()[0]["id"], "tokensBefore": 50000})
                    emit({"type": "compaction_end", "reason": "manual", "result": {"summary": "synthetic context compaction"}, "aborted": False, "willRetry": False})
                emit({"type": "agent_settled"})


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError) as error:
        print(f"Error: operator-message fixture failed: {type(error).__name__}: {error}", file=sys.stderr, flush=True)
        raise
