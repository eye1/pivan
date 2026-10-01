#!/usr/bin/env python3
"""Disposable recovery story; only raw Pi/provider transport is substituted.

--prepare ROOT creates an isolated workspace/source with no Git remotes. Start its
single task through the normal dev-app Kanban UI. No operator turn is required.
Native executes ordinary checks without a launch contract and records explicit
worker reports; real helpers own checkpoint, terminal verification and finalization.
Capture stages wait for task-owned release files (180s maximum), never operator tasks. Never use a live workspace.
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


def prepare(root, *, pending_ci=False, explicit_phase=False, durable_evidence=False):
    spec = importlib.util.spec_from_file_location("continuation_fixture", Path(__file__).with_name("task_continue_rpc_driver.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.prepare(root)
    workspace = root / "workspace"
    task = Path((root / "task-path").read_text())
    (workspace / "AGENTS.md").write_text("# Disposable native-recovery smoke\nNo provider, remote Git or operator workspace access.\n")
    source = root / "source"
    source.mkdir()
    (source / "validate.sh").write_text("grep -qx pass check-state\n")
    (source / "smoke.sh").write_text("test -f validate.sh && grep -qx pass check-state\n")
    (source / "check-state").write_text("pass\n" if pending_ci or durable_evidence else "fail\n")
    for args in [("init", "-b", "main"), ("config", "user.name", "Fixture"), ("config", "user.email", "fixture@example.invalid"), ("add", "."), ("commit", "-m", "Required check fixture")]:
        git(source, *args)
    git(source, "update-ref", "refs/remotes/origin/main", "HEAD")
    if pending_ci:
        git(source, "checkout", "-b", "fixture-task")
        (root / "pending-ci-completion-smoke").touch()
    if explicit_phase or durable_evidence:
        sys.path.insert(0, str(REPO / "tools/pivan-harness/runtime/agent"))
        from kanban_transition import empty_metadata
        metadata = empty_metadata()
        metadata.update(modeType="Dispatcher-managed", autonomyLevel="A3", currentLane="Intake", returnCount=0,
                        hitlGates={"qaManualSmoke": False, "reviewPr": False, "deployRelease": False})
        metadata.update(schemaVersion=3, phaseDeclaredAt=None, substate="Ready",
                        localValidation={"version": 1, "legacyFailure": None, "requirements": [], "observations": []})
        (task / "kanban.json").write_text(json.dumps(metadata, indent=2) + "\n")
        (root / ("durable-evidence-smoke" if durable_evidence else "explicit-phase-smoke")).touch()
    (root / "bin/pi").unlink()
    (root / "bin/pi").symlink_to(Path(__file__).resolve())
    git(workspace, "add", ".")
    git(workspace, "commit", "-m", "Ordinary native lifecycle fixture without recovery contract")


def rpc():
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    assert (workspace / "AGENTS.md").read_text().startswith("# Disposable native-recovery smoke")
    root = workspace.parent
    task = Path((root / "task-path").read_text())
    assert task == workspace / "epics/E9999-fixture/T0999-continuation"
    source = root / "source"
    assert not git(source, "remote").stdout.strip()
    args = sys.argv[1:]
    # Normal Resume starts a clean RPC shell, then sends switch_session.
    session = Path(args[args.index("--session") + 1]) if "--session" in args else root / ("resume-shell-" + uuid.uuid4().hex + ".jsonl")
    session.parent.mkdir(parents=True, exist_ok=True)
    if not session.exists():
        append(session, {"type": "session", "version": 3, "id": str(uuid.uuid4()), "timestamp": datetime.now(timezone.utc).isoformat(), "cwd": str(workspace)})
    # Read-only model/auth discovery can open transport shells too. Retain them
    # separately; a task worker is recorded only after a real task prompt/owner ack.
    append(root / "rpc-shells.jsonl", {"pid": os.getpid(), "session": str(session), "task": str(task)})
    name = "Native recovery fixture"
    model = {"id": "smoke", "provider": "fixture", "name": "No provider", "contextWindow": 200000, "maxTokens": 4096, "reasoning": True, "input": ["text"], "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}}
    output = threading.Lock()
    running = threading.Event()
    worker_recorded = threading.Event()

    def emit(value):
        with output:
            print(json.dumps(value), flush=True)

    def cli(*args, required=True):
        environment = dict(os.environ)
        if (root / "durable-evidence-smoke").exists():
            environment.pop("PIVAN_TASK_START_CHANNEL", None)
        result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/cli.py"), "--workspace", str(workspace), *args], cwd=workspace, env=environment, capture_output=True, text=True, timeout=60)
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

    def capture_stage(name):
        (root / f"{name}-kanban.json").write_bytes((task / "kanban.json").read_bytes())
        (root / "stage.json").write_text(json.dumps({"stage": name, "pid": os.getpid(), "session": str(session)}))
        deadline = time.monotonic() + 180
        while not (root / f"release-{name}").exists():
            if time.monotonic() > deadline:
                raise RuntimeError(f"Capture stage {name} exceeded its bounded fixture wait")
            time.sleep(.1)

    def execute(message):
        try:
            emit({"type": "agent_start"})
            resumed_evidence = (root / "durable-evidence-smoke").exists() and (root / "evidence-first-complete.json").exists()
            assert str(task) in message or (resumed_evidence and message == "resume work")
            previous_rpc = json.loads((root / "evidence-original.json").read_text())["scheduler"]["piSession"] if resumed_evidence else None
            deadline = time.monotonic() + 15
            def acknowledged():
                scheduler = json.loads((task / "kanban.json").read_text())["scheduler"]
                return scheduler["runState"] == "running" and (not resumed_evidence or scheduler["piSession"] != previous_rpc)
            while not acknowledged():
                if time.monotonic() > deadline:
                    raise RuntimeError("Dispatcher startup not acknowledged")
                time.sleep(.05)
            if not worker_recorded.is_set():
                append(root / "workers.jsonl", {"pid": os.getpid(), "session": str(session), "task": str(task)})
                worker_recorded.set()
            cli("lock", str(task / ".lock"))
            checkpoint()
            aliases = workspace / "tmp/E9999/T0999/source-worktrees"
            aliases.mkdir(parents=True, exist_ok=True)
            if not (aliases / "fixture").exists():
                (aliases / "fixture").symlink_to(source)
            subprocess.run([sys.executable, str(REPO / "scripts/kanban_session_transition.py"), str(task), "--phase", "qa", "--repo", "fixture", "--base-branch", "main", "--feature-branch", "fixture-task", "--next-action", "Exercise ordinary checks", "--evidence", "Disposable source without remote access"], check=True, capture_output=True)
            if (root / "durable-evidence-smoke").exists():
                durable_evidence_story(root, task, source, session, cli, capture_stage)
                return
            if (root / "explicit-phase-smoke").exists():
                explicit_phase_story(root, task, source, session, cli, capture_stage)
                return
            if (root / "pending-ci-completion-smoke").exists():
                pending_ci_completion(root, task, source, session, cli, checkpoint)
                return
            before = json.loads((task / "kanban.json").read_text())
            assert not (task / "content/recovery-contract.json").exists()
            failed = cli("task-check", str(task), "--requirement", "final", "--kind", "final-validation", "--repository", "fixture", "--", "/bin/sh", "validate.sh", required=False)
            assert failed.returncode != 0 and json.loads(failed.stdout)["status"] == "evidence-recorded"
            checkpoint()
            assert json.loads((task / "kanban.json").read_text())["scheduler"]["runState"] == "running"
            assert "RESULT: safe-to-continue" in cli("kanban-terminal-state", "--soft-exit", str(task)).stdout
            capture_stage("repair-failed")
            (source / "check-state").write_text("pass\n")
            git(source, "add", ".")
            git(source, "commit", "-m", "Repair actual ordinary check")
            result = subprocess.run(["/bin/sh", "validate.sh"], cwd=source, capture_output=True)
            assert result.returncode == 0
            scratch = workspace / "tmp/E9999/T0999"
            log = scratch / "ordinary-final.log"
            log.write_bytes(result.stdout + result.stderr)
            report = scratch / "ordinary-report.json"
            report.write_text(json.dumps({"revision":git(source,"rev-parse","HEAD").stdout.strip(),"logPath":str(log),"outcome":"passed"}))
            recorded = cli("task-check", str(task), "--requirement", "final", "--report-file", str(report))
            assert json.loads(recorded.stdout)["receipt"]["provenance"] == "worker-report"
            checkpoint()
            capture_stage("final-smoke-pending")
            protected = (task / "kanban.json").read_bytes()
            changed = cli("task-check", str(task), "--requirement", "final", "--kind", "final-validation", "--repository", "fixture", "--", "/bin/sh", "smoke.sh", required=False)
            assert changed.returncode != 0 and json.loads(changed.stdout)["status"] == "rejected"
            assert (task / "kanban.json").read_bytes() == protected
            early_done = subprocess.run([sys.executable, str(REPO / "scripts/kanban_session_transition.py"), str(task), "--phase", "done", "--next-action", "Forbidden early close", "--evidence", "Fixture probes missing smoke rejection"], capture_output=True, text=True)
            assert early_done.returncode != 0 and "smoke" in early_done.stderr
            assert (task / "kanban.json").read_bytes() == protected
            append(root / "helpers.jsonl", {"command":"early-close","code":early_done.returncode,"stderr":early_done.stderr})
            capture_stage("protected-refusal")
            git(source, "commit", "--allow-empty", "-m", "Probe source freshness")
            stale = cli("kanban-terminal-state", "--soft-exit", str(task))
            assert "source revision advanced" in stale.stdout
            cli("task-check", str(task), "--requirement", "final")
            cli("task-check", str(task), "--requirement", "smoke", "--kind", "smoke", "--repository", "fixture", "--", "/bin/sh", "smoke.sh")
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
            (root / "recovery-complete.json").write_text(json.dumps({"pid": os.getpid(), "session": str(session), "sameRun": after["scheduler"]["runId"], "ordinaryNoContract": True, "checkpointWhileFailed": "passed", "workerReport": "explicit-provenance", "protectedRefusal": "byte-identical", "staleHead": "delivery-denied", "terminal": "close-eligible", "finalizer": "passed"}, indent=2))
        except Exception as error:
            append(root / "errors.jsonl", {"error": str(error)})
            emit({"type": "error", "message": str(error)})
        finally:
            running.clear()
            emit({"type": "agent_end", "messages": []})
            emit({"type": "agent_settled"})
            if (root / "phase-separation-complete.json").exists() or (root / "evidence-first-complete.json").exists():
                # Deliberate provider-free transport exit: native observes actual
                # disconnection; no normalized GUI facts or worker metadata fakes.
                time.sleep(.25)
                os._exit(0)

    for line in sys.stdin:
        request = json.loads(line)
        kind, data = request.get("type"), {}
        if kind in ("switch_session", "resume_session"):
            requested = Path(request["sessionPath"])
            expected = json.loads((task / "kanban.json").read_text())["scheduler"]["piSessionPath"]
            assert str(requested) == expected and requested.is_file()
            session = requested
            append(root / "session-switches.jsonl", {"pid": os.getpid(), "session": str(session), "command": kind})
            data = {"cancelled": False}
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


def explicit_phase_story(root, task, source, session, cli, capture_stage):
    def declare(phase, condition="working"):
        state = json.loads(cli("task-state", "read", str(task), "--json").stdout)
        candidate = task.parents[2] / "tmp/E9999/T0999/explicit-candidate.md"
        candidate.write_text(state["checklist"])
        cli("task-state", "checkpoint", str(task), "--expected", state["token"],
            "--content-file", str(candidate), "--phase", phase, "--condition", condition,
            "--reason", "Actual native fixture check failed; delivery remains gated" if condition == "blocked" else "Fixture working",
            "--next-action", "Finish isolated phase-separation story",
            "--evidence", "Real checkpoint through watcher; worker and local evidence preserved")
        return json.loads((task / "kanban.json").read_text())
    before = declare("qa")
    capture_stage("phase-working")
    failed = cli("task-check", str(task), "--requirement", "final", "--kind", "final-validation",
                 "--repository", "fixture", "--", "/bin/sh", "validate.sh", required=False)
    assert failed.returncode != 0 and json.loads(failed.stdout)["status"] == "evidence-recorded"
    blocked = declare("qa", "blocked")
    assert blocked["scheduler"] == before["scheduler"]
    assert blocked["currentLane"] == "QA" and blocked["substate"] == "Blocked"
    capture_stage("phase-blocked")
    implementation = declare("implementation")
    assert implementation["localValidation"] == blocked["localValidation"]
    (source / "check-state").write_text("pass\n")
    git(source, "add", ".")
    git(source, "commit", "-m", "Repair isolated phase fixture")
    cli("task-check", str(task), "--requirement", "final")
    cli("task-check", str(task), "--requirement", "smoke", "--kind", "smoke", "--repository", "fixture",
        "--", "/bin/sh", "smoke.sh")
    after = declare("qa")
    reaffirmed = declare("qa")
    assert after["transitions"] == reaffirmed["transitions"]
    for key in ("runId", "attempt", "piSession", "piSessionPath", "started"):
        assert before["scheduler"][key] == after["scheduler"][key]
    capture_stage("phase-return")
    (root / "phase-separation-complete.json").write_text(json.dumps({
        "pid": os.getpid(), "session": str(session), "runId": after["scheduler"]["runId"],
        "publicCheckpoint": True, "nativeFailedCheck": True, "phases": ["QA", "Coding", "QA"],
        "reaffirmation": "no invented transition", "nativeOwnership": "preserved",
        "next": "observe native transport exit and saved QA through app watcher/projection",
    }, indent=2))


def durable_evidence_story(root, task, source, session, cli, capture_stage):
    """Real scripts/app/watchers; no recovery channel in helper children."""
    if (root / "evidence-first-complete.json").exists():
        before = json.loads((root / "evidence-original.json").read_text())
        current = json.loads((task / "kanban.json").read_text())
        assert current["localValidation"] == before["localValidation"]
        assert current["scheduler"]["piSession"] != before["scheduler"]["piSession"]
        assert current["scheduler"]["piSessionPath"] == before["scheduler"]["piSessionPath"]
        assessment = json.loads(cli("task-evidence", "assess", str(task), "--json").stdout)
        assert not assessment["blocked"]
        capture_stage("evidence-resumed")
        (root / "evidence-resume-complete.json").write_text(json.dumps({"session": str(session), "assessment": assessment, "historicalJournal": "unchanged", "ordinaryResume": True}))
        return
    scratch = task.parents[2] / "tmp/E9999/T0999"
    log = scratch / "actual-shell.log"
    command = ["/bin/sh", "validate.sh"]
    with log.open("w") as output:
        subprocess.run(command, cwd=source, stdout=output, stderr=subprocess.STDOUT, check=True)
    report = scratch / "actual-report.json"
    report.write_text(json.dumps({"argv": command, "revision": git(source, "rev-parse", "HEAD").stdout.strip(), "logPath": str(log), "outcome": "passed"}))
    cli("task-evidence", "record", str(task), "--repository", "fixture", "--kind", "final-validation", "--report-file", str(report))
    cli("task-evidence", "run", str(task), "--repository", "fixture", "--kind", "smoke", "--", "/bin/sh", "smoke.sh")
    assessment = json.loads(cli("task-evidence", "assess", str(task), "--json").stdout)
    assert not assessment["blocked"]
    (root / "evidence-original.json").write_bytes((task / "kanban.json").read_bytes())
    capture_stage("evidence-passed")
    failed = cli("task-evidence", "run", str(task), "--repository", "fixture", "--kind", "smoke", "--", "/bin/sh", "-c", "exit 1", required=False)
    assert failed.returncode == 1
    assessment = json.loads(cli("task-evidence", "assess", str(task), "--json").stdout)
    assert [p["status"] for p in assessment["purposes"]] == ["passed", "failed"]
    capture_stage("evidence-failed")
    cli("task-evidence", "run", str(task), "--repository", "fixture", "--kind", "smoke", "--", "/bin/sh", "smoke.sh")
    (root / "evidence-original.json").write_bytes((task / "kanban.json").read_bytes())
    (root / "evidence-first-complete.json").write_text(json.dumps({"session": str(session), "reportWithoutChannel": True, "helperExecution": True, "smokeFailurePreservesFinal": True}))


def pending_ci_completion(root, task, source, session, cli, checkpoint):
    """Use native check receipts and canonical close; only hosted PR data is substituted."""
    cli("task-check", str(task), "--requirement", "final", "--kind", "final-validation",
        "--repository", "fixture", "--", "/bin/sh", "validate.sh")
    cli("task-check", str(task), "--requirement", "smoke", "--kind", "smoke",
        "--repository", "fixture", "--", "/bin/sh", "smoke.sh")
    before = json.loads((task / "kanban.json").read_text())
    assert before["schemaVersion"] == 2
    assert all(row["provenance"] == "native-execution" for row in before["localValidation"]["observations"])
    sha = git(source, "rev-parse", "HEAD").stdout.strip()
    url = "https://github.com/pivan-fixture/fixture/pull/322"
    pr_path = task.parents[2] / "tmp/E9999/T0999/pr-322.json"
    pr_path.write_text(json.dumps({
        "number": 322, "url": url, "state": "MERGED", "isDraft": False,
        "headRefName": "fixture-task", "headRefOid": sha, "baseRefName": "main",
        "mergedAt": datetime.now(timezone.utc).isoformat(), "mergeCommit": {"oid": sha},
        "body": f"## Release notes\n\nRelease notes: not required — disposable protocol fixture.\n\n## Pivan task\n\nChecklist: {task}/checklist.md\n",
        "statusCheckRollup": [{"name": "Harness tooling (Linux)", "workflowName": "CI", "status": "IN_PROGRESS", "conclusion": None}],
    }))
    evidence = f"PR #322 merged; local validation and final smoke passed through native task-check on {sha}."
    transition = [sys.executable, str(REPO / "scripts/kanban_session_transition.py"), str(task)]
    subprocess.run([*transition, "--phase", "review-pr", "--repo", "fixture",
                    "--pr-number", "322", "--pr-url", url, "--pr-state", "MERGED",
                    "--pr-ci", "registered async remote CI pending", "--pr-task-link", "T0999",
                    "--next-action", "Canonical close without hosted-CI waiting", "--evidence", evidence],
                   check=True, capture_output=True)
    cli("kanban-remote-ci", "register-pr-json", "--task", str(task), "--pr-json", str(pr_path), "--kind", "feature")
    terminal = cli("kanban-terminal-state", "--soft-exit", str(task), "--pr-json", str(pr_path))
    assert "RESULT: safe-to-continue" in terminal.stdout, terminal.stdout
    checkpoint(complete=True)
    subprocess.run([*transition, "--phase", "done", "--next-action", "Canonical close",
                    "--evidence", evidence], check=True, capture_output=True)
    terminal = cli("kanban-terminal-state", "--soft-exit", str(task), "--pr-json", str(pr_path))
    assert "RESULT: close-eligible" in terminal.stdout, terminal.stdout
    protected = {name: (task / name).read_bytes() for name in ["kanban.json", "checklist.md"]}
    refusal = cli("task-finalize", str(task), "--pr-json", str(pr_path), required=False)
    assert refusal.returncode != 0
    # Preflight may enroll base-CI evidence, but cannot close or publish completion.
    refused_metadata = json.loads((task / "kanban.json").read_text())
    original_metadata = json.loads(protected["kanban.json"])
    for field in ["currentLane", "substate", "scheduler", "localValidation"]:
        assert refused_metadata[field] == original_metadata[field], field
    assert (task / "checklist.md").read_bytes() == protected["checklist.md"]
    assert (task / ".lock").exists()
    channel = Path(os.environ["PIVAN_TASK_START_CHANNEL"])
    assert not (channel / "start-completion.json").exists()
    finalized = cli("task-finalize", str(task), "--close-authorized", "--pr-json", str(pr_path))
    assert "RESULT: finalized" in finalized.stdout and "Acknowledgment: published" in finalized.stdout
    after = json.loads((task / "kanban.json").read_text())
    assert after["currentLane"] == "Done" and after["substate"] == "Complete"
    assert not (task / ".lock").exists()
    for field in ["runId", "piSessionPath", "piSession"]:
        assert before["scheduler"][field] == after["scheduler"][field]
    channel = Path(os.environ["PIVAN_TASK_START_CHANNEL"])
    assert (channel / "start-completion.json").is_file()
    (root / "pending-ci-complete.json").write_text(json.dumps({
        "pid": os.getpid(), "session": str(session), "sameRun": after["scheduler"]["runId"],
        "task": str(task), "channel": str(channel), "nativeLocalEvidence": True,
        "pendingHostedCi": True, "unapprovedClose": "lifecycle unchanged refusal",
        "terminal": "close-eligible", "finalizer": "finalized", "acknowledgment": "published",
    }, indent=2))


if __name__ == "__main__":
    if len(sys.argv) in {3, 4} and sys.argv[1] == "--prepare":
        variant = sys.argv[3] if len(sys.argv) == 4 else None
        if variant not in {None, "--pending-ci", "--explicit-phase", "--durable-evidence"}:
            raise SystemExit("Only --pending-ci, --explicit-phase or --durable-evidence is supported after --prepare ROOT")
        prepare(Path(sys.argv[2]).resolve(), pending_ci=variant == "--pending-ci", explicit_phase=variant == "--explicit-phase", durable_evidence=variant == "--durable-evidence")
    elif "--version" in sys.argv: print("0.87.1")
    else: rpc()
