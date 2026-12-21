#!/usr/bin/env python3
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime, timezone
from task_created_rpc_driver import prepare, REPO
from task_ready_fixture import finalize as ready_fixture

sys.path.insert(0, str(REPO / "tools/pivan-harness/tests/agent"))
from harness_kit import cli, git, task_metadata, write_raw

NAMES = ["first", "second", "end", "race", "manual", "blocked", "waiting", "partial", "unreleased", "uncertain", "ambiguous", "gated", "gate-held"]


def append(path, value):
    with path.open("a") as stream:
        stream.write(json.dumps(value) + "\n")


def successor_metadata(*, gated=False):
    value = task_metadata(
        classification={"workType": "test", "area": "successors"}, lastUpdated=None,
        hitlGates={"qaManualSmoke": gated, "reviewPr": gated, "deployRelease": gated},
        handoffNextAction="Saved fixture gates",
    )
    del value["createdWithPivanVersion"], value["plannerModel"]
    return value


def setup(root):
    prepare(root)
    workspace = root / "scenario/ws"
    for source in (REPO / "src-tauri/workspace-scaffold/.agents/prompts").glob("*.md"):
        shutil.copyfile(source, workspace / ".agents/prompts" / source.name)
    (root / "bin/pi").unlink()
    (root / "bin/pi").symlink_to(Path(__file__).resolve())
    epic = workspace / "epics/E9999-test-epic"
    tasks = []
    for index, name in enumerate(NAMES, 1):
        task = epic / f"T{index:04d}-{name}"
        ready_fixture(task)
        checklist = task / "checklist.md"
        checklist.write_text(checklist.read_text().replace("**Task creation state:**", f"**Created at:** {datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}\n**Task creation state:**") + "\n## Phases\n\n### Phase 1 — Isolated smoke\n\n- [ ] Verify fixture and register authorized successor, or record chain end.\n\n## Notes\n\nDisposable docs-only fixture.\n")
        tasks.append(str(task))
    for previous, following in [(1,2),(2,3),(4,5),(6,7),(8,9),(10,11),(12,13)]:
        task = Path(tasks[following-1])
        path = task / "checklist.md"
        path.write_text(path.read_text().replace("## Status: 🟡 Not started", f"## Status: 🟡 Not started\nBlocked by: E9999/T{previous:04d} — predecessor"))
    path = Path(tasks[6]) / "checklist.md"
    path.write_text(path.read_text().replace("**Epic:**", "Blocked by: E9999/T0999 — retained second blocker\n**Epic:**", 1))
    (root / "tasks.json").write_text(json.dumps(tasks))
    for task in tasks:
        cli(REPO / "tools/pivan-harness/cli.py", "--workspace", workspace, "sync-progress", epic.name,
            Path(task).name[:5], workspace=workspace, env=os.environ).check_returncode()
    write_raw(Path(tasks[12]) / "kanban.json", json.dumps(successor_metadata(gated=True)))
    git(workspace, "add", ".", env=os.environ)
    git(workspace, "commit", "-m", "Prepare disposable successor chain", env=os.environ)
    git(workspace, "push", "origin", "HEAD:main", env=os.environ)


