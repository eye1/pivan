#!/usr/bin/env python3
"""Local app smoke transport: real publication, no tool/command evidence or LLM.

Prepare a NEW disposable root with --prepare ROOT; point dev Pi at bin/pi.
This fixture never creates receipts itself. Only the actual helper can do that.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid
from datetime import datetime, timezone

REPO = Path(__file__).resolve().parents[4]


def prepare(root):
    root.mkdir(parents=True, exist_ok=False)
    for key in ("PIVAN_WORKSPACE_ROOT", "PIVAN_HARNESS_RUNTIME_ROOT", "PIVAN_HARNESS_PYTHON"):
        os.environ.pop(key, None)
    sys.path.insert(0, str(REPO / "tools/pivan-harness/tests/agent"))
    from test_rh_create_task_stub import init_repo_with_remote
    (root / "scenario").mkdir()
    workspace, _remote = init_repo_with_remote(root / "scenario")
    (workspace / "AGENTS.md").write_text("# Disposable task-created smoke workspace\n")
    (workspace / ".agents/skills").mkdir(parents=True, exist_ok=True)
    # GUI prompt authority is compiled; compatible fixtures need no retired
    # scaffold prompt seed and must not restore a workspace override.
    for directory in ("home", "repositories", "worktrees", "bin", "screenshots"):
        (root / directory).mkdir()
    (root / "bin/pi").symlink_to(Path(__file__).resolve())
    print(workspace)


def receipts(root):
    home = Path(os.environ.get("PIVAN_TASK_CREATED_SMOKE_HOME", str(root / "home")))
    channels = home / "Library/Application Support/com.pivan.app/task-created-receipts"
    for context in channels.glob("*/context.json"):
        for path in context.parent.glob("receipt-*.json"):
            yield json.loads(context.read_text()), json.loads(path.read_text()), context.parent


def verify(root):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        found = list(receipts(root))
        if len(found) == 2 and all((directory / "acknowledged").exists() for _, _, directory in found):
            break
        time.sleep(0.1)
    assert {receipt["taskId"] for _, receipt, _ in found} == {"T0001", "T0002"}, found
    assert len({receipt["origin"] for _, receipt, _ in found}) == 2
    for context, receipt, directory in found:
        assert int((directory / "acknowledged").read_text()) == receipt["sequence"] == 1
        workspace = Path(context["workspaceRoot"])
        task = workspace / receipt["taskPath"]
        metadata = json.loads((task / "kanban.json").read_text())
        assert metadata["scheduler"] is None and metadata["ownerSession"] is None
        assert metadata["planningSessionCostUsd"] == 0
        # Publication/cost/artifact edits/Resume must not recreate certification.
        # The immutable receipt still refers to its original publication object.
        for name in ("terminal-evidence.json", "terminal-readiness.json"):
            assert not (task / name).exists()
            published = subprocess.run(["git", "ls-tree", "--name-only", receipt["commit"], "--",
                                        receipt["taskPath"] + "/" + name],
                                       cwd=workspace, capture_output=True, check=True).stdout
            assert published == b""
    print("PASS: native publication without certification, null scheduler/cost write, artifact updates and Resume replay")


def verify_pending(root, stage):
    home = Path(os.environ.get("PIVAN_TASK_CREATED_SMOKE_HOME", str(root / "home")))
    channels = home / "Library/Application Support/com.pivan.app/task-created-receipts"
    found = list(channels.glob("*/pending-smoke-result.json"))
    assert len(found) == 1, found
    retained = json.loads(found[0].read_text())
    channel = found[0].parent
    context = json.loads((channel / "context.json").read_text())
    workspace = Path(context["workspaceRoot"])
    assert (workspace / "AGENTS.md").read_text().startswith("# Disposable task-created smoke")
    task = workspace / retained["task_dir"]
    assert len(list(task.parent.glob("T*-smoke-created"))) == 1
    assert not [p for p in channel.glob("ready-*.json") if p.name != "ready-capability.json"]
    receipts = list(channel.glob("receipt-*.json"))
    if stage == "pending":
        assert not receipts
        remote = subprocess.run(["git", "rev-parse", "origin/main"], cwd=workspace,
                                text=True, capture_output=True, check=True).stdout.strip()
        assert remote != retained["commit"]
    else:
        assert stage == "published"
        assert len(receipts) == 1
        receipt = json.loads(receipts[0].read_text())
        assert receipt["eventId"] == receipt["commit"] == retained["commit"]
        acknowledged = channel / "acknowledged"
        deadline = time.monotonic() + 10
        while not acknowledged.exists() and time.monotonic() < deadline:
            time.sleep(0.1)  # Native acknowledgment arrives on the next bounded snapshot.
        assert acknowledged.exists(), "native acknowledgment did not arrive within 10 seconds"
        assert int(acknowledged.read_text()) == receipt["sequence"] == 1
        assert "Safe preparation before publication" in (task / "plan.md").read_text()
    print(f"PASS: {stage}; stable task/commit, no duplicate reservation or premature Start; actual helper/native receipt path")


def rpc():
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    assert (workspace / "AGENTS.md").read_text().startswith("# Disposable task-created smoke"), workspace
    args = sys.argv[1:]
    session = Path(args[args.index("--session") + 1]) if "--session" in args else workspace.parent / (str(uuid.uuid4()) + ".jsonl")
    name = "Create task smoke " + session.stem[-6:]
    if not session.exists():
        session.parent.mkdir(parents=True, exist_ok=True)
        now = datetime.now(timezone.utc).isoformat()
        entries = [{"type": "session", "version": 3, "id": str(uuid.uuid4()), "timestamp": now, "cwd": str(workspace)},
                   {"type": "session_info", "id": "smokename", "parentId": None, "timestamp": now, "name": name}]
        session.write_text("".join(json.dumps(entry) + "\n" for entry in entries))
    model = {"id": "smoke", "provider": "fixture", "name": "No LLM smoke driver", "contextWindow": 200000, "maxTokens": 4096, "reasoning": True, "input": ["text"], "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}}

    def emit(value):
        print(json.dumps(value), flush=True)

    for line in sys.stdin:
        request = json.loads(line)
        kind = request.get("type")
        data = {}
        if kind == "get_state":
            data = {"sessionName": name, "sessionFile": str(session), "sessionId": session.stem, "isStreaming": False, "model": model, "thinkingLevel": "medium", "messageCount": 0}
        elif kind == "get_available_models":
            data = {"models": [model]}
        elif kind == "get_available_thinking_levels":
            data = {"levels": ["off", "medium", "high"]}
        elif kind == "get_messages":
            data = {"messages": []}
        elif kind == "get_commands":
            data = {"commands": []}
        elif kind == "get_session_stats":
            data = {"cost": 0, "tokens": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}
        elif kind == "set_model":
            data = model
        emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
        if kind != "prompt":
            continue
        emit({"type": "agent_start"})
        channel = Path(os.environ["PIVAN_TASK_CREATED_CHANNEL"])
        existing = sorted(channel.glob("receipt-*.json"))
        message = request.get("message", "")
        if message in {"prepare-pending", "recover-publication"}:
            retained = json.loads((channel / "pending-smoke-result.json").read_text())
            task = workspace / retained["task_dir"]
            if message == "prepare-pending":
                for artifact in ("plan.md", "trace.md"):
                    path = task / artifact
                    path.write_text(path.read_text() + "\nSafe preparation before publication.\n")
                assert not list(channel.glob("receipt-*.json"))
                assert not list(channel.glob("ready-*.json"))
            else:
                hook = workspace / ".git/hooks/pre-push"
                assert hook.read_text() == "#!/bin/sh\\necho 'pending smoke refusal' >&2\\nexit 1\\n".replace("\\n", "\n")
                hook.unlink()  # Exact disposable fixture hook only.
                subprocess.run(["git", "push", "origin", retained["commit"] + ":main"], cwd=workspace,
                               check=True, capture_output=True)
                result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/runtime/agent/rh-create-task-stub.py"),
                                         "--reconcile", retained["publication"]["requestPath"], "--json"],
                                        cwd=workspace, env=os.environ.copy(), capture_output=True, text=True, timeout=30)
                (channel / "pending-recovery.log").write_text(result.stdout + result.stderr)
                assert result.returncode == 0, result.stderr
                assert json.loads(result.stdout)["commit"] == retained["commit"]
                assert "Safe preparation before publication" in (task / "plan.md").read_text()
                assert not list(channel.glob("ready-*.json"))
        elif message in {"finalize", "replay", "complete"}:
            receipt = json.loads(existing[-1].read_text())
            if message == "complete":
                task = workspace / receipt["taskPath"]
                checklist = task / "checklist.md"
                checklist.write_text(checklist.read_text().replace("creation state:** creating", "creation state:** finalized")
                                     .replace("## Status: 🟡 Not started", "## Status: 🟡 In progress"))
                env = {key: value for key, value in os.environ.items()
                       if key not in {"PIVAN_TASK_SUCCESSOR_CHANNEL", "PIVAN_TASK_START_CHANNEL", "PIVAN_TASK_PATH"}}
                result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/cli.py"),
                                         "--workspace", str(workspace), "task-finalize", str(task),
                                         "--close-authorized", "--judgment", "Accept disposable fixture work; no report certification"],
                                        cwd=workspace, env=env, capture_output=True, text=True, timeout=30)
                (channel / "completion.log").write_text(result.stdout + result.stderr)
                assert result.returncode == 0, result.stdout + result.stderr
                assert "## Status: ✅ Done" in checklist.read_text()
                metadata = json.loads((task / "kanban.json").read_text())
                assert metadata["currentLane"] == "Done" and metadata["scheduler"] is None
                for filename in ("terminal-evidence.json", "terminal-readiness.json"):
                    assert not (task / filename).exists()
            elif message == "finalize":
                task = workspace / receipt["taskPath"]
                for artifact in ("plan.md", "trace.md", "checklist.md", "friction.md", "tech-spec.md"):
                    path = task / artifact
                    original = path.read_text() if path.exists() else ""
                    path.write_text(original + "\nFinalized " + receipt["taskId"] + " via receipt smoke.\n")
                # Dev native sync is intentionally off. Persist fixture task
                # artifacts so the next publisher sees normal operational state.
                subprocess.run(["git", "add", "--", receipt["taskPath"]], cwd=workspace, check=True, capture_output=True)
                subprocess.run(["git", "commit", "-m", "Finalize disposable smoke artifacts"], cwd=workspace, check=True, capture_output=True)
                subprocess.run(["git", "push", "origin", "HEAD:main"], cwd=workspace, check=True, capture_output=True)
            else:
                os.utime(existing[-1], None)  # Redelivery trigger, not a forged/new receipt.
        else:
            # Persist the substituted provider's actual assistant identity before
            # invoking the real helper, exactly as Pi does before running tools.
            entries = [json.loads(line) for line in session.read_text().splitlines()]
            assistant_id = str(uuid.uuid4())
            with session.open("a") as history:
                history.write(json.dumps({"type": "message", "id": assistant_id,
                                          "parentId": entries[-1]["id"], "message": {
                                              "role": "assistant", "provider": model["provider"], "model": model["id"]}}) + "\n")
            env = os.environ.copy()
            env.pop("PIVAN_HARNESS_PYTHON", None)
            pending = "PENDING_PUBLICATION_SMOKE" in message
            if pending:
                hook = workspace / ".git/hooks/pre-push"
                assert not hook.exists()
                hook.write_text("#!/bin/sh\necho 'pending smoke refusal' >&2\nexit 1\n")
                hook.chmod(0o755)
            result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/runtime/agent/rh-create-task-stub.py"), "epics/E9999-test-epic", "smoke-created", "--title", "Receipt smoke task"] +
                                    (["--allow-pending", "--json"] if pending else []),
                                    cwd=workspace, env=env, capture_output=True, text=True, timeout=30)
            (channel / "producer.log").write_text(result.stdout + result.stderr)
            # Delivery is asynchronous; a later current model must not replace
            # the original publication-attempt observation in the task object.
            with session.open("a") as history:
                history.write(json.dumps({"type": "model_change", "id": str(uuid.uuid4()),
                                          "parentId": assistant_id, "provider": "fixture", "modelId": "later"}) + "\n")
            if pending:
                assert result.returncode == 2, result.stderr
                retained = json.loads(result.stdout)
                assert retained["publication"]["state"] == "pending"
                (channel / "pending-smoke-result.json").write_text(json.dumps(retained))
                assert not list(channel.glob("receipt-*.json"))
                assert not list(channel.glob("ready-*.json"))
            elif result.returncode:
                raise RuntimeError("Actual helper failed; see origin producer.log")
        # Deliberately no Bash/tool events, task path, or helper output on RPC.
        emit({"type": "agent_end", "messages": []})
        emit({"type": "agent_settled"})


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--prepare":
        prepare(Path(sys.argv[2]).resolve())
    elif len(sys.argv) == 3 and sys.argv[1] == "--verify":
        verify(Path(sys.argv[2]).resolve())
    elif len(sys.argv) == 4 and sys.argv[1] == "--verify-pending":
        verify_pending(Path(sys.argv[2]).resolve(), sys.argv[3])
    elif len(sys.argv) == 4 and sys.argv[1] == "--session-path":
        matches = [context["sessionPath"] for context, receipt, _ in receipts(Path(sys.argv[2]).resolve()) if receipt["taskId"] == sys.argv[3]]
        assert len(matches) == 1, matches
        print(matches[0])
    elif "--version" in sys.argv:
        print("0.85.0")
    else:
        rpc()
