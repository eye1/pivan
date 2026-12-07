#!/usr/bin/env python3
"""Disposable real-app Start → explicit QA → close/Resume → normal fixture finalization.

Only Pi/provider transport is substituted. This does not certify live GitHub,
installed runtime adoption or production task closure. No operator workspace is used.
"""
import argparse
from contextlib import ExitStack
import fcntl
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
    parser.add_argument("--retention", action="store_true", help="prove lease-based cleanup during Start and Resume using disposable channels")
    parser.add_argument("--attributed", action="store_true", help="accept fixture completion with failed worker, open PR, unfinished work and malformed optional reports")
    parser.add_argument("--continuation", action="store_true", help="explicitly start a failed/blocked fixture, then Resume with changed saved gates and preserved failure")
    parser.add_argument("--auto-continue", action="store_true", help="prove capped continuation, model escalation and no input after a recorded stop")
    parser.add_argument("--mechanical-readiness", action="store_true", help="inspect an incomplete packet through public CLI/app operations and Start with missing trace")
    args = parser.parse_args()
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
    task = finalize(workspace / "epics/E9999-test-epic/T0001-simple-flow")
    newer = finalize(workspace / "epics/E9999-test-epic/T0002-current-record")
    historical = [finalize(workspace / f"epics/E9999-test-epic/T000{version + 1}-completed-schema{version}") for version in (2, 3)]
    conflicting = finalize(workspace / "epics/E9999-test-epic/T0005-conflicting-completion")
    malformed = finalize(workspace / "epics/E9999-test-epic/T0006-malformed-record")
    lifecycle_tasks = []
    if args.start_lifecycle:
        (root / "start-lifecycle").touch()
        (root / "lifecycle-scenario").write_text("idle")
        lifecycle_tasks = [finalize(workspace / f"epics/E9999-test-epic/T{number:04d}-{slug}") for number, slug in ((7, "rejected-start"), (8, "bookkeeping-failure"), (9, "passive-actions"), (10, "start-again"))]
    auto_tasks = []
    if args.auto_continue:
        (root / "auto-continue-scenario").touch()
        auto_tasks = [finalize(workspace / "epics/E9999-test-epic/T0007-recorded-stop")]
    for fixture_task in (task, newer, *historical, conflicting, malformed, *lifecycle_tasks, *auto_tasks):
        checklist = fixture_task / "checklist.md"
        checklist.write_text(checklist.read_text().replace("**Task creation state:**", f"**Created at:** {datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}\n**Task creation state:**") + "\n## Phases\n\n### Phase 1 — Isolated smoke\n\n- [ ] Verify the isolated fixture.\n\n")
    canonical_kanban = runpy.run_path(str(REPO / "scripts/tests/test_kanban_session_transition.py"))["canonical_kanban"]
    for start_target in (task, *lifecycle_tasks, *auto_tasks):
        start_metadata = canonical_kanban()
        start_metadata.update(currentLane="Intake", substate="Ready", scheduler=None)
        (start_target / "kanban.json").write_text(json.dumps(start_metadata, indent=2) + "\n")
    advanced = canonical_kanban()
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
        before_digest = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/runtime/agent/rh-task-ready.py"), str(task), "--verify-only", str(workspace)], capture_output=True, text=True, check=True, timeout=30).stdout.strip()
        for name in ("plan.md", "trace.md", "tech-spec.md"):
            (task / name).unlink(missing_ok=True)
        checklist = task / "checklist.md"
        checklist.write_text(checklist.read_text().replace("not applicable — isolated docs fixture", "required").replace("## Goal\n", "## Goal\n\n[Advisory missing artifact](missing.md)\n"))
        index = task.parent / "INDEX.md"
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

    def capture(name):
        if not args.retention:
            bridge("capture-self", str(screenshots / name))

    def auto_continue_smoke():
        def start(target):
            bridge("click-selector", '[title="Open Kanban board (⌘6)"]')
            selector = f'.kanban-card:has(.kanban-card-main[title*="{target.name[:5]}"]) .kanban-card-actions button:last-child'
            bridge("wait-for-selector", selector, "10000")
            bridge("click-selector", selector)
            bridge("wait-for-selector", '.kanban-start-dialog button[type="submit"]:not(:disabled)', "10000")
            bridge("click-selector", '.kanban-start-dialog button[type="submit"]')

        bridge("click-selector", '[aria-label="App Settings"]')
        cap = 'select[aria-label="Automatic continues"]'
        bridge("wait-for-selector", cap + ':not(:disabled)', "10000")
        bridge("set-input-value", cap, "1")
        bridge("wait-for-selector", cap + ':not(:disabled)', "10000")
        saved = run / "home/Library/Application Support/com.pivan.app/kanban-auto-continue.json"
        wait(lambda: saved.exists() and json.loads(saved.read_text())["cap"] == 1, "native cap save")
        assert saved.resolve().is_relative_to(run.resolve()) and not saved.is_symlink()
        close = '.app-settings-modal > .modal-actions > button'
        bridge("click-selector", close)
        seeded = saved.with_suffix(".fixture")
        seeded.write_text(json.dumps({"cap": 1, "escalationModel": {"provider": "fixture", "id": "escalation"}}))
        seeded.replace(saved)
        bridge("click-selector", '[aria-label="App Settings"]')
        section = 'section[aria-labelledby="app-settings-kanban-title"]'
        bridge("wait-for-text", "fixture/escalation", "10000", f'{section} .app-setting-value')
        scroll = ".app-settings-scroll-body"
        scroll_top = bridge("assert-selector", section)["bounds"]["y"] - bridge("assert-selector", scroll)["bounds"]["y"] - 12
        bridge("scroll-selector", scroll, str(max(0, round(scroll_top))))
        bridge("capture-self", str(screenshots / "01-kanban-settings.png"), section)
        bridge("click-selector", close)
        start(task)

        def in_feed(text):
            bridge("wait-for-text", text, "15000", ".pi-activity-feed")
            bridge("scroll-selector", ".pi-activity-feed", "100000")

        def collapse_initial_prompt():
            bridge("wait-for-selector", ".pi-entry-initial-prompt > summary", "10000")
            bridge("click-selector", ".pi-entry-initial-prompt[open] > summary")
            bridge("wait-for-selector", ".pi-entry-initial-prompt:not([open])", "10000")

        collapse_initial_prompt()
        in_feed("Automatic continue 1/1")
        first = state()
        assert first["scheduler"]["autoContinue"]["model"] == "fixture/smoke"
        capture("02-regular-continue.png")
        (root / "release-auto-turn-2").touch()
        in_feed("Automatic continue 2 on the escalation model")
        escalated = state()["scheduler"]["autoContinue"]
        assert escalated["count"] == 2 and escalated["model"] == "fixture/escalation" and escalated["escalated"]
        capture("03-escalated-continue.png")
        (root / "release-auto-turn-3").touch()
        reason = "Stopped 3 times without a recorded blocker."
        in_feed(reason)
        capture("04-exhausted-continue.png")
        stopped = state()
        assert stopped["scheduler"]["runState"] == "running"
        assert stopped["scheduler"]["lastOutcome"] == reason
        assert stopped["handoffNextAction"] == first["handoffNextAction"]
        assert stopped["scheduler"]["autoContinue"]["model"] == "fixture/escalation"
        trace = (task / "trace.md").read_text()
        assert "Automatic continue 1/1 (model fixture/smoke)" in trace
        assert "Automatic continue 2/1 (model fixture/escalation, escalated)" in trace
        assert reason in trace

        gate_task = auto_tasks[0]
        start(gate_task)
        collapse_initial_prompt()
        in_feed("Recorded operator wait.")
        wait(lambda: json.loads((gate_task / "kanban.json").read_text())["scheduler"]["runState"] == "needs-operator", "recorded operator wait")
        bridge("assert-selector", ".pi-activity-feed")
        bridge("capture-self", str(screenshots / "05-recorded-operator-wait.png"))
        gated = json.loads((gate_task / "kanban.json").read_text())
        assert "autoContinue" not in gated["scheduler"]
        prompts = [json.loads(line) for line in (root / "dispatched-prompts.jsonl").read_text().splitlines()]
        first_history = stopped["scheduler"]["piSessionPath"]
        second_history = gated["scheduler"]["piSessionPath"]
        auto = [row for row in prompts if (row["requestId"] or "").startswith("pivan-auto-continue-")]
        assert len(auto) == 2 and all(row["session"] == first_history and row["message"] == "Continue from where you left off." for row in auto)
        assert len({row["requestId"] for row in auto}) == 2
        assert len([row for row in prompts if row["session"] == second_history]) == 1
        (root / "result.json").write_text(json.dumps({"result": "passed", "automatic": auto, "stopped": reason, "recordedWait": gated["scheduler"]["runState"]}, indent=2) + "\n")
        print(f"PASS: two correlated continues on one session, escalation retained, final stop visible, recorded wait received no continuation; inspect {screenshots}")

    def lifecycle_smoke():
        original_checklists = {path: (path / "checklist.md").read_bytes() for path in (task, *lifecycle_tasks)}
        passive = lifecycle_tasks[2]
        passive_metadata = runpy.run_path(str(REPO / "scripts/tests/test_kanban_session_transition.py"))["canonical_kanban"]()
        passive_metadata.update(scheduler=None, currentLane="Intake", substate="Ready")
        (passive / "kanban.json").write_text(json.dumps(passive_metadata) + "\n")
        passive_result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/cli.py"), "--workspace", str(workspace), "kanban-transition", str(passive), "--phase", "qa", "--next-action", "Passive fixture lane change", "--evidence", "Disposable lane-only control; no execution intent"], env=env, capture_output=True, text=True, timeout=30)
        (root / "passive-transition.log").write_text(passive_result.stdout + passive_result.stderr)
        passive_result.check_returncode()
        assert (passive / "checklist.md").read_bytes() == original_checklists[passive]

        stay_preference = False

        def start(target, scenario, *, stay=False, before_submit=None):
            nonlocal stay_preference
            (root / "lifecycle-scenario").write_text(scenario)
            bridge("click-selector", '[title="Open Kanban board (⌘6)"]')
            selector = f'.kanban-card:has(.kanban-card-main[title*="{target.name[:5]}"]) .kanban-card-actions button:last-child'
            bridge("wait-for-selector", selector, "10000")
            bridge("click-selector", selector)
            bridge("wait-for-selector", '.kanban-start-dialog button[type="submit"]:not(:disabled)', "10000")
            assert (target / "checklist.md").read_bytes() == original_checklists[target]
            stay_choice = '.kanban-start-stay-choice input'
            if stay != stay_preference:
                bridge("click-selector", stay_choice)
            bridge("assert-selector", stay_choice + (':checked' if stay else ':not(:checked)'))
            if before_submit:
                before_submit()
            bridge("click-selector", '.kanban-start-dialog button[type="submit"]')
            bridge("assert-selector", "body:not(:has(.kanban-start-dialog))")
            stay_preference = stay

        error_dialog = '.error-details-dialog[role="dialog"]'
        reopen = f'{error_dialog} .modal-actions button'

        def expect_failure(task_id, message):
            bridge("wait-for-text", f"Could not start {task_id}", "10000", error_dialog)
            bridge("assert-text", message, f"{error_dialog} .error-details-text")
            bridge("assert-selector", "body:not(:has(.global-error-banners .error-banner))")
            bridge("assert-selector", "body:not(:has(.error-details-backdrop ~ .error-details-backdrop))")

        start(task, "idle")
        wait(lambda: "## Status: 🟡 In progress" in (task / "checklist.md").read_text(), "canonical status without model edits")
        wait(lambda: json.loads((task / "kanban.json").read_text())["scheduler"]["runState"] == "running", "running bookkeeping")
        assert (task / "checklist.md").read_bytes() == original_checklists[task].replace("🟡 Not started".encode(), "🟡 In progress".encode())
        bridge("wait-for-text", "Active", "10000", ".task-cockpit-header")
        bridge("wait-for-selector", ".pi-session-sidebar-list .pi-session-tab-button", "10000")
        bridge("assert-selector", f"body:not(:has({error_dialog}, .global-error-banners .error-banner))")
        bridge("capture-self", str(screenshots / "01-confirmed-idle-active.png"))
        bridge("click-selector", '[title="Open Kanban board (⌘6)"]')
        bridge("click-selector", '.kanban-card-main[title*="T0001"]')
        bridge("wait-for-text", "In progress", "10000", ".kanban-detail-content")
        bridge("capture-self", str(screenshots / "02-canonical-readback.png"))
        bridge("click-selector", ".kanban-detail-header button")

        retryable = lifecycle_tasks[3]
        trace = retryable / "trace.md"

        def obstruct_trace():
            trace.rename(retryable / "retained-trace.md")
            trace.mkdir()

        start(retryable, "idle", stay=True, before_submit=obstruct_trace)
        expect_failure("T0010", "trace.md")
        bridge("assert-selector", ".kanban-board-pane")
        bridge("wait-for-text", "Open Start again", "10000", reopen)
        capture("03-board-failure.png")
        bridge("click-selector", reopen)
        bridge("wait-for-text", "T0010", "10000", ".kanban-start-dialog .section-title")
        bridge("assert-selector", f"body:not(:has({error_dialog}))")
        capture("04-start-reopened.png")
        bridge("click-selector", '.kanban-start-action-pair button[type="button"]')
        assert (retryable / "checklist.md").read_bytes() == original_checklists[retryable]

        rejected = lifecycle_tasks[0]
        start(rejected, "rejected")
        expect_failure("T0007", "did not confirm initial prompt acceptance")
        bridge("wait-for-selector", ".task-cockpit-header", "10000")
        bridge("assert-selector", f"body:not(:has(.kanban-board-pane, {reopen}))")
        assert (rejected / "checklist.md").read_bytes() == original_checklists[rejected]
        capture("05-cockpit-failure.png")
        bridge("click-selector", f"{error_dialog} header button")

        failed = lifecycle_tasks[1]
        start(failed, "bookkeeping-failure")
        wait(lambda: "## Status: 🟡 In progress" in (failed / "checklist.md").read_text(), "promotion before failed trace read")
        expect_failure("T0008", "Not a file")
        assert (failed / "trace.md").is_dir()
        assert (failed / "checklist.md").read_bytes() == original_checklists[failed].replace("🟡 Not started".encode(), "🟡 In progress".encode())
        capture("06-confirmed-bookkeeping-failure.png")
        assert (passive / "checklist.md").read_bytes() == original_checklists[passive]
        workers = [json.loads(line) for line in (root / "workers.jsonl").read_text().splitlines()]
        assert len(workers) == 2 and all(worker["checklistWrites"] == 0 for worker in workers)
        (root / "result.json").write_text(json.dumps({"result": "passed", "idleModel": True, "canonicalReadback": True, "activeHeader": True, "rejectedUnchanged": True, "passiveUnchanged": True, "postConfirmationFailureActive": True, "workers": workers, "screenshots": [str(p) for p in screenshots.glob("*.png")]}, indent=2) + "\n")
        print(f"PASS: immediate Start handoff, silent success, board and Cockpit failures, eligible reopen and canonical lifecycle controls; inspect {screenshots}")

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
        if args.auto_continue:
            auto_continue_smoke()
            return
        if args.start_lifecycle:
            lifecycle_smoke()
            return
        bridge("click-selector", '[title="Open Kanban board (⌘6)"]')
        bridge("wait-for-selector", '.kanban-card-main[title*="T0001"]', "10000")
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
            capture(f"00-unsupported-schema{version}.png")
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
            time.sleep(.5)
            bridge("capture-self", str(screenshots / "00-failed-task-start-available.png"))
        bridge("click-selector", '.kanban-card:has(.kanban-card-main[title*="T0001"]) .kanban-card-actions button:last-child')
        bridge("wait-for-selector", '.kanban-start-dialog button[type="submit"]:not(:disabled)', "10000")
        retention = None
        with ExitStack() as fixtures:
            if args.retention:
                store = run / "home/Library/Application Support/com.pivan.app/task-start-channels"
                assert store.resolve().is_relative_to(run) and not store.is_symlink()
                store.mkdir(parents=True, exist_ok=True)
                unheld = []
                for index in range(300):
                    path = store / f"session-unheld-fixture-{index:03d}"
                    path.mkdir()
                    (path / ".owner.lock").touch(exist_ok=False)
                    unheld.append(path)
                held = store / "session-held-fixture"
                held.mkdir()
                lease = fixtures.enter_context((held / ".owner.lock").open("xb"))
                fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
                legacy = store / "session-no-lease-fixture"
                legacy.mkdir()
                before = len(list(store.glob("session-*")))
            bridge("click-selector", '.kanban-start-dialog button[type="submit"]')
            wait(lambda: (root / "first-start").exists(), "source worker declared QA")
            assert state()["schemaVersion"] == 1 and state()["currentLane"] == "QA"
            if args.retention:
                after = len(list(store.glob("session-*")))
                assert all(not path.exists() for path in unheld)
                assert (held / ".owner.lock").is_file() and legacy.is_dir()
                assert after < before
                retention = {"unheldRemoved": len(unheld), "channelsBeforeStart": before,
                             "channelsAfterStart": after, "heldKept": True, "noLeaseKept": True}
        if args.mechanical_readiness:
            assert (task / "trace.md").is_file(), "Start did not create missing trace"
            assert "started Pi RPC session" in (task / "trace.md").read_text()
            assert not (task / "plan.md").exists() and not (task / "tech-spec.md").exists()
        bridge("click-selector", '[title="Open Kanban board (⌘6)"]')
        bridge("wait-for-selector", '.kanban-lane[aria-label="Validation lane"] .kanban-card-main[title*="T0001"]', "10000")
        capture("01-explicit-qa.png")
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
        capture("02-suppressed-resume.png")
        if retention is not None:
            assert not held.exists() and legacy.is_dir()
            retention["releasedRemovedOnResume"] = True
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
        capture("02-continuation-message.png")
        assert state()["currentLane"] == "QA"
        assert state()["hitlGates"] == first["hitlGates"]
        assert state()["scheduler"]["piSessionPath"] == first["scheduler"]["piSessionPath"]
        if args.continuation:
            assert state()["guardrails"] == failed["guardrails"]
            assert any(item["field"] == "scheduler" and item["value"]["lastOutcome"] == "Interrupted worker with failed validation" for item in state()["historicalExecutionEvidence"])
            assert (root / "original-red.log").read_text() == "Original assertion failed; never rewritten by continuation.\n"
        bridge("click-selector", '[title="Open Kanban board (⌘6)"]')
        capture("02-resumed-qa.png")
        if args.continuation:
            bridge("click-selector", '.kanban-card-main[title*="T0001"]')
            bridge("wait-for-text", "Local test: failed", "10000", '[aria-label="Engineering observations"]')
            time.sleep(.5)
            bridge("capture-self", str(screenshots / "02-resumed-failure-details.png"), '.kanban-detail-section:has([aria-label="Engineering observations"])')
        assert (newer / "kanban.json").read_bytes() == original
        if args.mechanical_readiness:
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
            helpers = [json.loads(line) for line in (root / "helpers.jsonl").read_text().splitlines()]
            assert any(item["argv"][:2] == ["terminal-evidence", "activate"] and item["code"] == 0 for item in helpers)
            assert any(item["argv"][:2] == ["terminal-evidence", "assess"] and item["code"] == 0 for item in helpers)
        assert (newer / "kanban.json").read_bytes() == original
        bridge("click-selector", '.kanban-card-main[title*="T0001"]')
        bridge("wait-for-text", "Done", "10000", ".kanban-detail-summary-group .kanban-detail-field:first-child dd")
        capture("03-fixture-complete-current-record-retained.png")
        for path, content in historical_bytes.items(): assert path.read_bytes() == content
        provenance = json.loads((run / "harness-invocation.json").read_text())
        assert provenance["kind"] == "app" and provenance["parentPid"] == about["pid"]
        assert Path(provenance["cli"]).resolve() == REPO / "tools/pivan-harness/cli.py"
        workers = [json.loads(line) for line in (root / "workers.jsonl").read_text().splitlines()]
        assert len(workers) == 2 and workers[0]["session"] == workers[1]["session"]
        (root / "result.json").write_text(json.dumps({"result": "passed", "workers": workers, "screenshots": [str(p) for p in screenshots.glob("*.png")], "currentRecordBytesPreserved": True, "historicalFilesPreserved": len(historical_bytes), "channelCleanup": retention, "attributedCompletion": args.attributed, "actionScopedContinuation": args.continuation, "mechanicalReadiness": args.mechanical_readiness}, indent=2) + "\n")
        if retention is not None:
            print(f"PASS: isolated Start, QA, exact-file Resume, source finalizer; channel cleanup: {json.dumps(retention)}")
        else:
            print(f"PASS: isolated Start, QA, exact-file Resume, source finalizer; inspect {screenshots}")
    except Exception:
        for diagnostic in (("get-state",), ("capture-self", str(screenshots / "failure.png"))):
            try:
                bridge(*diagnostic)
            except Exception:
                pass
        raise
    finally:
        if (run / "receipt.json").exists():
            with (root / "stop-command.log").open("w") as log:
                subprocess.run([str(REPO / "scripts/launch_dev_smoke.sh"), "stop", "--run-dir", str(run)], env=env, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=30)


if __name__ == "__main__":
    main()
