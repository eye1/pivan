#!/usr/bin/env python3
"""Disposable recovery story; only raw Pi/provider transport is substituted.

--prepare ROOT creates an isolated workspace/source with no Git remotes. Start its
single task through the normal dev-app Kanban UI. No operator turn is required.
Native executes checks, records receipts and applies recovery; real helpers own
checkpoint, terminal verification and finalization. Never use a live workspace.
"""
import hashlib
import importlib.util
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


def append(path, value):
    with path.open("a") as stream:
        stream.write(json.dumps(value) + "\n")


def git(repo, *args):
    return subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, text=True)


def prepare(root):
    spec = importlib.util.spec_from_file_location("continuation_fixture", Path(__file__).with_name("task_continue_rpc_driver.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.prepare(root)
    workspace = root / "workspace"
    task = Path((root / "task-path").read_text())
    (workspace / "AGENTS.md").write_text("# Disposable native-recovery smoke\nNo provider, remote Git or operator workspace access.\n")
    (task / "content").mkdir()
    (task / "content/recovery-contract.json").write_text(json.dumps({"schemaVersion": 1, "requirements": [
        {"id": "final", "kind": "final-validation", "repository": "fixture", "argv": ["/bin/sh", "validate.sh"]},
        {"id": "smoke", "kind": "smoke", "repository": "fixture", "argv": ["/bin/sh", "smoke.sh"]},
    ]}))
    source = root / "source"
    source.mkdir()
    (source / "validate.sh").write_text("grep -qx pass check-state\n")
    (source / "smoke.sh").write_text("test -f validate.sh && grep -qx pass check-state\n")
    (source / "check-state").write_text("fail\n")
    for args in [("init", "-b", "main"), ("config", "user.name", "Fixture"), ("config", "user.email", "fixture@example.invalid"), ("add", "."), ("commit", "-m", "Required check fixture")]:
        git(source, *args)
    (root / "bin/pi").unlink()
    (root / "bin/pi").symlink_to(Path(__file__).resolve())
    git(workspace, "add", ".")
    git(workspace, "commit", "-m", "Native recovery contract")


def rpc():
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    assert (workspace / "AGENTS.md").read_text().startswith("# Disposable native-recovery smoke")
    root = workspace.parent
    task = Path((root / "task-path").read_text())
    assert task == workspace / "epics/E9999-fixture/T0999-continuation"
    source = root / "source"
    assert not git(source, "remote").stdout.strip()
    args = sys.argv[1:]
    session = Path(args[args.index("--session") + 1])
    session.parent.mkdir(parents=True, exist_ok=True)
    if not session.exists():
        append(session, {"type": "session", "version": 3, "id": str(uuid.uuid4()), "timestamp": datetime.now(timezone.utc).isoformat(), "cwd": str(workspace)})
    append(root / "workers.jsonl", {"pid": os.getpid(), "session": str(session), "task": str(task)})
    name = "Native recovery fixture"
    model = {"id": "smoke", "provider": "fixture", "name": "No provider", "contextWindow": 200000, "maxTokens": 4096, "reasoning": True, "input": ["text"], "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}}
    output = threading.Lock()
    running = threading.Event()

    def emit(value):
        with output:
            print(json.dumps(value), flush=True)

    def cli(*args, required=True):
        result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/cli.py"), "--workspace", str(workspace), *args], cwd=workspace, capture_output=True, text=True, timeout=60)
        append(root / "helpers.jsonl", {"command": args[0], "code": result.returncode, "stdout": result.stdout, "stderr": result.stderr})
        if required and result.returncode:
            raise RuntimeError(f"{args[0]} failed; inspect fixture helper log")
        return result

    def checkpoint(*, required=True, complete=False):
        checklist = task / "checklist.md"
        candidate = workspace / "tmp/E9999/T0999/checklist-candidate.md"
        candidate.parent.mkdir(parents=True, exist_ok=True)
        text = checklist.read_text().replace("🟡 Not started", "🟡 In progress")
        if complete:
            text = text.replace("- [ ]", "- [x]")
        candidate.write_text(text)
        metadata = json.loads((task / "kanban.json").read_text())
        return cli("checklist", "update", str(checklist), "--content-file", str(candidate),
                   "--expected-sha256", hashlib.sha256(checklist.read_bytes()).hexdigest(),
                   "--expected-kanban-sha256", hashlib.sha256((task / "kanban.json").read_bytes()).hexdigest(),
                   "--run-id", metadata["scheduler"]["runId"], "--phase", "review-pr" if complete else "qa",
                   "--next-action", "Finish disposable evidence story", "--evidence", "Native recovery checkpoint; actual required checks passed" if complete else "Initial fixture checkpoint", required=required)

    def execute(message):
        try:
            emit({"type": "agent_start"})
            assert f"Task path: {task}" in message
            deadline = time.monotonic() + 15
            while json.loads((task / "kanban.json").read_text())["scheduler"]["runState"] != "running":
                if time.monotonic() > deadline:
                    raise RuntimeError("Dispatcher startup not acknowledged")
                time.sleep(.05)
            checkpoint()
            aliases = workspace / "tmp/E9999/T0999/source-worktrees"
            aliases.mkdir(parents=True)
            (aliases / "fixture").symlink_to(source)
            before = json.loads((task / "kanban.json").read_text())
            failed = cli("task-check", str(task), "--requirement", "final", required=False)
            assert failed.returncode != 0 and json.loads(failed.stdout)["status"] == "evidence-recorded"
            refusal = checkpoint(required=False)
            assert refusal.returncode != 0 and "cannot start/resume/settle" in refusal.stderr
            (source / "check-state").write_text("pass\n")
            git(source, "add", ".")
            git(source, "commit", "-m", "Repair actual required check")
            cli("task-check", str(task), "--requirement", "final")
            cli("task-check", str(task), "--requirement", "smoke")
            git(source, "commit", "--allow-empty", "-m", "Probe receipt revision freshness")
            recover_args = ("task-recover", str(task), "--phase", "review-pr", "--next-action", "Finish fixture", "--evidence", "Native required final validation and smoke passed; no new authority")
            protected = (task / "kanban.json").read_bytes()
            stale = cli(*recover_args, required=False)
            assert stale.returncode != 0 and json.loads(stale.stdout)["status"] == "rejected"
            assert (task / "kanban.json").read_bytes() == protected
            cli("task-check", str(task), "--requirement", "final")
            cli("task-check", str(task), "--requirement", "smoke")
            cli(*recover_args)
            after = json.loads((task / "kanban.json").read_text())
            for field in ("runId", "attempt", "piSession", "piSessionPath", "started"):
                assert before["scheduler"][field] == after["scheduler"][field], field
            checkpoint(complete=True)
            evidence = "Local validation passed; smoke passed through actual native receipts, helper checkpoint and protected stale-head rejection. Screenshot: not applicable — non-visual native authority fixture. Release notes: not required — disposable smoke fixture. No PR applies."
            cli("trace", "append", str(task / "trace.md"), "--bullet", evidence)
            subprocess.run([sys.executable, str(REPO / "scripts/kanban_session_transition.py"), str(task), "--phase", "done", "--next-action", "Finalize disposable fixture", "--evidence", evidence], check=True, capture_output=True)
            terminal = cli("kanban-terminal-state", "--soft-exit", str(task))
            assert "RESULT: close-eligible" in terminal.stdout
            cli("task-finalize", str(task), "--close-authorized")
            (root / "recovery-complete.json").write_text(json.dumps({"pid": os.getpid(), "session": str(session), "sameRun": after["scheduler"]["runId"], "nativeRecovery": "applied", "checkpoint": "passed", "staleHead": "rejected-byte-identical", "terminal": "close-eligible", "finalizer": "passed"}, indent=2))
        except Exception as error:
            append(root / "errors.jsonl", {"error": str(error)})
            emit({"type": "error", "message": str(error)})
        finally:
            running.clear()
            emit({"type": "agent_end", "messages": []})
            emit({"type": "agent_settled"})

    for line in sys.stdin:
        request = json.loads(line)
        kind, data = request.get("type"), {}
        if kind == "set_session_name":
            name = request["name"]
        if kind == "get_state":
            data = {"sessionName": name, "sessionFile": str(session), "sessionId": session.stem, "isStreaming": running.is_set(), "model": model, "thinkingLevel": "medium", "messageCount": 0}
        elif kind == "get_available_models": data = {"models": [model]}
        elif kind == "get_available_thinking_levels": data = {"levels": ["off", "medium", "high"]}
        elif kind == "get_messages": data = {"messages": []}
        elif kind == "get_commands": data = {"commands": []}
        elif kind == "get_session_stats": data = {"cost": 0, "tokens": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}
        elif kind == "set_model": data = model
        emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
        if kind == "prompt":
            running.set()
            threading.Thread(target=execute, args=(request.get("message", ""),), daemon=True).start()


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--prepare": prepare(Path(sys.argv[2]).resolve())
    elif "--version" in sys.argv: print("0.87.1")
    else: rpc()
