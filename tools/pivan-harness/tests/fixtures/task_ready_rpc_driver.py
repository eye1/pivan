#!/usr/bin/env python3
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
from duty_session_rpc_driver import Session as DutySession, assistant_message
from task_created_rpc_driver import prepare, REPO
from task_ready_fixture import finalize

sys.path.insert(0, str(REPO / "tools/pivan-harness/tests/agent"))
from harness_kit import git


def append(path, value):
    with path.open("a") as stream:
        stream.write(json.dumps(value) + "\n")


def append_history(path, entry):
    try:
        lines = path.read_text().splitlines()
    except FileNotFoundError:
        lines = []
    previous = json.loads(lines[-1]) if lines else {}
    parent = None if previous.get("type") == "session" else previous.get("id")
    append(path, {**entry, "parentId": parent})


def persist_fixture(workspace):
    git(workspace, "add", "--", "epics", "README.md", env=os.environ)
    dirty = git(workspace, "diff", "--cached", "--quiet", check=False, env=os.environ)
    if dirty.returncode:
        git(workspace, "commit", "-m", "Persist isolated smoke state", env=os.environ)
        git(workspace, "push", "origin", "HEAD:main", env=os.environ)


def rough_idea(message):
    marker = "### Operator additions — rough idea from creation dialog\n\n"
    if marker in message:
        return message.split(marker, 1)[1].split("\n\nEnd of operator additions.", 1)[0]
    if "Operator's rough idea:\n" in message:
        return message.split("Operator's rough idea:\n", 1)[1].split("\n\n", 1)[0]
    return message


def create_tickets(workspace, root, message):
    enabled = "Autostart implementation — captured" in message
    idea = rough_idea(message)
    env = {**os.environ, "PIVAN_HARNESS_RUNTIME_ROOT": str(REPO / "tools/pivan-harness/runtime")}
    epic = "E9998-other-epic" if "changed-epic" in idea else "E9999-test-epic"
    if "Delegated creator smoke attached" in idea:
        epic = next((workspace / "epics").glob("E*-shaped-*")).name
    created = []
    for _ in range(2 if "multi" in idea else 1):
        persist_fixture(workspace)
        command = [sys.executable, str(REPO / "tools/pivan-harness/runtime/agent/rh-create-task-stub.py"), f"epics/{epic}", "ready-smoke", "--work-type", "  Fixture change  ", "--area", "Kanban & CI", "--title", "Ready smoke", "--json"]
        result = subprocess.run(command, cwd=workspace, env=env, capture_output=True, text=True, timeout=30)
        if result.returncode:
            (root / "producer-error.log").write_text(result.stdout + result.stderr)
            raise RuntimeError("publication failed; see producer-error.log")
        channel = Path(os.environ["PIVAN_TASK_CREATED_CHANNEL"])
        receipt = max((json.loads(path.read_text()) for path in channel.glob("receipt-*.json")),
                      key=lambda record: record["sequence"])
        task = workspace / receipt["taskPath"]
        checklist = task / "checklist.md"
        creator_metadata = [line for line in checklist.read_text().splitlines() if line.startswith(("**Created by:", "**Created at:"))]
        finalize(task)
        checklist.write_text(checklist.read_text().replace("**Task creation state:", "\n".join(creator_metadata) + "\n**Task creation state:", 1))
        if "loop-questionnaire" in idea and (root / "coordinator-loop-smoke").is_file():
            with checklist.open("a") as packet:
                packet.write("\n## Phases\n\n### Phase 1 — Isolated chain smoke\n\n- [ ] Verify disposable fixture behavior.\n")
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
        deadline = time.monotonic() + 30
        acknowledged = channel / "acknowledged"
        while not acknowledged.exists() or int(acknowledged.read_text()) < receipt["sequence"]:
            if time.monotonic() > deadline:
                raise RuntimeError("native publication acknowledgment deadline exceeded")
            time.sleep(0.1)
        created.append(task)
    for task in created:
        append(root / "creator-tickets.jsonl", {"taskPath": str(task), "autostart": enabled})
    return created


