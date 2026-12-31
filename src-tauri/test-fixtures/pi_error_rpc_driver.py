#!/usr/bin/env python3
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime, timezone

QUOTA = "You have hit your ChatGPT usage limit (plus plan). Try again in ~2624 min."
AUTH = "Provided authentication token is expired."
CONNECTION_FAILURES = {
    "claude-code": (
        "connection lost before a response (getaddrinfo ENOTFOUND api.anthropic.com)",
        "stream ended before message_stop (relay failure: read ECONNRESET, capture incomplete, native retries denied 2)",
    ),
    "openai": ("WebSocket error", "fetch failed: getaddrinfo ENOTFOUND chatgpt.com"),
}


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
    launcher = root / "bin/pi"
    launcher.write_text(
        f"#!/bin/sh\nexec {shlex.quote(sys.executable)} "
        f"{shlex.quote(str(Path(__file__).resolve()))} \"$@\"\n"
    )
    launcher.chmod(0o700)
    print(workspace)


def restore_fixture_model(model, entries):
    for entry in entries:
        if entry.get("type") == "model_change" and entry.get("provider") and entry.get("modelId"):
            model.update(provider=entry["provider"], id=entry["modelId"])
        message = entry.get("message", {})
        if message.get("role") == "assistant" and message.get("provider") and message.get("model"):
            model.update(provider=message["provider"], id=message["model"])


