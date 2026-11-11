#!/usr/bin/env python3
"""Disposable real-app Start → explicit QA → close/Resume → normal fixture finalization.

Only Pi/provider transport is substituted. This does not certify live GitHub,
installed runtime adoption or production task closure. No operator workspace is used.
"""
import argparse
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import time
from datetime import datetime, timezone

REPO = Path(__file__).resolve().parent.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scratch", type=Path, required=True)
    parser.add_argument("--task-path", type=Path, help="managed task identity; --scratch must be its canonical root")
    parser.add_argument("--instance", required=True)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--bridge-port", type=int, required=True)
    parser.add_argument("--start-lifecycle", action="store_true", help="prove confirmed canonical lifecycle and Active badge with no model checklist writes")
    parser.add_argument("--structured", action="store_true", help="explicitly activate source structured evidence before disposable finalization")
    parser.add_argument("--retention", action="store_true", help="also prove protected capacity rejection and owned-claim rollback using disposable legacy records")
    parser.add_argument("--attributed", action="store_true", help="accept fixture completion with failed worker, open PR, unfinished work and malformed optional reports")
    parser.add_argument("--continuation", action="store_true", help="explicitly start a failed/blocked fixture, then Resume with changed saved gates and preserved failure")
    parser.add_argument("--mechanical-readiness", action="store_true", help="inspect an incomplete packet through public CLI/app operations and Start with missing trace")
    args = parser.parse_args()
    if args.attributed and args.structured:
        parser.error("Choose attributed malformed-report or structured-report smoke, not both")
    root = args.scratch.resolve()
    evidence = None
    disposable = None
    if args.task_path:
        sys.path.insert(0, str(REPO / "tools/pivan-harness/runtime/agent"))
        from task_scratch import task_scratch_path
        assert root == task_scratch_path(args.task_path), "Use the canonical task scratch root"
        disposable = task_scratch_path(args.task_path, category="disposable", create=True)
        root = disposable / f"{args.instance}-fixture"
        evidence = task_scratch_path(args.task_path, category="evidence", create=True)
    assert not root.exists(), "Use a fresh task-scratch child"
    sys.path.insert(0, str(REPO / "tools/pivan-harness/tests/fixtures"))
    from task_created_rpc_driver import prepare
    from task_ready_fixture import finalize
    from simple_kanban_rpc_driver import MARKER
    prepare(root)
    if args.attributed:
        (root / "attributed-completion").touch()
    workspace = root / "scenario/ws"
    (workspace / "AGENTS.md").write_text(MARKER)
    # GUI prompts are compiled; disposable workspaces need no prompt seeds.
    task = finalize(workspace / "epics/E9999-test-epic/T0001-simple-flow")
    newer = finalize(workspace / "epics/E9999-test-epic/T0002-current-record")
    historical = [finalize(workspace / f"epics/E9999-test-epic/T000{version + 1}-completed-schema{version}") for version in (2, 3)]
    conflicting = finalize(workspace / "epics/E9999-test-epic/T0005-conflicting-completion")
    malformed = finalize(workspace / "epics/E9999-test-epic/T0006-malformed-record")
    lifecycle_tasks = []
    if args.start_lifecycle:
        (root / "start-lifecycle").touch()
        (root / "lifecycle-scenario").write_text("idle")
        lifecycle_tasks = [finalize(workspace / f"epics/E9999-test-epic/T000{number}-{slug}") for number, slug in ((7, "rejected-start"), (8, "bookkeeping-failure"), (9, "passive-actions"))]
    for fixture_task in (task, newer, *historical, conflicting, malformed, *lifecycle_tasks):
        checklist = fixture_task / "checklist.md"
        checklist.write_text(checklist.read_text().replace("**Task creation state:**", f"**Created at:** {datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}\n**Task creation state:**") + "\n## Phases\n\n### Phase 1 — Isolated smoke\n\n- [ ] Verify the isolated fixture.\n\n")
    # ready_fixture appends rows with blank separators; normalize this generated
    # two-task table before the native index mirror sees it (not a product repair).
    index = task.parent / "INDEX.md"
    index.write_text(index.read_text().replace("\n\n| T", "\n| T"))
    # Representative opaque current fields must survive even though this runtime cannot execute them.
    advanced = runpy.run_path(str(REPO / "scripts/tests/test_kanban_session_transition.py"))["canonical_kanban"]()
    advanced.update(schemaVersion=3, phaseDeclaredAt=None,
                    localValidation={"version": 2, "legacyFailure": None, "requirements": [], "observations": []},
                    hitlGates={"qaManualSmoke": True, "reviewPr": True, "deployRelease": True},
                    currentLane="QA", substate="Blocked", retainedFutureField={"keep": True})
    advanced["scheduler"].pop("deadline", None)
    advanced["scheduler"]["taskPath"] = str(newer)
    (newer / "kanban.json").write_text(json.dumps(advanced, indent=2) + "\n")
    original = (newer / "kanban.json").read_bytes()
    if args.continuation:
        failed = runpy.run_path(str(REPO / "scripts/tests/test_kanban_session_transition.py"))["canonical_kanban"]()
        failed.update(currentLane="QA", substate="Validation failed")
        failed["scheduler"].pop("deadline", None)
        failed["scheduler"]["taskPath"] = str(task)
        failed["scheduler"].update(runState="failed", attempt=9, runId="retained-failed-run", piSession=None, piSessionPath=None, lastOutcome="Original assertion failed")
        failed["guardrails"] = [{"label": "Local test", "status": "failed", "checked": False, "group": None, "evidence": "original-red.log", "reason": "assertion", "command": "fixture test"}]
        (task / "kanban.json").write_text(json.dumps(failed) + "\n")
        checklist = task / "checklist.md"
        checklist.write_text(checklist.read_text().replace("🟡 Not started", "🔴 Blocked"))
        (root / "original-red.log").write_text("Original assertion failed; never rewritten by continuation.\n")
    historical_bytes = {}
    for version, fixture_task in zip((2, 3), historical):
        record = {**advanced, "schemaVersion": version, "currentLane": "Done", "substate": "Complete",
                  "ownerSession": None, "scheduler": {"runState": "succeeded"},
                  "repositories": [{"name": "pivan", "baseBranch": "main", "featureBranch": "retained-history",
                                    "pullRequests": [{"number": 352, "url": "https://github.com/eye1/pivan/pull/352", "state": "MERGED", "ci": "passed", "future": True}]}]}
        checklist = fixture_task / "checklist.md"
        checklist.write_text(checklist.read_text().replace("🟡 Not started", "✅ Done").replace("- [ ] Verify", "- [x] Verify"))
        (fixture_task / "kanban.json").write_text(json.dumps(record, indent=2) + "\n")
        (fixture_task / "state").mkdir()
        (fixture_task / "state/journal.json").write_text('{"opaque":"journal retained"}\n')
        (fixture_task / "state/closure.json").write_text('{"opaque":"receipt retained"}\n')
        for path in fixture_task.rglob("*"):
            if path.is_file(): historical_bytes[path] = path.read_bytes()
    checklist = conflicting / "checklist.md"
    checklist.write_text(checklist.read_text().replace("🟡 Not started", "✅ Done"))
    conflict_record = {**advanced, "currentLane": "Done", "substate": "Complete", "scheduler": {"runState": "running"}}
    (conflicting / "kanban.json").write_text(json.dumps(conflict_record) + "\n")
    (malformed / "kanban.json").write_text('{"schemaVersion":3,malformed\n')
    for fixture_task in (conflicting, malformed):
        for path in fixture_task.rglob("*"):
            if path.is_file(): historical_bytes[path] = path.read_bytes()
    for command in (["git", "add", "."], ["git", "commit", "-m", "Prepare isolated rollback smoke"]):
        subprocess.run(command, cwd=workspace, capture_output=True, check=True)
    if args.mechanical_readiness:
        # Publication above remains real. Drop only disposable editorial inputs;
        # readiness must neither rewrite them nor turn gaps into launch authority.
        before_digest = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/cli.py"), "--workspace", str(workspace), "task-ready", str(task), "--verify-only", str(workspace)], capture_output=True, text=True, check=True, timeout=30).stdout.strip()
        for name in ("plan.md", "trace.md", "tech-spec.md"):
            (task / name).unlink(missing_ok=True)
        checklist = task / "checklist.md"
        checklist.write_text(checklist.read_text().replace("not applicable — isolated docs fixture", "required").replace("## Goal\n", "## Goal\n\n[Advisory missing artifact](missing.md)\n"))
        index_before = index.read_bytes()
        index.unlink()
        snapshot = {str(p): p.read_bytes() for p in workspace.rglob("*") if p.is_file() and ".git" not in p.parts}
        observations = []
        for operation in ("task.ready-verify", "task.ready-inspect"):
            request = {"version": 1, "id": "disposable-mechanical-readiness", "operation": operation, "workspace": str(workspace), "payload": {"taskPath": str(task)}}
            result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/cli.py"), "app"], input=json.dumps(request), capture_output=True, text=True, check=True, timeout=30)
            response = json.loads(result.stdout)
            assert response["ok"] and response["effects"] == []
            assert response["result"] == ({"digest": before_digest} if operation.endswith("verify") else {"ready": True})
            observations.append(response)
        assert snapshot == {str(p): p.read_bytes() for p in workspace.rglob("*") if p.is_file() and ".git" not in p.parts}
        (root / "mechanical-readiness.json").write_text(json.dumps({"observations": observations, "bytesPreserved": True, "optionalInputsAbsent": True}, indent=2) + "\n")
    env = {**os.environ, "PIVAN_DEV_BRIDGE_PORT": str(args.bridge_port)}
    env.pop("BASH_ENV", None)
    env.pop("ENV", None)
    run = (disposable or root) / args.instance
    screenshots = (evidence / "screenshots" / args.instance) if evidence else root / "screenshots"
    screenshots.mkdir(parents=True, exist_ok=True)

    def bridge(*command):
        # Card tooltips are operator copy, not task identity. Keep these fixture
        # selectors independent of wording via the explicit task attribute.
        command = tuple(arg.replace('.kanban-card-main[title*=', '.kanban-card-main[data-task-id=') for arg in command)
        result = subprocess.run([str(REPO / "scripts/dev_bridge.sh"), *command], env=env, capture_output=True, text=True, timeout=45)
        with (root / "bridge.jsonl").open("a") as log:
            log.write(json.dumps({"command": command, "code": result.returncode, "stdout": result.stdout, "stderr": result.stderr}) + "\n")
        if result.returncode:
            raise RuntimeError(f"Bridge {command[0]} failed; see {root / 'bridge.jsonl'}")
        value = json.loads(result.stdout)
        if not value.get("ok", True):
            raise RuntimeError(f"Bridge {command[0]} refused: {value}")
        return value.get("result", value)

    def wait(predicate, label, timeout=45):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if (root / "errors.jsonl").exists():
                raise RuntimeError("Fixture worker failed; see errors.jsonl")
            if predicate(): return
            time.sleep(.1)
        raise RuntimeError(f"Timed out: {label}")

    def state():
        return json.loads((task / "kanban.json").read_text())

    def pre_spawn_failed():
        # Start creates optional metadata asynchronously. Await a complete observed
        # failure record; missing/in-flight bytes are not a passing fact.
        try:
            return (state().get("scheduler") or {}).get("runState") == "failed"
        except (FileNotFoundError, json.JSONDecodeError):
            return False

    def lifecycle_smoke():
        # All effects target marked disposable tasks, never live operator state.
        original_checklists = {path: (path / "checklist.md").read_bytes() for path in (task, *lifecycle_tasks)}
        passive = lifecycle_tasks[2]
        passive_metadata = runpy.run_path(str(REPO / "scripts/tests/test_kanban_session_transition.py"))["canonical_kanban"]()
        passive_metadata.update(scheduler=None, currentLane="Intake", substate="Ready")
        (passive / "kanban.json").write_text(json.dumps(passive_metadata) + "\n")
        passive_result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/cli.py"), "--workspace", str(workspace), "kanban-transition", str(passive), "--phase", "qa", "--next-action", "Passive fixture lane change", "--evidence", "Disposable lane-only control; no execution intent"], env=env, capture_output=True, text=True, timeout=30)
        (root / "passive-transition.log").write_text(passive_result.stdout + passive_result.stderr)
        passive_result.check_returncode()
        assert (passive / "checklist.md").read_bytes() == original_checklists[passive]

        def start(target, scenario):
            (root / "lifecycle-scenario").write_text(scenario)
            bridge("click-selector", '[title="Open Kanban board (⌘6)"]')
            selector = f'.kanban-card:has(.kanban-card-main[title*="{target.name[:5]}"]) .kanban-card-actions button:last-child'
            bridge("wait-for-selector", selector, "10000")
            bridge("click-selector", selector)
            bridge("wait-for-selector", '.kanban-start-dialog button[type="submit"]:not(:disabled)', "10000")
            # Opening/cancelling Start is passive, not confirmed execution.
            assert (target / "checklist.md").read_bytes() == original_checklists[target]
            if scenario != "idle":
                # Keep the error-owning dialog mounted for negative/bookkeeping controls.
                bridge("click-selector", ".kanban-start-stay-choice input")
            bridge("click-selector", '.kanban-start-dialog button[type="submit"]')

        start(task, "idle")
        wait(lambda: "## Status: 🟡 In progress" in (task / "checklist.md").read_text(), "canonical status without model edits")
        wait(lambda: json.loads((task / "kanban.json").read_text())["scheduler"]["runState"] == "running", "running bookkeeping")
        assert (task / "checklist.md").read_bytes() == original_checklists[task].replace("🟡 Not started".encode(), "🟡 In progress".encode())
        bridge("wait-for-text", "Active", "10000", ".task-cockpit-header")
        bridge("capture-self", str(screenshots / "01-confirmed-idle-active.png"))
        # Rescan/reopen retains canonical lifecycle, not a transient UI override.
        bridge("click-selector", '[title="Open Kanban board (⌘6)"]')
        bridge("click-selector", '.kanban-card-main[title*="T0001"]')
        bridge("wait-for-text", "In progress", "10000", ".kanban-detail-content")
        bridge("capture-self", str(screenshots / "02-canonical-readback.png"))
        bridge("click-selector", ".kanban-detail-header button")

        rejected = lifecycle_tasks[0]
        start(rejected, "rejected")
        bridge("wait-for-text", "did not confirm initial prompt acceptance", "10000", ".kanban-transition-error")
        assert (rejected / "checklist.md").read_bytes() == original_checklists[rejected]
        bridge("capture-self", str(screenshots / "03-rejected-unchanged.png"))
        bridge("click-selector", '.kanban-start-action-pair button[type="button"]')

        failed = lifecycle_tasks[1]
        start(failed, "bookkeeping-failure")
        wait(lambda: "## Status: 🟡 In progress" in (failed / "checklist.md").read_text(), "promotion before failed trace read")
        bridge("wait-for-text", "Not a file", "10000", ".kanban-transition-error")
        assert (failed / "trace.md").is_dir()
        assert (failed / "checklist.md").read_bytes() == original_checklists[failed].replace("🟡 Not started".encode(), "🟡 In progress".encode())
        bridge("capture-self", str(screenshots / "04-confirmed-bookkeeping-failure.png"))
        assert (passive / "checklist.md").read_bytes() == original_checklists[passive]
        workers = [json.loads(line) for line in (root / "workers.jsonl").read_text().splitlines()]
        assert len(workers) == 2 and all(worker["checklistWrites"] == 0 for worker in workers)
        (root / "result.json").write_text(json.dumps({"result": "passed", "idleModel": True, "canonicalReadback": True, "activeHeader": True, "rejectedUnchanged": True, "passiveUnchanged": True, "postConfirmationFailureActive": True, "workers": workers, "screenshots": [str(p) for p in screenshots.glob("*.png")]}, indent=2) + "\n")
        print(f"PASS: confirmed Start lifecycle with idle model, rejected/passive and bookkeeping failure controls; inspect {screenshots}")

    try:
        command = [str(REPO / "scripts/launch_dev_smoke.sh"), "start", "--scratch", str(root), "--workspace", str(workspace), "--instance", args.instance, "--port", str(args.port), "--bridge-port", str(args.bridge_port), "--source-harness", "--rpc-fixture", "simple-kanban", "--timeout", "300"]
        if args.task_path:
            command[command.index("--scratch") + 1] = str(args.scratch.resolve())
            command += ["--task-path", str(args.task_path.resolve())]
        with (root / "launch-command.log").open("w") as log:
            subprocess.run(command, env=env, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=340)
        about = bridge("get-about-info")["about"]
        assert Path(about["workspaceRoot"]).resolve() == workspace
        assert about["buildMode"] == "development"
        if args.start_lifecycle:
            lifecycle_smoke()
            return
        bridge("click-selector", '[title="Open Kanban board (⌘6)"]')
        bridge("wait-for-selector", '.kanban-card-main[title*="T0001"]', "10000")
        # Historical fixtures intentionally have no completion date. Make the
        # current terminal-age filter explicit instead of relying on UI defaults.
        bridge("click-selector", '[aria-label="Filters"]')
        bridge("set-input-value", 'select[aria-label="Task age"]', "all")
        bridge("click-selector", '[aria-label="Filters"]')
        for version, fixture_task in zip((2, 3), historical):
            task_id = f"T000{version + 1}"
            bridge("wait-for-selector", f'.kanban-lane[aria-label="Done lane"] .kanban-card-main[title*="{task_id}"]', "10000")
            bridge("click-selector", f'.kanban-card-main[title*="{task_id}"]')
            bridge("wait-for-text", "metadata warning", "10000", ".kanban-task-brief")
            bridge("assert-selector", '.kanban-detail-content:not(:has(.kanban-pr-link[href="https://github.com/eye1/pivan/pull/352"]))')
            bridge("assert-selector", '.kanban-detail-section:has(> p.kanban-detail-value):not(:has(.kanban-detail-actions))')
            bridge("capture-self", str(screenshots / f"00-unsupported-schema{version}.png"))
        for task_id in ("T0002", "T0005", "T0006"):
            selector = f'.kanban-card:has(.kanban-card-main[title*="{task_id}"])'
            bridge("assert-text", "metadata warning", selector)
            bridge("assert-selector", selector + ':not(:has(.kanban-card-actions button:nth-child(2)))')
        for path, content in historical_bytes.items(): assert path.read_bytes() == content
        if args.continuation:
            bridge("click-selector", '.kanban-card-main[title*="T0001"]')
            bridge("wait-for-text", "🔴 Blocked", "10000", ".kanban-detail-content")
            bridge("wait-for-text", "Local test: failed", "10000", '[aria-label="Engineering observations"]')
            bridge("click-selector", ".kanban-detail-header button")
            bridge("assert-text", "Start task", '.kanban-card:has(.kanban-card-main[title*="T0001"]) .kanban-card-actions')
            time.sleep(.5)  # Capture the asserted T0001 board, not the previous details panel.
            bridge("capture-self", str(screenshots / "00-failed-task-start-available.png"))
        bridge("click-selector", '.kanban-card:has(.kanban-card-main[title*="T0001"]) .kanban-card-actions button:last-child')
        bridge("wait-for-selector", '.kanban-start-dialog button[type="submit"]:not(:disabled)', "10000")
        if args.retention:
            # Only this marked disposable HOME. Unknown legacy entries MUST be protected;
            # no timestamps, old outcomes or fixture files manufacture native consent.
            store = run / "home/Library/Application Support/com.pivan.app/task-start-channels"
            assert store.resolve().is_relative_to(run) and not store.is_symlink()
            store.mkdir(parents=True, exist_ok=True)
            legacy = []
            for index in range(256):
                path = store / f"session-legacy-fixture-{index:03d}"
                path.mkdir()
                (path / "legacy-fixture.json").write_text('{"disposable":true}\n')
                legacy.append(path)
        bridge("click-selector", '.kanban-start-dialog button[type="submit"]')
        if args.retention:
            wait(pre_spawn_failed, "truthful definite-pre-spawn rejection")
            bridge("wait-for-text", "Task-start capacity blocked", "10000", ".kanban-transition-error")
            bridge("wait-for-selector", '.kanban-start-dialog button[type="submit"]:not(:disabled)', "10000")
            assert "Startup rejected before spawn" in state()["scheduler"]["lastOutcome"]
            assert not (root / "workers.jsonl").exists(), "definite failure spawned a worker"
            claims = workspace / ".pivan/kanban-start-claims"
            wait(lambda: claims.exists() and not list(claims.iterdir()), "native-owned exclusive claim release")
            assert not list(claims.iterdir()), "definite failure kept its exclusive claim"
            assert all((path / "legacy-fixture.json").read_text() == '{"disposable":true}\n' for path in legacy)
            # DOM assertions above are the gate; allow WebKit's displayed frame to
            # settle before capturing the newly painted error (not a state retry).
            time.sleep(.5)
            bridge("capture-self", str(screenshots / "00-protected-capacity-start-rejected.png"))
            # Reviewed reversible archival of our own inert fixture records, not operator data.
            reviewed = root / "reviewed-legacy-archive"
            reviewed.mkdir()
            for path in legacy: path.rename(reviewed / path.name)
            (reviewed / "manifest.json").write_text(json.dumps({"fixture": True, "count": len(legacy), "workerEverStarted": False}) + "\n")
            bridge("click-selector", '.kanban-start-dialog button[type="submit"]')
        wait(lambda: (root / "first-start").exists(), "source worker declared QA")
        assert state()["schemaVersion"] == 1 and state()["currentLane"] == "QA"
        if args.mechanical_readiness:
            assert (task / "trace.md").is_file(), "Start did not create missing trace"
            assert "started Pi RPC session" in (task / "trace.md").read_text()
            assert not (task / "plan.md").exists() and not (task / "tech-spec.md").exists()
        bridge("click-selector", '[title="Open Kanban board (⌘6)"]')
        bridge("wait-for-selector", '.kanban-lane[aria-label="Validation lane"] .kanban-card-main[title*="T0001"]', "10000")
        bridge("capture-self", str(screenshots / "01-explicit-qa.png"))
        first = state()
        if args.continuation:
            assert first["guardrails"] == failed["guardrails"]
            assert any(item["field"] == "scheduler" and item["value"]["lastOutcome"] == "Original assertion failed" for item in first["historicalExecutionEvidence"])
        rpc = first["scheduler"]["piSession"].split()[0]
        bridge("raw", json.dumps({"type": "close-pi-session", "sessionId": rpc}))
        if args.continuation:
            current = state()
            current["scheduler"].update(runState="failed", lastOutcome="Interrupted worker with failed validation")
            current["hitlGates"] = {"qaManualSmoke": True, "reviewPr": True, "deployRelease": True}
            (task / "kanban.json").write_text(json.dumps(current, indent=2) + "\n")
            first = current
        bridge("click-selector", '.kanban-card-main[title*="T0001"]')
        resume_selector = '.kanban-detail-section:has(> p.kanban-detail-value) .kanban-detail-actions'
        bridge("wait-for-selector", resume_selector + ' button', "10000")
        bridge("assert-text", "Resume task run", resume_selector)
        # Exercise the existing suppression neighbor using only disposable history.
        # No provider executes and no saved live transcript is migrated.
        session_file = Path(first["scheduler"]["piSessionPath"])
        original_history = session_file.read_bytes()
        entries = [json.loads(line) for line in original_history.decode().splitlines() if line.strip()]
        assistant = {"type": "message", "id": "suppressed-assistant", "parentId": entries[-1].get("id"),
                     "timestamp": datetime.now(timezone.utc).isoformat(),
                     "message": {"role": "assistant", "content": [{"type": "text", "text": "Please review before continuing."}],
                                 "provider": "fixture", "model": "smoke", "timestamp": int(time.time() * 1000)}}
        with session_file.open("a") as stream:
            stream.write(json.dumps(assistant) + "\n")
        prompts = root / "dispatched-prompts.jsonl"
        before_prompts = prompts.read_bytes()
        bridge("click-selector", resume_selector + ' button')
        bridge("wait-for-text", "Please review before continuing.", "10000", ".pi-activity-feed")
        wait(lambda: "without auto-sending `Continue from where you left off.`" in state()["scheduler"]["lastOutcome"], "suppressed Resume persistence")
        assert prompts.read_bytes() == before_prompts
        assert state()["currentLane"] == first["currentLane"] and state()["hitlGates"] == first["hitlGates"]
        bridge("capture-self", str(screenshots / "02-suppressed-resume.png"))
        suppressed_rpc = state()["scheduler"]["piSession"].split()[0]
        bridge("raw", json.dumps({"type": "close-pi-session", "sessionId": suppressed_rpc}))
        session_file.write_bytes(original_history)
        bridge("click-selector", '[title="Open Kanban board (⌘6)"]')
        bridge("click-selector", '.kanban-card-main[title*="T0001"]')
        bridge("wait-for-selector", resume_selector + ' button', "10000")
        bridge("click-selector", resume_selector + ' button')
        wait(lambda: (root / "resumed").exists(), "exact-file Resume reaffirmed QA")
        dispatched = [json.loads(line) for line in prompts.read_text().splitlines()]
        assert len(dispatched) == 2 and dispatched[-1]["message"] == "Continue from where you left off."
        bridge("wait-for-text", "Continue from where you left off.", "10000", ".pi-activity-feed")
        bridge("capture-self", str(screenshots / "02-continuation-message.png"))
        assert state()["currentLane"] == "QA"
        assert state()["hitlGates"] == first["hitlGates"]
        assert state()["scheduler"]["piSessionPath"] == first["scheduler"]["piSessionPath"]
        if args.continuation:
            assert state()["guardrails"] == failed["guardrails"]
            assert any(item["field"] == "scheduler" and item["value"]["lastOutcome"] == "Interrupted worker with failed validation" for item in state()["historicalExecutionEvidence"])
            assert (root / "original-red.log").read_text() == "Original assertion failed; never rewritten by continuation.\n"
        bridge("click-selector", '[title="Open Kanban board (⌘6)"]')
        bridge("capture-self", str(screenshots / "02-resumed-qa.png"))
        if args.continuation:
            bridge("click-selector", '.kanban-card-main[title*="T0001"]')
            bridge("wait-for-text", "Local test: failed", "10000", '[aria-label="Engineering observations"]')
            time.sleep(.5)
            bridge("capture-self", str(screenshots / "02-resumed-failure-details.png"), '.kanban-detail-section:has([aria-label="Engineering observations"])')
        assert (newer / "kanban.json").read_bytes() == original
        if args.structured:
            (root / "structured-proof.txt").write_text("Actual fixture assertions passed: Start persisted QA, exact-file Resume preserved gates/session path, foreign metadata bytes unchanged.\n")
        if args.mechanical_readiness:
            # The fixture worker has reached Start/Resume without INDEX. Repair
            # this disposable missing generated file before its unchanged close
            # routine invokes the strict summary writer; no admission bypass.
            assert not index.exists()
            index.write_bytes(index_before)
        (root / "finish").touch()
        wait(lambda: (root / "finished").exists(), "canonical source fixture finalizer", timeout=90)
        assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
        assert state()["currentLane"] == "Done" and state()["substate"] == "Complete"
        if args.attributed:
            before = json.loads((root / "completion-before.json").read_text())
            for field in ("scheduler", "repositories", "handoffNextAction", "hitlGates"):
                assert state()[field] == before[field], f"Completion rewrote independent {field}"
            assert state()["scheduler"]["runState"] == "failed"
            assert "- [ ] Verify the isolated fixture." in (task / "checklist.md").read_text()
            assert "Task completion accepted by" in (task / "checklist.md").read_text()
            for name in ("terminal-readiness.json", "terminal-evidence.json"):
                assert (task / name).read_bytes() == b'{"malformed optional report":\n'
            assert not (task / ".lock").exists()
            helpers = [json.loads(line) for line in (root / "helpers.jsonl").read_text().splitlines()]
            assert any(item["argv"][0] == "task-finalize" and "Lifecycle persisted: yes" in item["stdout"] for item in helpers)
        if args.structured:
            assert json.loads((task / "terminal-readiness.json").read_text())["mode"] == "structured"
            helpers = [json.loads(line) for line in (root / "helpers.jsonl").read_text().splitlines()]
            assert any(item["argv"][:2] == ["terminal-evidence", "activate"] and item["code"] == 0 for item in helpers)
            assert any(item["argv"][:2] == ["terminal-evidence", "assess"] and item["code"] == 0 for item in helpers)
        assert (newer / "kanban.json").read_bytes() == original
        bridge("click-selector", '.kanban-card-main[title*="T0001"]')
        bridge("wait-for-text", "Done", "10000", ".kanban-detail-status-grid")
        bridge("capture-self", str(screenshots / "03-fixture-complete-current-record-retained.png"))
        for path, content in historical_bytes.items(): assert path.read_bytes() == content
        provenance = json.loads((run / "harness-invocation.json").read_text())
        assert provenance["kind"] == "app" and provenance["parentPid"] == about["pid"]
        assert Path(provenance["cli"]).resolve() == REPO / "tools/pivan-harness/cli.py"
        workers = [json.loads(line) for line in (root / "workers.jsonl").read_text().splitlines()]
        assert len(workers) == 2 and workers[0]["session"] == workers[1]["session"]
        (root / "result.json").write_text(json.dumps({"result": "passed", "workers": workers, "screenshots": [str(p) for p in screenshots.glob("*.png")], "currentRecordBytesPreserved": True, "historicalFilesPreserved": len(historical_bytes), "retentionRejectionAndRecovery": args.retention, "structuredFinalization": args.structured, "attributedCompletion": args.attributed, "actionScopedContinuation": args.continuation, "mechanicalReadiness": args.mechanical_readiness}, indent=2) + "\n")
        print(f"PASS: isolated Start, QA, exact-file Resume, source finalizer; inspect {screenshots}")
    except Exception:
        for diagnostic in (("get-state",), ("capture-self", str(screenshots / "failure.png"))):
            try:
                bridge(*diagnostic)
            except Exception:
                pass  # Preserve the original failure; supervisor cleanup still runs.
        raise
    finally:
        if (run / "receipt.json").exists():
            with (root / "stop-command.log").open("w") as log:
                subprocess.run([str(REPO / "scripts/launch_dev_smoke.sh"), "stop", "--run-dir", str(run)], env=env, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=30)


if __name__ == "__main__":
    main()