def questionnaire(*questions):
    block = {"type": "pivan-questionnaire", "title": "Clarify the fixture task", "questions": [
        {"id": key, "label": label, "prompt": prompt, "options": [{"value": "a", "label": option}]}
        for key, label, prompt, option in questions]}
    return f"```json\n{json.dumps(block)}\n```"


SCOPE = ("scope", "Scope", "Which scope should this cover?", "Minimal change")
COLOUR = ("colour", "Colour", "Which colour should the label use?", "Keep the current one")


def asked_first(root, session, message, emit):
    state = root / f"asked-{session.stem}.json"

    def ask(round_number, prompt, *questions):
        state.write_text(json.dumps({"round": round_number, "prompt": prompt}))
        reply = assistant_message(questionnaire(*questions))
        emit({"type": "message_start", "message": reply})
        emit({"type": "message_end", "message": reply})
        append_history(session, {"type": "message", "id": uuid.uuid4().hex, "message": reply})

    if state.exists():
        asked = json.loads(state.read_text())
        if asked["round"] == 1 and "Decision from duty session" in message:
            ask(2, asked["prompt"], COLOUR)
            return None
        state.unlink()
        return asked["prompt"]
    if "ask-first" in rough_idea(message):
        ask(1, message, SCOPE, COLOUR)
        return None
    return message


def creator_prompt(workspace, root, session, message, emit):
    checkpoint = root / "reattach-checkpoints.jsonl"
    previous = [json.loads(line) for line in checkpoint.read_text().splitlines()] if checkpoint.exists() else []
    if any(row["session"] == str(session) for row in previous):
        append(root / "reattached-turns.jsonl", {"session": str(session), "pid": os.getpid()})
        return
    if message == "settle-only":
        raise RuntimeError("no checkpoint for the resumed session")
    message = asked_first(root, session, message, emit)
    if message is None:
        return
    tasks = create_tickets(workspace, root, message)
    if "hold-before-idle" in rough_idea(message):
        append(checkpoint, {"session": str(session), "pid": os.getpid(),
                            "channel": os.environ["PIVAN_TASK_CREATED_CHANNEL"],
                            "tasks": [str(task) for task in tasks]})
        threading.Event().wait(180)
        raise RuntimeError("original creator was not stopped at the pre-idle checkpoint")


def saved_session_name(session):
    name = "Ready smoke"
    with session.open() as history:
        for row in history:
            entry = json.loads(row)
            if entry.get("type") == "session_info":
                name = entry["name"]
    return name