def rpc():
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    assert (workspace / "AGENTS.md").read_text().startswith("# Disposable Pi error smoke"), workspace
    root = workspace.parent
    args = sys.argv[1:]
    folder = Path.home() / ".pi/agent/sessions" / ("--" + str(workspace).lstrip("/").replace("/", "-") + "--")
    folder.mkdir(parents=True, exist_ok=True)
    session = Path(args[args.index("--session") + 1]) if "--session" in args else folder / (str(uuid.uuid4()) + ".jsonl")
    context_usage = (root / "context-usage-mode").exists()
    state = {"name": "Pi error fixture", "active": False, "compacting": False, "compactions": 0, "contextPct": 72}
    lock = threading.Lock()
    cancelled = threading.Event()
    answered = threading.Event()
    queue = {"steering": [], "followUp": []}
    model = {"id": "smoke", "provider": "fixture", "name": "Protocol fixture (no provider)", "contextWindow": 200000, "maxTokens": 4096, "reasoning": True, "input": ["text"], "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}}

    provider_path = root / "connection-provider"
    lookup_provider = provider_path.read_text().strip() if provider_path.is_file() else None
    if lookup_provider in CONNECTION_FAILURES:
        (root / "connection-lookup-fixture").touch()
        base_url = "process://claude-code" if lookup_provider == "claude-code" else "https://openai.t2087.invalid/v1"
        model.update(provider=lookup_provider, baseUrl=base_url)

    if context_usage:
        model["contextWindow"] = 500000

    leaf = None

    def persist(entry):
        nonlocal leaf
        entry = {"id": str(uuid.uuid4()), "parentId": leaf, "timestamp": datetime.now(timezone.utc).isoformat(), **entry}
        if entry["type"] != "session":
            leaf = entry["id"]
        with session.open("a") as file:
            file.write(json.dumps(entry) + "\n")

    if not session.exists():
        persist({"type": "session", "version": 3, "cwd": str(workspace)})
        persist({"type": "model_change", "provider": model["provider"], "modelId": model["id"]})
        persist({"type": "thinking_level_change", "thinkingLevel": "medium"})
    retained = [json.loads(line) for line in session.read_text().splitlines() if line]
    session_id = retained[0]["id"]
    restore_fixture_model(model, retained)
    for entry in retained:
        if entry.get("type") != "session":
            leaf = entry["id"]
        if entry.get("type") == "session_info":
            state["name"] = entry["name"]
    (root / "last-session-path").write_text(str(session))
    with (root / "processes.jsonl").open("a") as capture:
        guard_path = os.environ.get("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG")
        capture.write(json.dumps({"pid": os.getpid(), "sessionPath": str(session), "guardPath": guard_path, "startupGuard": json.loads(Path(guard_path).read_text()) if guard_path else None}) + "\n")

    def emit(event):
        with lock:
            print(json.dumps(event), flush=True)


    def assistant(error=None, *, text=None):
        if context_usage and not error:
            state["contextPct"] = 17
        message = {"role": "assistant", "content": [] if error else [{"type": "text", "text": text if text is not None else "Recovery succeeded; session is idle."}], "api": "openai-responses", "provider": model["provider"], "model": model["id"], "stopReason": "error" if error else "stop", "timestamp": time.time_ns() // 1000000, "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0, "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}}
        if text is not None:
            message["id"] = str(uuid.uuid4())
        if error:
            message["errorMessage"] = error
        emit({"type": "message_end", "message": message})
        persist({"type": "message", "message": message})
        emit({"type": "turn_end", "message": message, "toolResults": []})
        return message

    def compact(request):
        state["compacting"] = True
        emit({"type": "compaction_start", "reason": "manual"})
        mode_path = root / "compaction-mode"
        mode = mode_path.read_text().strip() if mode_path.exists() else "success"
        if mode == "hold":
            deadline = time.monotonic() + 120
            while not (root / "release-manual-compaction").exists() and time.monotonic() < deadline:
                if cancelled.wait(0.05):
                    break
            mode = "success" if (root / "release-manual-compaction").exists() else "cancel"
        result = {"summary": "Synthetic context summary", "firstKeptEntryId": "fixture-entry", "tokensBefore": 1000}
        end = {"type": "compaction_end", "reason": "manual", "aborted": mode == "cancel", "willRetry": False}
        if mode == "failure":
            end["errorMessage"] = "Synthetic compaction failure api_key=fixture-secret"
        elif mode != "cancel":
            end["result"] = result
            state["compactions"] += 1
            state["contextPct"] = None
        state["compacting"] = False
        emit(end)
        emit({"type": "response", "command": "compact", "id": request.get("id"),
              "success": mode not in {"failure", "cancel"},
              **({"data": result} if mode not in {"failure", "cancel"}
                 else {"error": "Compaction cancelled" if mode == "cancel" else end["errorMessage"]})})

    def emit_queue():
        emit({"type": "queue_update", "steering": list(queue["steering"]), "followUp": list(queue["followUp"])})

    def deliver(key):
        while queue[key]:
            text = queue[key].pop(0)
            emit_queue()
            user = {"role": "user", "content": text, "timestamp": time.time_ns() // 1000000}
            emit({"type": "message_start", "message": user})
            emit({"type": "message_end", "message": user})
            persist({"type": "message", "message": user})
            attempt = assistant()
            emit({"type": "agent_end", "messages": [attempt], "willRetry": False})

    def run_queue(message):
        user = {"role": "user", "content": message, "timestamp": time.time_ns() // 1000000}
        persist({"type": "message", "message": user})
        emit({"type": "agent_start"})
        emit({"type": "turn_start"})
        emit({"type": "message_update", "assistantMessageEvent": {"type": "text_delta", "contentIndex": 0, "delta": "Working through the long task. "}})
        emit({"type": "tool_execution_start", "toolCallId": "queue-tool", "toolName": "bash", "args": {"command": "sleep 1000"}})
        deadline = time.monotonic() + 300
        while not (root / "release-queue-run").exists() and not cancelled.is_set() and time.monotonic() < deadline:
            time.sleep(0.05)
        emit({"type": "tool_execution_end", "toolCallId": "queue-tool", "toolName": "bash", "result": {"content": [{"type": "text", "text": "done"}]}, "isError": False})
        deliver("steering")
        attempt = assistant()
        emit({"type": "agent_end", "messages": [attempt], "willRetry": False})
        deliver("followUp")
        state["active"] = False
        emit({"type": "agent_settled"})

    def interrupted_run(first, final):
        time.sleep(0.02)
        assistant(first)
        emit({"type": "auto_retry_start", "errorMessage": first, "attempt": 1, "maxAttempts": 3, "delayMs": 2000})
        time.sleep(0.02)
        attempt = assistant(final)
        emit({"type": "auto_retry_end", "success": False, "finalError": final})
        emit({"type": "agent_end", "messages": [attempt], "willRetry": False})
        state["active"] = False
        emit({"type": "agent_settled"})

    def drop_connection():
        interrupted_run(*CONNECTION_FAILURES["openai"])
        for _ in range(3):
            emit({"type": "pivan_connection_recovery_fixture_hint", "code": 0})

    def reply(text):
        attempt = assistant(text=text)
        emit({"type": "agent_end", "messages": [attempt], "willRetry": False})
        state["active"] = False
        emit({"type": "agent_settled"})

    def coordinate(command, task):
        task = workspace / task
        calls = (
            [("session-epic", task.parent.name.split("-")[0]), ("task-subscribe", str(task))]
            if command == "connection-watch"
            else [("task-message", str(task), "--role", "implementation", "--stdin")]
        )
        results = [
            subprocess.run(["pivan-harness", *call], cwd=workspace, input="Continue the delivery.\n",
                           capture_output=True, text=True, timeout=60)
            for call in calls
        ]
        reply("\n".join(result.stdout.strip() or result.stderr.strip() for result in results))

    def run(message):
        state["active"] = True
        if message == "queue-run":
            return run_queue(message)
        state["statistics"] = "statistics" in message
        user = {"role": "user", "content": message, "timestamp": time.time_ns() // 1000000}
        if "recovery-running" in message or "recovery-question" in message:
            emit({"type": "message_end", "message": user})
        persist({"type": "message", "message": user})
        emit({"type": "agent_start"})
        emit({"type": "turn_start"})
        if message.startswith("[Pivan session delivery]"):
            emit({"type": "message_start", "message": user})
            emit({"type": "message_end", "message": user})
            marker = root / "connection-delivery"
            if marker.exists():
                marker.unlink()
                drop_connection()
            else:
                reply("The fixture read the delivery.")
            return
        if message.startswith(("connection-watch ", "connection-tell ")):
            coordinate(*message.split(" ", 1))
            return
        if message in {
            "quick-reply-single", "Docker is running", "quick-replies", "quick-replies-backlog",
            "Shorten the section without removing examples", "Use different wording",
        }:
            text = "The fixture received the reply."
            if message == "quick-reply-single":
                block = {"type": "pivan-replies", "replies": ["Docker is running"]}
                text = f"Start Docker and tell me when it’s running.\n\n```json\n{json.dumps(block)}\n```"
            elif message.startswith("quick-replies"):
                block = {"type": "pivan-replies", "replies": [
                    "Shorten the section without removing examples",
                    "Remove the section and its examples",
                    "Keep the section and clarify the headings",
                    "Move the section to the end of the document",
                ]}
                text = f"How should I edit the section?\n\n```json\n{json.dumps(block)}\n```"
            attempt = assistant(text=text)
            if message == "quick-replies-backlog":
                paragraphs = [f"**Fixture update {index}.** The draft remains unchanged." for index in range(1, 41)]
                attempt = assistant(text="\n\n".join(paragraphs))
            emit({"type": "agent_end", "messages": [attempt], "willRetry": False})
            state["active"] = False
            emit({"type": "agent_settled"})
            return
        if message in {"questionnaire-backlog", "yes to all"}:
            text = "Done as you said.\n\n<!-- pivan-answered: scope, colours -->"
            if message == "questionnaire-backlog":
                options = [{"value": "yes", "label": "Yes"}, {"value": "no", "label": "No"}]
                block = {"type": "pivan-questionnaire", "title": "Epic colours and file-read lists", "questions": [
                    {"id": "scope", "label": "Scope", "prompt": "Share the epic colours?", "options": options},
                    {"id": "colours", "label": "Colours", "prompt": "Combine the file-read lists?", "options": options},
                ]}
                text = f"Two choices are open.\n\n```json\n{json.dumps(block)}\n```"
            attempt = assistant(text=text)
            if message == "questionnaire-backlog":
                paragraphs = [f"**Fixture update {index}.** The draft remains unchanged." for index in range(1, 41)]
                attempt = assistant(text="\n\n".join(paragraphs))
            emit({"type": "agent_end", "messages": [attempt], "willRetry": False})
            state["active"] = False
            emit({"type": "agent_settled"})
            return
        if message.startswith("Automatic connection recovery:"):
            if lookup_provider in CONNECTION_FAILURES:
                deadline = time.monotonic() + 90
                while not (root / f"connection-release-{lookup_provider}").is_file() and time.monotonic() < deadline:
                    if cancelled.wait(0.05):
                        break
            else:
                time.sleep(0.02)
            attempt = assistant("terminated: read ECONNRESET" if (root / "connection-auto-fail").exists() else None)
            emit({"type": "agent_end", "messages": [attempt], "willRetry": False})
            state["active"] = False
            emit({"type": "agent_settled"})
            return
        if message == "connection-lookup" and lookup_provider in CONNECTION_FAILURES:
            interrupted_run(*CONNECTION_FAILURES[lookup_provider])
            return
        if "Pivan Kanban task-run session" in message and (root / "connection-task-run").exists():
            deadline = time.monotonic() + 300
            while not (root / "release-connection-task-run").exists() and time.monotonic() < deadline:
                if cancelled.wait(0.05):
                    return
            drop_connection()
            return
        if message in {"connection-recovery", "connection-offline", "connection-stopped", "connection-question", "connection-healthy"}:
            time.sleep(0.02)
            if message == "connection-healthy":
                emit({"type": "pivan_connection_recovery_fixture_hint", "code": 0})
                attempt = assistant()
            else:
                attempt = assistant("terminated: read ECONNRESET")
            if message == "connection-question":
                emit({"type": "extension_ui_request", "id": "connection-question", "method": "confirm", "title": "Fixture approval required"})
                for _ in range(3):
                    emit({"type": "pivan_connection_recovery_fixture_hint", "code": 0})
                return
            emit({"type": "agent_end", "messages": [attempt], "willRetry": False})
            state["active"] = False
            emit({"type": "agent_settled", "aborted": message == "connection-stopped"})
            if message == "connection-offline":
                emit({"type": "pivan_connection_recovery_fixture_hint", "code": 2})
            for _ in range(3):
                emit({"type": "pivan_connection_recovery_fixture_hint", "code": 0})
            if message == "connection-offline":
                time.sleep(1)
                emit({"type": "pivan_connection_recovery_fixture_hint", "code": 1})
            return
        if "recovery-running" in message or "recovery-question" in message:
            sys.dont_write_bytecode = True
            from pi_recovery_rpc_fixture import run_recovery
            run_recovery(message, root, emit, persist, cancelled, answered, assistant)
            state["active"] = False
            emit({"type": "agent_settled"})
            return
        if message in {"measurement", "measurement-text", "measurement-short", "measurement-interrupt"}:
            sys.dont_write_bytecode = True
            from pi_measurement_rpc_fixture import run_measurement
            run_measurement(message, root, emit, persist, cancelled)
            state["active"] = False
            emit({"type": "agent_settled", "aborted": cancelled.is_set()})
            return
        if message.startswith("compaction-"):
            if message != "compaction-next":
                state["compacting"] = True
                emit({"type": "compaction_start", "reason": "overflow"})
                end = {"type": "compaction_end", "reason": "overflow", "aborted": message == "compaction-cancel", "willRetry": True}
                if message == "compaction-failure":
                    end["errorMessage"] = "Synthetic automatic compaction failure api_key=fixture-secret"
                elif message != "compaction-cancel":
                    end["result"] = {"summary": "Synthetic automatic context summary"}
                    state["compactions"] += 1
                    state["contextPct"] = None
                state["compacting"] = False
                emit(end)
                deadline = time.monotonic() + 120
                while not (root / "release-auto-compaction").exists() and time.monotonic() < deadline:
                    if cancelled.wait(0.05):
                        break
            attempt = assistant()
            emit({"type": "agent_end", "messages": [attempt], "willRetry": False})
            state["active"] = False
            emit({"type": "agent_settled"})
            return
        if message == "lifecycle":
            emit({"type": "message_update", "assistantMessageEvent": {"type": "text_delta", "delta": "Live lifecycle fixture is streaming."}})
            emit({"type": "tool_execution_start", "toolCallId": "fixture-tool", "toolName": "bash", "args": {"command": "fixture-only; no subprocess"}})
            emit({"type": "tool_execution_update", "toolCallId": "fixture-tool", "toolName": "bash", "args": {}, "partialResult": {"content": [{"type": "text", "text": "streamed fixture output"}]}})
            emit({"type": "tool_execution_end", "toolCallId": "fixture-tool", "toolName": "bash", "isError": False, "result": {"content": [{"type": "text", "text": "fixture complete"}]}})
        if message == "wasted-tools":
            cases = (
                ("bash", "ls missing/", "ls: missing/: No such file or directory\n\nCommand exited with code 1"),
                ("bash", "cat nope.txt", "cat: nope.txt: No such file or directory\n\nCommand exited with code 1"),
                ("edit", "edit a.ts", "Could not edit file: a.ts. Could not find the exact text in a.ts."),
                ("bash", "pivan-harness trace --bogus", "usage: pivan-harness trace [-h]\nerror: unrecognized arguments: --bogus"),
                ("bash", "echo 'oops", "bash: -c: line 1: unexpected EOF while looking for matching `'"),
                ("read", "read big.md", "Offset 900 is beyond end of file (40 lines total)"),
                ("bash", "sleep 999", "Command timed out after 120 seconds"),
                ("bash", "npm test", "FAIL src/a.test.ts\nCommand exited with code 1"),
                ("bash", "rg nomatch", "Command exited with code 1"),
                ("bash", "git diff --exit-code", "Command exited with code 1"),
                ("bash", "echo ok", "ok"),
            )
            for index, (name, command, text) in enumerate(cases):
                tool_id = f"wasted-tool-{index}"
                is_error = text != "ok"
                args = {"command": command} if name == "bash" else {"path": command}
                persist({"type": "message", "message": {"role": "assistant", "content": [{"type": "toolCall", "id": tool_id, "name": name, "arguments": args}]}})
                emit({"type": "tool_execution_start", "toolCallId": tool_id, "toolName": name, "args": args})
                content = [{"type": "text", "text": text}]
                emit({"type": "tool_execution_end", "toolCallId": tool_id, "toolName": name, "isError": is_error, "result": {"content": content}})
                persist({"type": "message", "message": {"role": "toolResult", "toolCallId": tool_id, "toolName": name, "isError": is_error, "content": content}})
            attempt = assistant()
            emit({"type": "agent_end", "messages": [attempt], "willRetry": False})
            state["active"] = False
            emit({"type": "agent_settled"})
            return
        if message == "diagnostics":
            denial = "Blocked by Pivan tool boundary: this tool call targets a broad or macOS app-data/privacy root (/fixture). Retry using an exact selected workspace, repository, or task-worktree path from task state, repos.json, or pivan-harness task-worktree output."
            credential = "Failure api_key=fake-secret; retry in 30 seconds.\nAuthorization: Bearer fake-bearer\nRetry using the selected repository."
            for index, text in enumerate((denial, credential)):
                tool_id = f"diagnostic-tool-{index}"
                args = {"command": "synthetic fixture; no subprocess"}
                persist({"type": "message", "message": {"role": "assistant", "content": [{"type": "toolCall", "id": tool_id, "name": "bash", "arguments": args}]}})
                emit({"type": "tool_execution_start", "toolCallId": tool_id, "toolName": "bash", "args": args})
                content = [{"type": "text", "text": text}]
                emit({"type": "tool_execution_end", "toolCallId": tool_id, "toolName": "bash", "isError": True, "result": {"content": content}})
                persist({"type": "message", "message": {"role": "toolResult", "toolCallId": tool_id, "toolName": "bash", "isError": True, "content": content}})
            deadline = time.monotonic() + 120
            while not (root / "release-diagnostics").exists() and time.monotonic() < deadline:
                if cancelled.wait(0.05):
                    break
            attempt = assistant(None if (root / "release-diagnostics").exists() else "Fixture diagnostic release timed out or aborted")
            emit({"type": "agent_end", "messages": [attempt], "willRetry": False})
            state["active"] = False
            emit({"type": "agent_settled"})
            return
        if message.startswith("Remote CI failure notification"):
            attempt = assistant()
            emit({"type": "agent_end", "messages": [attempt], "willRetry": False})
            state["active"] = False
            emit({"type": "agent_settled"})
            return
        error = QUOTA if message == "quota" else AUTH if message == "auth" else "Temporary provider refusal; retry scheduled"
        attempt = assistant(error)
        retry = message in {"retry", "lifecycle", "hold"}
        emit({"type": "agent_end", "messages": [attempt], "willRetry": retry})
        if retry:
            emit({"type": "auto_retry_start", "attempt": 1, "maxAttempts": 3, "delayMs": 2000, "errorMessage": error})
            deadline = time.monotonic() + 120
            while (message == "hold" or not (root / "release-retry").exists()) and time.monotonic() < deadline:
                if cancelled.wait(0.05):
                    break
            if cancelled.is_set():
                emit({"type": "auto_retry_end", "success": False, "attempt": 1, "finalError": "Fixture aborted"})
            elif not (root / "release-retry").exists():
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
        with (root / "requests.jsonl").open("a") as capture:
            capture.write(json.dumps({**request, "fixturePid": os.getpid(), "fixtureSession": str(session)}) + "\n")
        if kind == "prompt" and (root / "notification-disconnect").exists():
            os._exit(0)
        if kind == "prompt" and state["active"] and request.get("streamingBehavior") in ("steer", "followUp"):
            queue["steering" if request["streamingBehavior"] == "steer" else "followUp"].append(request.get("message", ""))
            emit_queue()
            emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": {"disposition": "queued"}})
            continue
        if kind == "clear_queue":
            cleared = {"steering": list(queue["steering"]), "followUp": list(queue["followUp"])}
            queue["steering"].clear()
            queue["followUp"].clear()
            emit_queue()
            emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": cleared})
            continue
        if kind == "prompt" and (state["active"] or (root / "notification-reject").exists()):
            emit({"type": "response", "command": kind, "id": request.get("id"), "success": False, "error": "Fixture already active"})
            continue
        if kind == "compact":
            cancelled.clear()
            threading.Thread(target=compact, args=(request,), daemon=True).start()
            continue
        if kind == "abort":
            cancelled.set()
        if kind == "extension_ui_response" and request.get("id") == "recovery-question":
            answered.set()
        data = {}
        if kind == "set_session_name":
            hold_name = root / "hold-session-name"
            deadline = time.monotonic() + 8
            while hold_name.exists() and time.monotonic() < deadline:
                time.sleep(0.05)
            if hold_name.exists():
                emit({"type": "response", "command": kind, "id": request.get("id"), "success": False, "error": "Fixture session name hold timed out"})
                continue
            state["name"] = request["name"]
            persist({"type": "session_info", "name": state["name"]})
        elif kind in ("new_session", "switch_session"):
            candidate = (folder / (str(uuid.uuid4()) + ".jsonl") if kind == "new_session"
                         else Path(request["sessionPath"]).resolve())
            candidate.relative_to(folder.resolve())
            if kind == "switch_session" and not candidate.is_file():
                emit({"type": "response", "command": kind, "id": request.get("id"), "success": False,
                      "error": "Fixture session unavailable"})
                continue
            session = candidate
            if kind == "new_session":
                persist({"type": "session", "version": 3, "cwd": str(workspace)})
            retained = [json.loads(line) for line in session.read_text().splitlines() if line]
            session_id = retained[0]["id"]
            restore_fixture_model(model, retained)
            state["name"] = "Pi error fixture"
            state["contextPct"] = 72
            for entry in retained:
                if entry.get("type") == "session_info":
                    state["name"] = entry["name"]
            (root / "last-session-path").write_text(str(session))
            data = {"cancelled": False}
        elif kind == "get_state":
            data = {"sessionName": state["name"], "sessionFile": str(session), "sessionId": session_id, "isStreaming": state["active"], "isCompacting": state["compacting"], "pendingMessageCount": len(queue["steering"]) + len(queue["followUp"]), "model": model, "thinkingLevel": "medium", "messageCount": 1}
        elif kind == "get_available_models":
            data = {"models": [model]}
        elif kind == "get_available_thinking_levels":
            data = {"levels": ["off", "medium", "high"]}
        elif kind == "get_entries":
            entries = [entry for entry in map(json.loads, session.read_text().splitlines()) if entry.get("type") != "session"]
            data = {"entries": entries, "leafId": entries[-1]["id"] if entries else None}
        elif kind == "get_fork_messages":
            data = {"messages": [
                {"entryId": entry["id"], "role": "user", "text": entry["message"]["content"]}
                for entry in map(json.loads, session.read_text().splitlines())
                if entry.get("type") == "message" and entry["message"]["role"] == "user"
            ]}
        elif kind == "fork":
            emit({"type": "response", "command": kind, "id": request.get("id"), "success": False,
                  "error": "Read-only tree fixture cannot fork"})
            continue
        elif kind == "get_messages":
            data = {"messages": [entry["message"] for entry in map(json.loads, session.read_text().splitlines()) if entry.get("type") == "message"]}
        elif kind == "get_commands":
            data = {"commands": []}
        elif kind == "get_session_stats":
            data = ({"sessionId": session_id, "sessionFile": str(session), "cost": 0.25,
                     "tokens": {"input": 10, "cacheRead": 20, "cacheWrite": 0, "output": 120}}
                    if state.get("statistics") else
                    {"cost": 0, "tokens": {"input": 0, "output": 0, "total": 0}})
        elif kind == "set_model":
            data = model
        if kind == "get_session_stats":
            data.update(sessionId=session_id, sessionFile=str(session), sessionCompactionCount=state["compactions"])
            if context_usage:
                mode_file = root / "context-read-mode"
                mode = mode_file.read_text().strip() if mode_file.exists() else "current"
                if mode == "failure":
                    emit({"type": "response", "command": kind, "id": request.get("id"),
                          "success": False, "error": "Synthetic context read unavailable"})
                    continue
                percent = None if mode == "null" else 0 if mode == "zero" else state["contextPct"]
                data["contextUsage"] = {"percent": percent, "tokens": None if percent is None else percent * 5000, "contextWindow": 500000}
        emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
        if kind == "prompt":
            cancelled.clear()
            answered.clear()
            state["active"] = True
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