def run():
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    assert (workspace / "AGENTS.md").read_text().startswith("# Disposable task-created smoke")
    root = workspace.parent.parent
    args = sys.argv[1:]
    session = Path(args[args.index("--session") + 1])
    session.parent.mkdir(parents=True, exist_ok=True)
    if not session.exists():
        append(session, {"type":"session", "version":3, "id":str(uuid.uuid4()), "timestamp":datetime.now(timezone.utc).isoformat(), "cwd":str(workspace)})
    append(root / "sessions.jsonl", {"session":str(session),"pid":os.getpid()})
    model = {"id":"smoke", "provider":"fixture", "name":"No provider", "contextWindow":200000, "maxTokens":4096, "reasoning":True, "input":["text"], "cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0}}
    name = "Successor smoke"
    thinking = "medium"
    in_place = (root / "in-place-selection-smoke").is_file()
    driver_models = ("smoke", "escalated", "lost-change", "lost-unchanged", "lost-unknown", "lost-think")
    drop_readback = False
    output = threading.Lock()
    running = threading.Event()
    def emit(value):
        with output: print(json.dumps(value), flush=True)
    def execute(message):
        try:
            emit({"type":"agent_start"})
            if in_place and message.startswith("[Pivan session delivery]\n"):
                append(root / "selection-deliveries.jsonl", {"session": str(session), "text": message})
                emit({"type":"message_start", "message":{"role":"user", "content":message}})
                emit({"type":"message_update", "assistantMessageEvent":{"type":"text_delta", "delta":"Fixture received the message."}})
                emit({"type":"message_end", "message":{"role":"assistant", "content":"Fixture received the message."}})
                return
            if (root / "chain-v2").exists():
                from task_chain_fixture import execute as execute_chain
                execute_chain(workspace, root, session, message)
                return
            task = Path(re.search(r"^Task path: (.+)$", message, re.M)[1])
            assert task.is_relative_to(workspace)
            append(root / "workers.jsonl", {"task":str(task),"session":str(session),"pid":os.getpid()})
            (root / (task.name[:5] + "-prompt.txt")).write_text(message)
            deadline = time.monotonic() + 10
            while json.loads((task / "kanban.json").read_text())["scheduler"]["runState"] != "running":
                if time.monotonic() > deadline: raise RuntimeError("dispatcher did not finish startup")
                time.sleep(.05)
            env = {**os.environ, "PIVAN_HARNESS_RUNTIME_ROOT":str(REPO / "tools/pivan-harness/runtime")}
            def cli(*arguments):
                result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/cli.py"), "--workspace", str(workspace), *arguments], cwd=workspace, env=env, text=True, capture_output=True, timeout=40)
                append(root / "helpers.jsonl", {"task":task.name[:5],"command":arguments[0],"code":result.returncode,"stdout":result.stdout,"stderr":result.stderr})
                if result.returncode: raise RuntimeError(f"{arguments[0]} failed; inspect helpers.jsonl")
            cli("lock", str(task / ".lock"))
            if task.name[:5] == "T0013":
                subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/runtime/agent/kanban_transition.py"), str(task), "--phase", "needs-operator", "--next-action", "QA/manual smoke and Review/PR confirmation required", "--evidence", "Saved successor HITL gates retained; fixture worker stopped without finalization"], env=env, check=True, capture_output=True)
                return
            checklist = task / "checklist.md"
            checklist.write_text(checklist.read_text().replace("🟡 Not started", "🟡 In progress").replace("- [ ]", "- [x]"))
            evidence = "PR: N/A — docs-only isolated fixture. Local validation passed; final smoke passed using fixture assertions; Screenshot: not applicable — protocol fixture. Release notes: not required — disposable fixture."
            result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/runtime/agent/kanban_transition.py"), str(task), "--phase", "done", "--next-action", "Canonical finalization", "--evidence", evidence], env=env, capture_output=True, text=True, timeout=20)
            if result.returncode: raise RuntimeError(result.stderr)
            if task.name[:5] == "T0008":
                (task.parent / "INDEX.md").write_text("# Broken fixture index\n")
            cli("task-finalize", str(task), "--close-authorized")
            if task.name[:5] == "T0004":
                deadline = time.monotonic() + 60
                while not (root / "release-race").exists():
                    if time.monotonic() > deadline: raise RuntimeError("manual race release timed out")
                    time.sleep(.05)
        except Exception as error:
            append(root / "fixture-errors.jsonl", {"error":str(error)})
            emit({"type":"error","message":str(error)})
        finally:
            running.clear()
            emit({"type":"agent_end","messages":[]})
            emit({"type":"agent_settled"})
    for line in sys.stdin:
        request = json.loads(line); kind = request.get("type"); data = {}
        if (root / "selection-smoke").exists():
            append(root / "rpc-order.jsonl", {"session": str(session), "command": kind, "provider": request.get("provider"), "modelId": request.get("modelId"), "level": request.get("level"), "id": request.get("id")})
        if kind == "set_session_name":
            if "T0011-ambiguous" in session.name:
                emit({"type":"response","command":kind,"id":request.get("id"),"success":False,"error":"Injected uncertain RPC startup"}); continue
            name = request["name"]
            append(session, {"type":"session_info","id":str(uuid.uuid4()),"parentId":None,"timestamp":datetime.now(timezone.utc).isoformat(),"name":name})
        if kind == "set_model" and (root / "selection-smoke").exists():
            if request.get("modelId") == "missing":
                emit({"type":"response", "command":kind, "id":request.get("id"), "success":False, "error":"synthetic unavailable model"}); continue
            requested = request["modelId"]
            if in_place and requested == "lost-unchanged":
                continue
            model = {**model, "id":requested, "provider":request["provider"]}
            if in_place and requested == "escalated" and (root / "hold-selection-ack").exists():
                from task_chain_fixture import wait_file
                (root / "selection-ack-held").touch()
                wait_file(root / "release-selection-ack")
            if in_place and requested in {"lost-change", "lost-unknown"}:
                drop_readback = requested == "lost-unknown"
                continue
        if kind == "set_thinking_level" and (root / "selection-smoke").exists():
            thinking = request["level"]
            if in_place and model["id"] == "lost-think":
                continue
        if kind == "get_state":
            if drop_readback and str(request.get("id")).startswith("pivan-task-selection-"):
                drop_readback = False
                continue
            data = {"sessionName":name,"sessionFile":str(session),"sessionId":session.stem,"isStreaming":running.is_set(),"isCompacting":False,"pendingMessageCount":0,"model":model,"thinkingLevel":thinking,"messageCount":0}
        elif kind == "get_available_models": data = {"models":[{**model,"id":item} for item in driver_models] if in_place else [model]}
        elif kind == "get_available_thinking_levels": data = {"levels":["off","medium"] if model["id"] == "nohigh" else ["off","medium","high"]}
        elif kind == "get_messages": data = {"messages":[]}
        elif kind == "get_commands": data = {"commands":[]}
        elif kind == "get_session_stats": data = {"cost":0,"tokens":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}}
        elif kind == "set_model": data = model
        emit({"type":"response","command":kind,"id":request.get("id"),"success":True,"data":data})
        if kind == "prompt":
            running.set(); threading.Thread(target=execute, args=(request.get("message", ""),), daemon=True).start()


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--prepare": setup(Path(sys.argv[2]).resolve())
    elif "--version" in sys.argv: print("0.85.1")
    else: run()
