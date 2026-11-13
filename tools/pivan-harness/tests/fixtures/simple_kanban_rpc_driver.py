#!/usr/bin/env python3
"""Provider-free transport for the disposable T1131 old-flow smoke only."""
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime, timezone

REPO = Path(__file__).resolve().parents[4]
MARKER = "# Disposable simple Kanban rollback smoke\n"


def append(path, value):
    with path.open("a") as stream:
        stream.write(json.dumps(value) + "\n")


def run():
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve(strict=True)
    assert (workspace / "AGENTS.md").read_text() == MARKER
    root = workspace.parent.parent
    task = workspace / "epics/E9999-test-epic/T0001-simple-flow"
    # Older Pi exports task tool context through its extension, not process env.
    # Model-list probes have no task prompt and are not counted as task workers.
    session = Path(sys.argv[sys.argv.index("--session") + 1]) if "--session" in sys.argv else root / "model-probe.jsonl"
    now = datetime.now(timezone.utc).isoformat()
    if not session.exists():
        append(session, {"type": "session", "version": 3, "id": str(uuid.uuid4()), "timestamp": now, "cwd": str(workspace)})
    name = "Simple rollback fixture"
    model = {"id": "smoke", "provider": "fixture", "name": "No provider", "contextWindow": 200000, "maxTokens": 4096, "reasoning": True, "input": ["text"], "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}}
    running = threading.Event()

    def emit(value):
        print(json.dumps(value), flush=True)

    def helper(*args):
        result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/cli.py"), *args], capture_output=True, text=True, timeout=45)
        append(root / "helpers.jsonl", {"argv": args, "code": result.returncode, "stdout": result.stdout, "stderr": result.stderr})
        if result.returncode:
            raise RuntimeError(f"Fixture helper {args[0]} failed")
        return result.stdout

    def declare(phase, action):
        checklist = task / "checklist.md"
        text = checklist.read_text().replace("🟡 Not started", "🟡 In progress")
        result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/runtime/agent/kanban_transition.py"), str(task), "--phase", phase, "--next-action", action, "--evidence", "Disposable source fixture; no provider or production action."], capture_output=True, text=True, timeout=30)
        append(root / "helpers.jsonl", {"argv": ["transition", phase], "code": result.returncode, "stdout": result.stdout, "stderr": result.stderr})
        if result.returncode:
            raise RuntimeError("Fixture transition failed")
        checklist.write_text(text)
        helper("checklist", "verify", str(checklist))

    def execute(message):
        try:
            if str(task) not in message:
                previous = [json.loads(line) for line in (root / "workers.jsonl").read_text().splitlines()]
                saved = json.loads((task / "kanban.json").read_text())
                assert message == "Continue from where you left off.", "Only the exact Kanban continuation input is accepted"
                assert previous[0]["session"] == str(session) == saved["scheduler"]["piSessionPath"]
            append(root / "workers.jsonl", {"pid": os.getpid(), "session": str(session), "task": str(task)})
            emit({"type": "agent_start"})
            deadline = time.monotonic() + 30
            while json.loads((task / "kanban.json").read_text())["scheduler"]["runState"] != "running":
                if time.monotonic() >= deadline:
                    raise RuntimeError("Start persistence did not finish")
                time.sleep(.05)
            if not (root / "first-start").exists():
                declare("qa", "Inspect the explicit QA lane.")
                (root / "first-start").touch()
                # Stay alive until the controller explicitly closes this owned worker.
                return
            declare("qa", "Reaffirm QA after exact-file Resume.")
            (root / "resumed").touch()
            deadline = time.monotonic() + 90
            while not (root / "finish").exists():
                if time.monotonic() >= deadline:
                    raise RuntimeError("Controller did not inspect resumed QA")
                time.sleep(.05)
            declare("review-pr", "Complete the isolated docs fixture; PR: N/A — disposable docs fixture.")
            checklist = task / "checklist.md"
            text = checklist.read_text().replace("- [ ] Verify the isolated fixture.", "- [x] Verify the isolated fixture.")
            checklist.write_text(text)
            helper("sync-progress", "E9999-test-epic", "T0001")
            declare("done", "Run the authorized fixture finalizer; PR: N/A — disposable docs fixture.")
            metadata_path = task / "kanban.json"
            metadata = json.loads(metadata_path.read_text())
            metadata["handoffEvidence"] = "PR: N/A — disposable docs fixture. Local validation passed; final smoke passed for this isolated fixture. Screenshot: not applicable — text-only fixture bookkeeping. Release notes: not required — isolated fixture."
            metadata["scheduler"]["lastOutcome"] = metadata["handoffEvidence"]
            metadata_path.write_text(json.dumps(metadata, indent=2) + "\n")
            if (root / "attributed-completion").exists():
                # Deliberately adverse disposable inputs, never live task/provider facts.
                checklist.write_text(checklist.read_text().replace("- [x] Verify the isolated fixture.", "- [ ] Verify the isolated fixture."))
                metadata["scheduler"]["runState"] = "failed"
                # This provider-free driver reports zero usage in get_session_stats.
                # Bind that actual fixture fact before snapshotting, so the independent
                # async telemetry write (None -> 0) is not mistaken for finalizer damage.
                metadata["scheduler"]["sessionCostUsd"] = 0
                metadata["scheduler"]["lastOutcome"] = "Disposable worker failed; no passing result claimed."
                metadata["handoffEvidence"] = "Local validation failed; review remains pending."
                metadata["handoffNextAction"] = "Retain and investigate the open fixture PR; completion does not deliver it."
                metadata["repositories"] = [{"name": "fixture", "baseBranch": "main", "featureBranch": "fixture", "deployTarget": None,
                    "pullRequests": [{"number": 1, "url": "https://github.com/disposable/fixture/pull/1", "state": "OPEN", "ci": "failed", "taskLink": None}]}]
                metadata_path.write_text(json.dumps(metadata, indent=2) + "\n")
                (root / "completion-before.json").write_text(json.dumps(metadata, indent=2) + "\n")
                for filename in ("terminal-readiness.json", "terminal-evidence.json"):
                    (task / filename).write_bytes(b'{"malformed optional report":\n')
            helper("task-finalize", str(task), "--close-authorized", "--judgment", "Disposable accepted lifecycle; retain independent failure and delivery obligations.")
            (root / "finished").touch()
            running.clear()
            emit({"type": "agent_end", "messages": []})
            emit({"type": "agent_settled"})
        except Exception as error:
            append(root / "errors.jsonl", {"error": str(error)})
            running.clear()
            emit({"type": "error", "error": str(error)})

    for line in sys.stdin:
        request = json.loads(line)
        kind = request.get("type")
        if kind == "prompt":
            # Capture actual app dispatch at the substituted provider boundary;
            # do not reconstruct a renderer string or execute prompt instructions.
            append(root / "dispatched-prompts.jsonl", {"session": str(session), "requestId": request.get("id"), "message": request.get("message", "")})
        data = {}
        if kind == "set_session_name":
            name = request["name"]
            append(session, {"type": "session_info", "id": str(uuid.uuid4()), "parentId": None, "timestamp": now, "name": name})
        elif kind == "get_state":
            data = {"sessionName": name, "sessionFile": str(session), "sessionId": session.stem, "isStreaming": running.is_set(), "model": model, "thinkingLevel": "medium", "messageCount": 0}
        elif kind == "get_available_models": data = {"models": [model]}
        elif kind == "get_available_thinking_levels": data = {"levels": ["off", "medium", "high"]}
        elif kind == "get_messages": data = {"messages": []}
        elif kind == "get_commands": data = {"commands": []}
        elif kind == "get_session_stats": data = {"cost": 0, "tokens": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}
        if kind == "prompt" and (root / "start-lifecycle").exists():
            # Idle-model Start smoke: never edit a checklist or run task helpers.
            # Match Pi's preflight response semantics while real native/workflow IO runs.
            candidates = [candidate for candidate in (workspace / "epics/E9999-test-epic").glob("T*-*") if str(candidate) in request.get("message", "")]
            assert len(candidates) == 1, "Expected exact disposable task prompt"
            task = candidates[0]
            mode = (root / "lifecycle-scenario").read_text().strip()
            if mode == "rejected":
                emit({"type": "response", "command": kind, "id": request.get("id"), "success": False, "error": "Fixture preflight rejection"})
                continue
            if mode == "bookkeeping-failure":
                trace = task / "trace.md"
                trace.rename(task / "retained-trace.md")
                trace.mkdir()  # Real read failure after acceptance/promotion, not mocked app state.
            append(root / "workers.jsonl", {"pid": os.getpid(), "session": str(session), "task": str(task), "mode": mode, "checklistWrites": 0})
            running.set()
            emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
            emit({"type": "agent_start"})
            continue
        emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
        if kind == "prompt":
            if running.is_set(): raise RuntimeError("Duplicate fixture prompt")
            running.set()
            threading.Thread(target=execute, args=(request.get("message", ""),), daemon=True).start()


if __name__ == "__main__":
    if "--version" in sys.argv: print("0.87.1")
    else: run()