def run(prompt_handler=None):
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    assert (workspace / "AGENTS.md").read_text().startswith("# Disposable task-created smoke")
    root = workspace.parent.parent
    args = sys.argv[1:]
    session = Path(args[args.index("--session") + 1]) if "--session" in args else root / f"{uuid.uuid4()}.jsonl"
    session.parent.mkdir(parents=True, exist_ok=True)
    if not session.exists():
        append(session, {"type": "session", "version": 3, "id": str(uuid.uuid4()), "timestamp": datetime.now(timezone.utc).isoformat(), "cwd": str(workspace)})
    name = saved_session_name(session)
    model = {"id": "smoke", "provider": "fixture", "name": "No provider", "contextWindow": 200000, "maxTokens": 4096, "reasoning": True, "thinkingLevels": ["off", "medium", "high"], "input": ["text"], "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}}
    catalog = [model, {**model, "id": "worker", "name": "Implementation fixture", "thinkingLevels": ["off", "high", "adaptive"]}, {**model, "id": "unavailable", "name": "Failure fixture"}]
    thinking = "medium"
    output_lock = threading.Lock()
    running = threading.Event()
    watch_smoke = (root / "session-watch-smoke").is_file()
    steering = []
    followups = []
    queue_lock = threading.Lock()
    duty_session = None

    def emit(value):
        with output_lock:
            print(json.dumps(value), flush=True)

    def queue_update():
        emit({"type": "queue_update", "steering": list(steering), "followUp": list(followups)})

    def steer_during_hold():
        with queue_lock:
            if not steering:
                return False
            message = steering.pop(0)
            queue_update()
        emit({"type": "turn_start"})
        deliver(message)
        return True

    def record_user(message):
        user = {"role": "user", "content": [{"type": "text", "text": message}], "timestamp": int(time.time() * 1000)}
        emit({"type": "message_start", "message": user})
        append_history(session, {"type": "message", "id": uuid.uuid4().hex, "message": user})

    def deliver(message, initial_steer=None):
        nonlocal duty_session
        try:
            if watch_smoke or message.startswith("[Pivan session delivery]"):
                record_user(message)
                if initial_steer is not None:
                    record_user(initial_steer)
            if message.startswith("You are the duty session for"):
                duty_session = DutySession(workspace, session)
                duty_session.root = root
            if duty_session is not None:
                duty_session.report(duty_session.handle(message))
            elif prompt_handler is not None:
                prompt_handler(workspace, root, message, emit, session, model, thinking, steer_during_hold)
            elif "PIVAN_TASK_CREATED_CHANNEL" in os.environ:
                creator_prompt(workspace, root, session, message, emit)
            else:
                append(root / "implementation.jsonl", {"session": str(session), "prompt": message, "model": model["id"], "thinking": thinking})
        except Exception as error:
            append(root / "fixture-errors.jsonl", {"error": str(error)})
            emit({"type": "error", "message": str(error)})

    def prompt(message):
        emit({"type": "agent_start"})
        with queue_lock:
            initial_steer = steering.pop(0) if steering else None
            if initial_steer is not None:
                queue_update()
        while True:
            deliver(message, initial_steer)
            initial_steer = None
            with queue_lock:
                pending = steering or followups
                if not pending:
                    emit({"type": "agent_end", "messages": []})
                    running.clear()
                    emit({"type": "agent_settled"})
                    return
                message = pending.pop(0)
                queue_update()
            emit({"type": "turn_start"})

    for line in sys.stdin:
        request = json.loads(line)
        kind = request.get("type")
        data = {}
        append(root / "preferences.jsonl", {"session": str(session), "creator": "PIVAN_TASK_CREATED_CHANNEL" in os.environ, "command": kind, "model": model["id"], "thinking": thinking, "requestedModel": request.get("modelId")})
        if kind in ("new_session", "clone", "fork", "switch_session") and (root / "fail-next-identity").exists():
            (root / "fail-next-identity").unlink()
            emit({"type": "response", "command": kind, "id": request.get("id"), "success": False, "error": "Fixture refused identity change"})
            continue
        if kind == "set_model":
            if request["modelId"] == "unavailable":
                if (root / "delay-model-refusal").is_file():
                    time.sleep(8)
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
            append_history(session, {"type": "session_info", "id": str(uuid.uuid4()), "timestamp": datetime.now(timezone.utc).isoformat(), "name": name})
        elif kind in ("resume_session", "switch_session"):
            session = Path(request["sessionPath"])
            name = saved_session_name(session)
            data = {"sessionPath": str(session)}
        if kind == "get_state":
            with session.open() as history:
                session_id = json.loads(history.readline())["id"]
            with queue_lock:
                data = {"sessionName": name, "sessionFile": str(session), "sessionId": session_id,
                        "isStreaming": running.is_set(), "isCompacting": False, "pendingMessageCount": len(steering) + len(followups),
                        "model": model, "thinkingLevel": thinking, "messageCount": 0}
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
        with queue_lock:
            route = request.get("streamingBehavior")
            if watch_smoke and kind == "clear_queue":
                data = {"steering": list(steering), "followUp": list(followups)}
                steering.clear()
                followups.clear()
                queue_update()
            queues = watch_smoke or duty_session is not None
            if queues and (kind == "steer" or (kind == "prompt" and running.is_set() and route in {"steer", "followUp"})):
                pending, capture = (steering, "watch-steers.jsonl") if kind == "steer" or route == "steer" else (followups, "watch-followups.jsonl")
                message = request.get("message", "")
                pending.append(message)
                append(root / capture, {"session": str(session), "message": message})
                queue_update()
                data = {"disposition": "queued"}
            emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
            if kind == "prompt" and data.get("disposition") != "queued":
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
