from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import shutil
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
spec = importlib.util.spec_from_file_location(
    "rh_task_finalize", HARNESS_ROOT / "runtime" / "agent" / "rh-task-finalize.py"
)
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)

validate_spec = importlib.util.spec_from_file_location(
    "rh_kanban_json_validate", HARNESS_ROOT / "runtime" / "agent" / "rh-kanban-json-validate.py"
)
validate_mod = importlib.util.module_from_spec(validate_spec)
sys.modules[validate_spec.name] = validate_mod
validate_spec.loader.exec_module(validate_mod)


CHECKLIST = """# Task T0999 — Fixture

## Status: {status}
**Epic:** E9999-fixture
**Progress:** {progress}

## 👉 What's left

- Close the task.

## Goal

Fixture task.

## Phases

### Phase 1 — Fixture
- [{phase_box}] Fixture work complete.

## Notes

Fixture notes.
"""

DEPENDENT_CHECKLIST = """# Task {task_id} — Dependent

## Status: {status}
{blockers}**Epic:** {epic_slug}
**Progress:** {progress}

## 👉 What's left

- Resume when blockers clear.

## Goal

Dependent task.

## Phases

### Phase 1 — Dependent
- [ ] Dependent work.

## Notes

{notes}
"""


def copy_script(workspace: Path, name: str) -> None:
    scripts = workspace / "scripts" / "agent"
    scripts.mkdir(parents=True, exist_ok=True)
    shutil.copy2(HARNESS_ROOT / "runtime" / "agent" / name, scripts / name)


def make_workspace(
    root: Path,
    *,
    kanban: bool = True,
    status: str = "🟡 In progress",
    progress: str = "█████████░  90%",
    phase_box: str = "x",
    lane: str = "Review/PR",
    substate: str = "Done evidence pending",
    run_state: str = "succeeded",
    evidence: str = "PR #12 merged to main; final canonical smoke passed.",
    last_outcome: str = "All lifecycle evidence recorded.",
    malformed_index: bool = False,
    repositories=None,
    remote_ci=None,
    transitions=None,
) -> Path:
    (root / "AGENTS.md").write_text("# fixture\n")
    (root / "README.md").write_text(
        "# Fixture\n\n"
        "## Initiatives\n\n"
        "| Epic | Progress | Status | Tasks |\n"
        "|---|---|---|---|\n"
        "| [E9999-fixture](epics/E9999-fixture/INDEX.md) | □□□□□□□□□□   0% | 🟡 In progress | 1 active |\n"
    )
    epic = root / "epics" / "E9999-fixture"
    task = epic / "T0999-fixture"
    v1 = task
    v1.mkdir(parents=True)
    (epic / "epic.md").write_text("# Epic — Fixture\n\n**Status:** 🟡 In progress\n")
    if malformed_index:
        (epic / "INDEX.md").write_text("# Broken index\n")
    else:
        (epic / "INDEX.md").write_text(
            "# Epic — Task Index\n\n"
            "| # | Slug | Progress | Status |\n"
            "|---|---|---|---|\n"
            "| T0999 | [fixture](T0999-fixture/checklist.md) | ■■■■■■■■■□  90% | 🟡 In progress |\n"
        )
    (v1 / "checklist.md").write_text(
        CHECKLIST.format(status=status, progress=progress, phase_box=phase_box)
    )
    if kanban:
        (v1 / "kanban.json").write_text(
            json.dumps(
                {
                    "schemaVersion": 1,
                    "modeType": "Dispatcher-managed",
                    "autonomyLevel": "A3",
                    "ownerSession": None,
                    "lastUpdated": "2026-06-19T12:00:00Z",
                    "allowedActions": [],
                    "forbiddenActions": [],
                    "timeBudget": None,
                    "stopConditions": [],
                    "lanePersona": None,
                    "hitlGates": {"qaManualSmoke": False, "reviewPr": False},
                    "currentLane": lane,
                    "substate": substate,
                    "returnCount": 0,
                    "targetReturnLane": None,
                    "repositories": repositories or [],
                    "guardrails": [],
                    "handoffNextAction": "Close task.",
                    "handoffResumePrompt": None,
                    "handoffEvidence": evidence,
                    "transitions": transitions or [],
                    "pushback": None,
                    "scheduler": {
                        "runState": run_state,
                        "runId": "run-1",
                        "attempt": 1,
                        "controller": "fixture",
                        "taskPath": str(task),
                        "version": None,
                        "piSession": None,
                        "piSessionName": None,
                        "piSessionPath": None,
                        "continuationOf": None,
                        "executionModel": None,
                        "sessionCostUsd": None,
                        "started": "2026-06-19T11:00:00Z",
                        "deadline": None,
                        "lastHeartbeat": "2026-06-19T12:00:00Z",
                        "pauseRequested": None,
                        "stopRequested": None,
                        "stopReason": None,
                        "lastOutcome": last_outcome,
                    },
                    "warnings": [],
                    "historicalExecutionEvidence": [],
                    **({"remoteCi": remote_ci} if remote_ci is not None else {}),
                },
                indent=2,
            )
            + "\n"
        )
    (task / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-06-19T12:00:00Z"}))
    for script in ["rh-checklist.py", "rh-kanban-terminal-state.py", "rh-sync-progress.py"]:
        copy_script(root, script)
    return v1


def add_dependent_task(
    root: Path,
    *,
    epic_slug: str = "E9998-dependent",
    task_dir_name: str = "T0123-dependent",
    status: str = "🔴 Blocked",
    progress: str = "□□□□□□□□□□   0%",
    blockers: list[str] | None = None,
    notes: str = "Dependent notes.",
    malformed_index: bool = False,
) -> Path:
    epic = root / "epics" / epic_slug
    task = epic / task_dir_name
    task.mkdir(parents=True)
    if not (epic / "epic.md").is_file():
        (epic / "epic.md").write_text("# Epic — Dependent\n\n**Status:** 🟡 In progress\n")
    if malformed_index:
        (epic / "INDEX.md").write_text("# Broken dependent index\n")
    elif not (epic / "INDEX.md").is_file():
        (epic / "INDEX.md").write_text(
            "# Epic — Task Index\n\n"
            "| # | Slug | Progress | Status |\n"
            "|---|---|---|---|\n"
            f"| {task_dir_name.split('-', 1)[0]} | [dependent]({task_dir_name}/checklist.md) | {progress} | {status} |\n"
        )
    rendered_blockers = "".join(f"Blocked by: {blocker}\n" for blocker in blockers or [])
    (task / "checklist.md").write_text(
        DEPENDENT_CHECKLIST.format(
            task_id=task_dir_name.split("-", 1)[0],
            status=status,
            blockers=rendered_blockers,
            epic_slug=epic_slug,
            progress=progress,
            notes=notes,
        )
    )
    return task


def write_replacement_provider(root: Path) -> Path:
    """GitHub substitute; public source observer/terminal/finalizer stay real."""
    bin_dir = root / "provider-bin"
    bin_dir.mkdir()
    gh = bin_dir / "gh"
    gh.write_text('''#!/usr/bin/env python3
import json, sys
args = sys.argv[1:]
if args[:2] == ['run', 'list']:
    assert args[args.index('--repo') + 1] == 'example-org/repohub-gui'
    assert args[args.index('--workflow') + 1] in ('CI', '.github/workflows/ci.yaml')
    branch = args[args.index('--branch') + 1]
    first = 100 if branch == 'feature' else 200
    print(json.dumps([
        dict(databaseId=first, url=f'https://github.com/example-org/repohub-gui/actions/runs/{first}',
             headSha='abc123', headBranch=branch, workflowName='CI', status='completed', conclusion='cancelled',
             createdAt='2026-07-22T12:00:00Z', updatedAt='2026-07-22T12:20:00Z'),
        dict(databaseId=first+1, url=f'https://github.com/example-org/repohub-gui/actions/runs/{first+1}',
             headSha='def456', headBranch=branch, workflowName='CI', status='in_progress', conclusion=None,
             createdAt='2026-07-22T12:05:00Z')]))
elif args[:2] == ['run', 'view']:
    print(json.dumps({'jobs': []}))
elif args[:1] == ['api'] and '/compare/abc123...def456' in args[1]:
    print(json.dumps({'status': 'ahead'}))
else:
    print('unexpected provider request', file=sys.stderr)
    sys.exit(2)
''')
    gh.chmod(0o755)
    return bin_dir


class TestTaskFinalize(unittest.TestCase):
    def test_public_observer_terminal_and_authorized_finalizer_keep_proven_pending_hygiene(self):
        for stale_status in ("COMPLETED", "IN_PROGRESS"):
            with self.subTest(stale_status=stale_status), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                task = make_workspace(root, run_state="running", evidence=(
                    "PR #12 merged; local CI/build validation passed; final canonical smoke passed; "
                    "Release notes: fragment release-notes/unreleased/T0999.md added."))
                (root / ".agents/skills").mkdir(parents=True)
                subprocess.run(["git", "init", "-q", str(root)], check=True)
                subprocess.run(["git", "-C", str(root), "config", "user.name", "tester"], check=True)
                provider = write_replacement_provider(root)
                pr = root / "pr.json"
                pr.write_text(json.dumps({"number": 12, "url": "https://github.com/example-org/repohub-gui/pull/12",
                    "state": "MERGED", "headRefName": "feature", "headRefOid": "abc123", "baseRefName": "main",
                    "mergeCommit": {"oid": "abc123"}, "statusCheckRollup": [{"name": "Lint / Format / TS Build",
                    "workflowName": "CI", "status": stale_status, "conclusion": "CANCELLED" if stale_status == "COMPLETED" else None,
                    "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/100/job/1"}]}))
                env = {**os.environ, "PATH": str(provider) + os.pathsep + os.environ["PATH"],
                       "PIVAN_HARNESS_RUNTIME_ROOT": str(HARNESS_ROOT / "runtime")}
                def command(script, *args):
                    result = subprocess.run([sys.executable, str(HARNESS_ROOT / "runtime/agent" / script), *map(str, args)],
                                            cwd=root, env=env, capture_output=True, text=True, timeout=30)
                    self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                    return result.stdout
                command("rh-kanban-remote-ci.py", "register-pr-json", "--task", task, "--pr-json", pr, "--kind", "feature")
                result = json.loads(command("rh-kanban-remote-ci.py", "observe", "--workspace", root))
                self.assertEqual(result["failed"], 0)
                self.assertEqual(result["active"], 1)
                command("rh-kanban-remote-ci.py", "register-pr-json", "--task", task, "--pr-json", pr, "--kind", "base")
                command("rh-kanban-remote-ci.py", "observe", "--workspace", root)
                metadata = json.loads((task / "kanban.json").read_text())
                self.assertEqual(metadata["scheduler"]["runState"], "running")
                metadata["scheduler"]["runState"] = "succeeded"  # Disposable authorized close-ready declaration.
                (task / "kanban.json").write_text(json.dumps(metadata))
                before = (task / "kanban.json").read_bytes()
                output = command("rh-kanban-terminal-state.py", "--soft-exit", task, "--pr-json", pr)
                self.assertIn("RESULT: close-eligible", output)
                self.assertEqual((task / "kanban.json").read_bytes(), before)
                # Real pre-existing stopped scheduler remains a hard gate.
                metadata = json.loads(before)
                metadata["scheduler"]["runState"] = "failed"
                (task / "kanban.json").write_text(json.dumps(metadata))
                self.assertIn("RESULT: failed", command("rh-kanban-terminal-state.py", "--soft-exit", task, "--pr-json", pr))
                (task / "kanban.json").write_bytes(before)
                for gate in ("hosted-ci", "pause", "stop", "review", "local-failure", "no-note"):
                    guarded = json.loads(before)
                    if gate == "hosted-ci":
                        guarded["stopConditions"] = ["hosted-ci"]
                    elif gate == "pause":
                        guarded["scheduler"]["pauseRequested"] = True
                    elif gate == "stop":
                        guarded["scheduler"]["stopRequested"] = True
                    elif gate == "review":
                        guarded["hitlGates"]["reviewPr"] = True
                    elif gate == "local-failure":
                        guarded["handoffEvidence"] = "local validation failed; smoke failed"
                    else:
                        guarded["handoffEvidence"] = "local CI/build validation passed; final canonical smoke passed"
                    (task / "kanban.json").write_text(json.dumps(guarded))
                    self.assertNotIn("RESULT: close-eligible", command("rh-kanban-terminal-state.py", "--soft-exit", task, "--pr-json", pr), gate)
                (task / "kanban.json").write_bytes(before)
                gh = provider / "gh"
                original_provider = gh.read_text()
                for provider_fault in ("unavailable", "required-failure"):
                    gh.write_text("#!/usr/bin/env python3\nimport sys\nsys.exit(1)\n" if provider_fault == "unavailable" else original_provider.replace(
                        "{'jobs': []}", "{'jobs': [{'name': 'Lint / Format / TS Build', 'status': 'completed', 'conclusion': 'failure', 'url': None}]}"))
                    # Registered failures/history are default async ownership, not green replacement proof.
                    self.assertIn("RESULT: close-eligible", command("rh-kanban-terminal-state.py", "--soft-exit", task, "--pr-json", pr), provider_fault)
                    explicit = json.loads(before)
                    explicit["stopConditions"] = ["hosted-ci"]
                    (task / "kanban.json").write_text(json.dumps(explicit))
                    self.assertIn("RESULT: failed", command("rh-kanban-terminal-state.py", "--soft-exit", task, "--pr-json", pr), provider_fault)
                    (task / "kanban.json").write_bytes(before)
                gh.write_text(original_provider)
                independent = json.loads(pr.read_text())
                independent["statusCheckRollup"].append({"name": "Independent check", "status": "COMPLETED", "conclusion": "FAILURE"})
                original_pr = pr.read_text()
                pr.write_text(json.dumps(independent))
                self.assertIn("RESULT: failed", command("rh-kanban-terminal-state.py", "--soft-exit", task, "--pr-json", pr))
                pr.write_text(original_pr)
                output = command("rh-task-finalize.py", task, "--close-authorized", "--pr-json", pr)
                self.assertIn("RESULT: finalized", output)
                persisted = json.loads((task / "kanban.json").read_text())
                self.assertEqual(persisted["currentLane"], "Done")
                self.assertTrue(persisted["remoteCi"]["activeRequests"])
                self.assertTrue(all(item["state"] == "pending" for item in persisted["remoteCi"]["activeRequests"]))
                self.assertEqual({item["conclusion"] for item in persisted["remoteCi"]["runHistory"]}, {"cancelled"})
                self.assertFalse((task / ".lock").exists())
                validate_mod.validate(persisted, profile="active")

    def finalize_workspace(self, **kwargs):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root, **kwargs)
        ctx = mod.resolve_context(v1)
        return tmp, root, v1, mod.finalize(ctx, close_authorized=True, current_owner="tester")

    def test_summary_free_and_stale_summary_keep_independent_phase_readiness(self):
        for summary in ["", "## 👉 What's left\n- [x] Phase 9 — Stale\n\n"]:
            for box, expected in [("x", "finalized"), (" ", "needs-operator")]:
                with self.subTest(summary=summary, box=box), tempfile.TemporaryDirectory() as tmp:
                    task = make_workspace(Path(tmp), phase_box=box)
                    path = task / "checklist.md"
                    content = path.read_text().replace("## 👉 What's left\n\n- Close the task.\n\n", summary)
                    path.write_text(content)
                    result = mod.finalize(mod.resolve_context(task), close_authorized=True, current_owner="tester")
                    self.assertEqual(result.outcome, expected)
                    if box == " ":
                        self.assertIn("unchecked phase", " ".join(result.blockers))
                        self.assertEqual(path.read_text(), content)
                    else:
                        self.assertEqual(path.read_text(), content.replace("## Status: 🟡 In progress", "## Status: ✅ Done"))

    def test_close_eligible_finalization_marks_done_syncs_and_removes_lock(self):
        tmp, root, v1, result = self.finalize_workspace()
        try:
            self.assertEqual(result.outcome, "finalized")
            self.assertFalse((v1 / ".lock").exists())
            checklist = (v1 / "checklist.md").read_text()
            kanban = json.loads((v1 / "kanban.json").read_text())
            self.assertIn("## Status: ✅ Done", checklist)
            self.assertIn("**Progress:** █████████░  90%", checklist)  # legacy bytes unchanged
            self.assertEqual(kanban["currentLane"], "Done")
            self.assertEqual(kanban["scheduler"]["runState"], "succeeded")
            self.assertIn("PR #12 merged", kanban["handoffEvidence"])
            validate_mod.validate(kanban)
            self.assertEqual(
                set(kanban["transitions"][-1]),
                {"at", "fromLane", "toLane", "reason"},
            )
            self.assertEqual(kanban["transitions"][-1]["toLane"], "Done")
            self.assertIn("| T0999 |", (root / "epics" / "E9999-fixture" / "INDEX.md").read_text())
            self.assertIn("✅ Done", (root / "epics" / "E9999-fixture" / "INDEX.md").read_text())
        finally:
            tmp.cleanup()

    def test_bounded_evidence_finalization_still_requires_authority_and_gates(self):
        evidence = ("PR #12 merged; local CI/build validation passed; No failed checks; "
                    "offline failure smoke passed; healthy/failure smoke passed; Release notes: fragment added.")
        for authorized, suffix, phase_box, expected in [
            (True, "", "x", "finalized"),
            (False, "", "x", "needs-operator"),
            (True, "; final smoke failed", "x", "failed"),
            (True, "", " ", "needs-operator"),
        ]:
            with self.subTest(authorized=authorized, suffix=suffix, phase_box=phase_box), tempfile.TemporaryDirectory() as tmp:
                task = make_workspace(Path(tmp), evidence=evidence + suffix, phase_box=phase_box)
                result = mod.finalize(mod.resolve_context(task), close_authorized=authorized, current_owner="tester")
                self.assertEqual(result.outcome, expected)
                self.assertEqual((task / ".lock").exists(), expected != "finalized")
                self.assertEqual("## Status: ✅ Done" in (task / "checklist.md").read_text(), expected == "finalized")
                if expected == "finalized":
                    self.assertEqual(result.terminal_result, "close-eligible")
                    kanban = json.loads((task / "kanban.json").read_text())
                    self.assertEqual(kanban["currentLane"], "Done")
                    validate_mod.validate(kanban)

    def test_compound_negation_finalization_preserves_close_gates(self):
        evidence = (
            "PR #12 merged; local CI/build validation passed; Release notes: fragment added. "
            "Final smoke passed; no observed failure; No known failed hosted checks. "
            "No manual release/deploy, protected-branch or failed-check bypasses. "
            "no manual release/install, protected push or guardrail bypass."
        )
        for authorized, suffix, phase_box, expected in [
            (True, "", "x", "finalized"),
            (False, "", "x", "needs-operator"),
            (True, " Final smoke failed.", "x", "failed"),
            (True, " CI failed.", "x", "failed"),
            (True, " Admin bypass was used.", "x", "failed"),
            (True, "", " ", "needs-operator"),
        ]:
            with self.subTest(authorized=authorized, suffix=suffix, phase_box=phase_box), tempfile.TemporaryDirectory() as tmp:
                task = make_workspace(Path(tmp), evidence=evidence + suffix, phase_box=phase_box)
                result = mod.finalize(mod.resolve_context(task), close_authorized=authorized, current_owner="tester")
                self.assertEqual(result.outcome, expected)
                self.assertEqual((task / ".lock").exists(), expected != "finalized")
                self.assertEqual("## Status: ✅ Done" in (task / "checklist.md").read_text(), expected == "finalized")
                if expected == "finalized":
                    self.assertEqual(result.terminal_result, "close-eligible")
                    validate_mod.validate(json.loads((task / "kanban.json").read_text()))

    def test_t1197_recorded_evidence_finalization_preserves_close_gates(self):
        fixtures = json.loads((HARNESS_ROOT / "tests/fixtures/t1197-recorded-evidence.json").read_text())
        evidence = "PR #12 merged; Release notes: fragment added.\n" + "\n".join(fixtures.values())
        for authorized, suffix, phase_box, expected in [
            (True, "", "x", "finalized"), (False, "", "x", "needs-operator"),
            (True, "\nFinal smoke failed.", "x", "failed"),
            (True, "\nRuntime error.", "x", "failed"),
            (True, "\nAdmin bypass used.", "x", "failed"),
            (True, "", " ", "needs-operator"),
        ]:
            with self.subTest(authorized=authorized, suffix=suffix, phase=phase_box), tempfile.TemporaryDirectory() as tmp:
                task = make_workspace(Path(tmp), evidence=evidence + suffix, phase_box=phase_box)
                before = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
                result = mod.finalize(mod.resolve_context(task), close_authorized=authorized, current_owner="tester")
                self.assertEqual(result.outcome, expected, result.blockers)
                self.assertEqual("## Status: ✅ Done" in (task / "checklist.md").read_text(), expected == "finalized")
                if expected != "finalized":
                    self.assertEqual(before, {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()})
                else:
                    self.assertEqual(result.terminal_result, "close-eligible")
                    validate_mod.validate(json.loads((task / "kanban.json").read_text()))

    def test_scoped_omission_finalization_preserves_authority_and_failure_gates(self):
        evidence = (
            "PR #12 merged; local validation passed; Release notes: fragment added.\n"
            "no manual release/install/restart, direct protected pushes or failed-guardrail bypass.\n"
            "Smoke: skipped — explicit operator override in plan.md"
        )
        plan = (HARNESS_ROOT / "tests/fixtures/t1186-smoke-override-plan.md").read_text()
        for authorized, plan_present, suffix, phase_box, expected in [
            (True, True, "", "x", "finalized"),
            (False, True, "", "x", "needs-operator"),
            (True, False, "", "x", "failed"),
            (True, True, "\nFinal smoke failed.", "x", "failed"),
            (True, True, "\nCI failed.", "x", "failed"),
            (True, True, "\nAdmin bypass performed.", "x", "failed"),
            (True, True, "", " ", "needs-operator"),
        ]:
            with self.subTest(authorized=authorized, plan=plan_present, suffix=suffix, phase=phase_box), tempfile.TemporaryDirectory() as tmp:
                task = make_workspace(Path(tmp), evidence=evidence + suffix, phase_box=phase_box)
                checklist = task / "checklist.md"
                checklist.write_text(checklist.read_text().replace("Fixture work complete.", "Required final smoke omitted by recorded authority."))
                if plan_present:
                    (task / "plan.md").write_text(plan)
                result = mod.finalize(mod.resolve_context(task), close_authorized=authorized, current_owner="tester")
                self.assertEqual(result.outcome, expected, result.blockers)
                self.assertEqual((task / ".lock").exists(), expected != "finalized")
                self.assertEqual("## Status: ✅ Done" in checklist.read_text(), expected == "finalized")
                if expected == "finalized":
                    self.assertEqual(result.terminal_result, "close-eligible")
                    kanban = json.loads((task / "kanban.json").read_text())
                    self.assertIn("Smoke: skipped", kanban["handoffEvidence"])
                    self.assertNotIn("smoke passed", kanban["handoffEvidence"].lower())
                    self.assertFalse(result.hosted_ci_override_used)
                    validate_mod.validate(kanban)

    def test_scenario_list_finalization_preserves_close_gates(self):
        evidence = (
            "PR #12 merged; local CI/build validation passed; Release notes: fragment added. "
            "Final smoke passed: isolated Tauri normal/narrow/wrapped/error and adjacent About; "
            "five screenshots inspected and committed."
        )
        for authorized, suffix, phase_box, expected in [
            (True, "", "x", "finalized"),
            (False, "", "x", "needs-operator"),
            (True, " Final smoke failed.", "x", "failed"),
            (True, " CI failed.", "x", "failed"),
            (True, "", " ", "needs-operator"),
        ]:
            with self.subTest(authorized=authorized, suffix=suffix, phase_box=phase_box), tempfile.TemporaryDirectory() as tmp:
                task = make_workspace(Path(tmp), evidence=evidence + suffix, phase_box=phase_box)
                result = mod.finalize(mod.resolve_context(task), close_authorized=authorized, current_owner="tester")
                self.assertEqual(result.outcome, expected)
                self.assertEqual((task / ".lock").exists(), expected != "finalized")
                self.assertEqual("## Status: ✅ Done" in (task / "checklist.md").read_text(), expected == "finalized")
                if expected == "finalized":
                    self.assertEqual(result.terminal_result, "close-eligible")
                    kanban = json.loads((task / "kanban.json").read_text())
                    self.assertEqual(kanban["currentLane"], "Done")
                    validate_mod.validate(kanban)

    def test_finalization_accepts_stale_pending_pr_metadata_with_successful_history(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        remote_ci = {
            "activeRequests": [],
            "runHistory": [{
                "runId": 31367651782,
                "repository": {"owner": "example-org", "name": "repohub-gui"},
                "branch": "feature",
                "status": "completed",
                "conclusion": "success",
                "requestIds": ["E9999-T0999-example-org-repohub-gui-feature-abc123"],
                "epicId": "E9999",
                "taskId": "T0999",
            }],
        }
        v1 = make_workspace(
            root,
            evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment release-notes/unreleased/T0999.md added.",
            last_outcome="Local ci:local-full passed; release-note decision recorded; remote CI active request completed successfully.",
            repositories=[{
                "name": "repohub-gui",
                "baseBranch": "main",
                "featureBranch": "feature",
                "deployTarget": None,
                "pullRequests": [{
                    "number": 12,
                    "url": "https://github.com/example-org/repohub-gui/pull/12",
                    "state": "merged",
                    "ci": "feature CI succeeded",
                    "taskLink": "present",
                }],
            }],
            remote_ci=remote_ci,
        )
        pr_json = v1 / "tmp" / "pr-12-stale.json"
        pr_json.parent.mkdir()
        pr_json.write_text(json.dumps({
            "number": 12,
            "state": "MERGED",
            "url": "https://github.com/example-org/repohub-gui/pull/12",
            "headRefName": "feature",
            "mergedAt": "2026-08-10T07:53:51Z",
            "mergeCommit": {"oid": "merge-sha"},
            "statusCheckRollup": [
                {"name": "Frontend Tests (Vitest 1/2)", "status": "IN_PROGRESS", "conclusion": "", "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/31367651782/job/101"},
                {"name": "Frontend Tests (Vitest 2/2)", "status": "IN_PROGRESS", "conclusion": "", "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/31367651782/job/102"},
            ],
        }) + "\n")
        original_register = mod.register_base_remote_ci
        mod.register_base_remote_ci = lambda ctx, pr_json, result: True
        try:
            ctx = mod.resolve_context(v1)
            result = mod.finalize(ctx, close_authorized=True, pr_json=pr_json, current_owner="tester")
            self.assertEqual(result.outcome, "finalized")
            self.assertEqual(result.terminal_result, "close-eligible")
            self.assertFalse((v1 / ".lock").exists())
        finally:
            mod.register_base_remote_ci = original_register
            tmp.cleanup()

    def test_finalization_records_operator_approved_hosted_ci_override(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(
            root,
            evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment release-notes/unreleased/T0999.md added. Operator explicitly approved ignoring hosted GitHub Validate CI failure.",
            last_outcome="Ordinary PR merge completed without protected-branch bypass; operator-approved hosted-CI override recorded.",
        )
        pr_json = v1 / "tmp" / "pr-12-failed-hosted.json"
        pr_json.parent.mkdir()
        pr_json.write_text(json.dumps({
            "number": 12,
            "state": "MERGED",
            "url": "https://github.com/example-org/repohub-gui/pull/12",
            "headRefName": "feature",
            "mergedAt": "2026-08-10T07:53:51Z",
            "mergeCommit": {"oid": "merge-sha"},
            "statusCheckRollup": [
                {"name": "Validate", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/31367651782/job/101"},
            ],
        }) + "\n")
        original_register = mod.register_base_remote_ci
        mod.register_base_remote_ci = lambda ctx, pr_json, result: True
        try:
            ctx = mod.resolve_context(v1)
            result = mod.finalize(ctx, close_authorized=True, pr_json=pr_json, current_owner="tester")
            self.assertEqual(result.outcome, "finalized")
            self.assertEqual(result.terminal_result, "close-eligible")
            self.assertTrue(result.hosted_ci_override_used)
            kanban = json.loads((v1 / "kanban.json").read_text())
            self.assertIn("operator-approved hosted-CI override", kanban["handoffEvidence"])
            self.assertTrue(any("hosted-CI override" in item for item in result.changed))
        finally:
            mod.register_base_remote_ci = original_register
            tmp.cleanup()

    def assert_pending_pr_finalizes(self, *, task_link, ci, transitions=None):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(
            root,
            evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment release-notes/unreleased/T0999.md added.",
            last_outcome="Local ci:local-full passed; release-note decision recorded; hosted checks pending in app-owned remote CI.",
            repositories=[{
                "name": "repohub-gui",
                "baseBranch": "main",
                "featureBranch": "feature",
                "deployTarget": None,
                "pullRequests": [{
                    "number": 12,
                    "url": "https://github.com/example-org/repohub-gui/pull/12",
                    "state": "merged",
                    "ci": ci,
                    "taskLink": task_link,
                }],
            }],
            remote_ci={"activeRequests": [], "runHistory": []},
            transitions=transitions,
        )
        pr_json = v1 / "tmp" / "pr-12-pending.json"
        pr_json.parent.mkdir()
        pr_json.write_text(json.dumps({
            "number": 12,
            "state": "MERGED",
            "url": "https://github.com/example-org/repohub-gui/pull/12",
            "headRefName": "feature",
            "mergedAt": "2026-08-10T07:53:51Z",
            "mergeCommit": {"oid": "merge-sha"},
            "statusCheckRollup": [
                {"name": "Rust Clippy", "status": "IN_PROGRESS", "conclusion": "", "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/31367651782/job/101"},
                {"name": "Rust Build", "status": "IN_PROGRESS", "conclusion": "", "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/31367651782/job/102"},
            ],
        }) + "\n")
        original_register = mod.register_base_remote_ci
        mod.register_base_remote_ci = lambda ctx, pr_json, result: True
        try:
            ctx = mod.resolve_context(v1)
            result = mod.finalize(ctx, close_authorized=True, pr_json=pr_json, current_owner="tester")
            self.assertEqual(result.outcome, "finalized")
            self.assertEqual(result.terminal_result, "close-eligible")
            self.assertFalse((v1 / ".lock").exists())
        finally:
            mod.register_base_remote_ci = original_register
            tmp.cleanup()

    def test_finalization_accepts_repository_pr_body_backlink_pending_pr_metadata(self):
        self.assert_pending_pr_finalizes(
            task_link="included in PR body",
            ci="feature hosted CI pending as registered async hygiene",
        )

    def test_finalization_accepts_transition_registered_pending_pr_metadata(self):
        self.assert_pending_pr_finalizes(
            task_link="present",
            ci="feature hosted CI pending as registered async hygiene",
            transitions=[{
                "at": "2026-08-11T13:39:07+02:00",
                "fromLane": "Coding",
                "toLane": "Review/PR",
                "reason": "PR #12 opened for branch feature; task-pr registered feature remote CI request E9999-T0999-example-org-repohub-gui-feature-abc123.",
            }],
        )

    def test_finalization_accepts_task_linked_async_hygiene_pending_pr_metadata(self):
        self.assert_pending_pr_finalizes(
            task_link="present",
            ci="local CI green; hosted remote CI async hygiene (Rust Build pending at last one-shot check)",
            transitions=[{
                "at": "2026-08-19T13:06:16+02:00",
                "fromLane": "Coding",
                "toLane": "Review/PR",
                "reason": "PR #12 opened with task backlink, local CI/smoke/release-note evidence, head abc123; hosted feature CI currently in progress and registered for task-linked async hygiene.",
            }],
        )

    def test_close_finalization_repairs_stale_index_row_idempotently(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root)
        index_path = root / "epics" / "E9999-fixture" / "INDEX.md"
        index_path.write_text(index_path.read_text().replace("■■■■■■■■■□  90% | 🟡 In progress", "□□□□□□□□□□   0% | 🟡 Not started"))
        try:
            ctx = mod.resolve_context(v1)
            result = mod.finalize(ctx, close_authorized=True, current_owner="tester")
            self.assertEqual(result.outcome, "finalized")
            self.assertIn("synced INDEX.md row", result.changed)
            first = index_path.read_text()
            first_kanban = (v1 / "kanban.json").read_text()
            self.assertIn("■■■■■■■■■■ 100% | ✅ Done", first)

            second = mod.finalize(ctx, close_authorized=True, current_owner="tester")
            self.assertEqual(second.outcome, "finalized")
            self.assertEqual(index_path.read_text(), first)
            self.assertEqual((v1 / "kanban.json").read_text(), first_kanban)
            validate_mod.validate(json.loads(first_kanban))
        finally:
            tmp.cleanup()

    def test_needs_operator_result_does_not_remove_lock_or_mark_done(self):
        tmp, root, v1, result = self.finalize_workspace(
            lane="Review/PR",
            substate="PR open",
            run_state="needs-operator",
            evidence="PR #12 is open.",
            last_outcome="PR #12 is open.",
        )
        try:
            self.assertEqual(result.outcome, "needs-operator")
            self.assertTrue((v1 / ".lock").exists())
            self.assertIn("## Status: 🟡 In progress", (v1 / "checklist.md").read_text())
        finally:
            tmp.cleanup()

    def test_failed_terminal_result_does_not_remove_lock_or_mark_done(self):
        tmp, root, v1, result = self.finalize_workspace(
            lane="Coding",
            substate="Complete",
            run_state="succeeded",
            evidence="PR #12 merged.",
            last_outcome="Task complete.",
            phase_box="x",
        )
        try:
            self.assertEqual(result.outcome, "failed")
            self.assertTrue((v1 / ".lock").exists())
            self.assertIn("## Status: 🟡 In progress", (v1 / "checklist.md").read_text())
        finally:
            tmp.cleanup()

    def test_missing_checklist_fails_without_removing_lock(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root)
        (v1 / "checklist.md").unlink()
        try:
            ctx = mod.resolve_context(v1)
            result = mod.finalize(ctx, close_authorized=True)
            self.assertEqual(result.outcome, "failed")
            self.assertIn("missing checklist", result.blockers[0])
            self.assertTrue((v1 / ".lock").exists())
        finally:
            tmp.cleanup()

    def test_missing_status_fails_checklist_verify_without_removing_lock(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root)
        (v1 / "checklist.md").write_text("# Task T0999 — Fixture\n")
        try:
            ctx = mod.resolve_context(v1)
            result = mod.finalize(ctx, close_authorized=True)
            self.assertEqual(result.outcome, "failed")
            self.assertTrue(any("Status" in blocker for blocker in result.blockers))
            self.assertTrue((v1 / ".lock").exists())
        finally:
            tmp.cleanup()

    def test_metadata_free_cancelled_work_can_finalize_without_progress_writeback(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = make_workspace(root, kanban=False, phase_box="-")
            path = task / "checklist.md"
            text = path.read_text()
            text = "\n".join(line for line in text.splitlines() if not line.startswith("**Progress:**")) + "\n"
            path.write_text(text)
            result = mod.finalize(mod.resolve_context(task), close_authorized=True, current_owner="tester")
            self.assertEqual(result.outcome, "finalized")
            self.assertNotIn("**Progress:**", path.read_text())
            self.assertIn("## Status: ✅ Done", path.read_text())
            self.assertIn("100%", (task.parent / "INDEX.md").read_text())

    def test_rounded_hundred_still_blocks_real_pending_work(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = make_workspace(Path(tmp), kanban=False)
            path = task / "checklist.md"
            text = path.read_text().replace("- [x] Fixture work complete.", "\n".join(["- [x] Complete"] * 199 + ["- [ ] Pending"]))
            path.write_text(text)
            result = mod.finalize(mod.resolve_context(task), close_authorized=True, current_owner="tester")
            self.assertNotEqual(result.outcome, "finalized")
            self.assertIn("unchecked phase items", " ".join(result.blockers))
            self.assertEqual(path.read_text(), text)
            self.assertTrue((task / ".lock").exists())

    def test_non_kanban_in_progress_is_marked_done_then_synced_and_unlocked(self):
        tmp, root, v1, result = self.finalize_workspace(kanban=False)
        try:
            self.assertEqual(result.outcome, "finalized")
            self.assertFalse((v1 / ".lock").exists())
            checklist = (v1 / "checklist.md").read_text()
            self.assertIn("## Status: ✅ Done", checklist)
            self.assertIn("**Progress:** █████████░  90%", checklist)  # legacy bytes unchanged
            self.assertIn("✅ Done", (root / "epics" / "E9999-fixture" / "INDEX.md").read_text())
        finally:
            tmp.cleanup()

    def test_non_kanban_already_done_remains_compatible(self):
        tmp, root, v1, result = self.finalize_workspace(
            kanban=False,
            status="✅ Done",
            progress="██████████ 100%",
        )
        try:
            self.assertEqual(result.outcome, "finalized")
            self.assertFalse((v1 / ".lock").exists())
        finally:
            tmp.cleanup()

    def test_non_kanban_finalization_ignores_optional_pr_json_for_kanban_verifier(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(
            root,
            kanban=False,
            status="✅ Done",
            progress="██████████ 100%",
        )
        pr_json = root / "pr-12.json"
        pr_json.write_text(json.dumps({"number": 12, "state": "CLOSED", "merged": True}))
        try:
            result = mod.finalize(
                mod.resolve_context(v1),
                close_authorized=True,
                pr_json=pr_json,
                current_owner="tester",
            )
            self.assertEqual(result.outcome, "finalized")
            self.assertIsNone(result.terminal_result)
            self.assertFalse((v1 / ".lock").exists())
        finally:
            tmp.cleanup()

    def test_sync_failure_leaves_lock_in_place(self):
        tmp, root, v1, result = self.finalize_workspace(malformed_index=True)
        try:
            self.assertEqual(result.outcome, "failed")
            self.assertTrue((v1 / ".lock").exists())
            self.assertTrue(any("Canonical INDEX" in blocker for blocker in result.blockers))
        finally:
            tmp.cleanup()

    def test_safe_rerun_when_already_finalized_and_lock_absent(self):
        tmp, root, v1, result = self.finalize_workspace()
        try:
            self.assertEqual(result.outcome, "finalized")
            ctx = mod.resolve_context(v1)
            second = mod.finalize(ctx, close_authorized=True, current_owner="tester")
            self.assertEqual(second.outcome, "finalized")
            self.assertIn("lock already absent", second.changed)
            self.assertFalse((v1 / ".lock").exists())
        finally:
            tmp.cleanup()

    def test_foreign_lock_blocks_finalization_without_state_changes(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root, kanban=False)
        try:
            result = mod.finalize(
                mod.resolve_context(v1),
                close_authorized=True,
                current_owner="another-owner",
            )
            self.assertEqual(result.outcome, "blocked")
            self.assertTrue((v1 / ".lock").exists())
            self.assertIn("## Status: 🟡 In progress", (v1 / "checklist.md").read_text())
            self.assertIn("owned by tester", "\n".join(result.blockers))
        finally:
            tmp.cleanup()

    def test_close_authorization_flag_required(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root)
        try:
            ctx = mod.resolve_context(v1)
            result = mod.finalize(ctx, close_authorized=False)
            self.assertEqual(result.outcome, "needs-operator")
            self.assertTrue((v1 / ".lock").exists())
        finally:
            tmp.cleanup()

    def test_unchecked_phase_items_block_finalization(self):
        tmp, root, v1, result = self.finalize_workspace(phase_box=" ")
        try:
            self.assertEqual(result.outcome, "needs-operator")
            self.assertIn("unchecked phase", "\n".join(result.blockers))
            self.assertTrue((v1 / ".lock").exists())
        finally:
            tmp.cleanup()

    def test_finalization_unblocks_cross_epic_dependent_and_marks_not_started(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root, kanban=False)
        dependent = add_dependent_task(root, blockers=["E9999/T0999 — Waiting for fixture close"])
        try:
            result = mod.finalize(mod.resolve_context(v1), close_authorized=True, current_owner="tester")
            self.assertEqual(result.outcome, "finalized")
            self.assertFalse((v1 / ".lock").exists())
            content = (dependent / "checklist.md").read_text()
            self.assertIn("## Status: 🟡 Not started", content)
            self.assertNotIn("Blocked by: E9999/T0999", content)
            self.assertIn("unblocked E9998/T0123 from E9999/T0999", "\n".join(result.changed))
            index = (root / "epics" / "E9998-dependent" / "INDEX.md").read_text()
            self.assertIn("| T0123 |", index)
            self.assertIn("🟡 Not started", index)
        finally:
            tmp.cleanup()

    def test_kanban_finalization_unblocks_dependents_after_close_eligibility(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root, kanban=True)
        dependent = add_dependent_task(root, blockers=["E9999/T0999 — Waiting for Kanban close"])
        try:
            result = mod.finalize(mod.resolve_context(v1), close_authorized=True, current_owner="tester")
            self.assertEqual(result.outcome, "finalized")
            self.assertEqual(result.terminal_result, "close-eligible")
            self.assertFalse((v1 / ".lock").exists())
            self.assertIn("## Status: 🟡 Not started", (dependent / "checklist.md").read_text())
        finally:
            tmp.cleanup()

    def test_dependent_with_multiple_blockers_keeps_remaining_blocker_visible(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root, kanban=False)
        dependent = add_dependent_task(
            root,
            blockers=["E9999/T0999 — First blocker", "E0001/T0001 — Other blocker"],
        )
        try:
            result = mod.finalize(mod.resolve_context(v1), close_authorized=True, current_owner="tester")
            self.assertEqual(result.outcome, "finalized")
            content = (dependent / "checklist.md").read_text()
            self.assertIn("## Status: 🔴 Blocked", content)
            self.assertNotIn("Blocked by: E9999/T0999", content)
            self.assertIn("Blocked by: E0001/T0001 — Other blocker", content)
            index = (root / "epics" / "E9998-dependent" / "INDEX.md").read_text()
            self.assertIn("🔴 Blocked — ⛔ E0001/T0001", index)
        finally:
            tmp.cleanup()

    def test_dependent_unblock_preserves_nonmatching_and_noncanonical_text(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root, kanban=False)
        dependent = add_dependent_task(
            root,
            blockers=["E0001/T0001 — Other blocker"],
            notes="Prose mentions Blocked by: E9999/T0999 — not canonical because it is not a whole line.",
        )
        checklist_path = dependent / "checklist.md"
        checklist_path.write_text(
            checklist_path.read_text().replace(
                "Blocked by: E0001/T0001 — Other blocker\n",
                "Blocked by: E9999/T0999 — Matching blocker\n"
                "Blocked by: E0001/T0001 — Other blocker\n"
                "- Blocked by: E9999/T0999 — list prose should stay\n",
            )
        )
        try:
            result = mod.finalize(mod.resolve_context(v1), close_authorized=True, current_owner="tester")
            self.assertEqual(result.outcome, "finalized")
            content = checklist_path.read_text()
            self.assertNotIn("Blocked by: E9999/T0999 — Matching blocker", content)
            self.assertIn("Blocked by: E0001/T0001 — Other blocker", content)
            self.assertIn("- Blocked by: E9999/T0999 — list prose should stay", content)
            self.assertIn("Prose mentions Blocked by: E9999/T0999", content)
        finally:
            tmp.cleanup()

    def test_dependent_terminal_status_does_not_change_when_unblocked(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root, kanban=False)
        dependent = add_dependent_task(
            root,
            status="✅ Done",
            progress="■■■■■■■■■■ 100%",
            blockers=["E9999/T0999 — Stale blocker"],
        )
        try:
            result = mod.finalize(mod.resolve_context(v1), close_authorized=True, current_owner="tester")
            self.assertEqual(result.outcome, "finalized")
            content = (dependent / "checklist.md").read_text()
            self.assertIn("## Status: ✅ Done", content)
            self.assertNotIn("Blocked by: E9999/T0999", content)
        finally:
            tmp.cleanup()

    def test_dependent_verify_failure_leaves_completed_task_lock_in_place(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root, kanban=False)
        dependent = add_dependent_task(root, blockers=["E9999/T0999 — Waiting"])
        (dependent / "checklist.md").write_text(
            "# Task T0123 — Dependent\n\n"
            "## Status: 🔴 Blocked\n"
            "Blocked by: E9999/T0999 — Waiting\n"
            "**Epic:** E9998-dependent\n"
            "**Progress:** □□□□□□□□□□   0%\n"
        )
        try:
            result = mod.finalize(mod.resolve_context(v1), close_authorized=True, current_owner="tester")
            self.assertEqual(result.outcome, "failed")
            self.assertTrue((v1 / ".lock").exists())
            self.assertIn("dependent checklist verification failed", "\n".join(result.blockers))
        finally:
            tmp.cleanup()

    def test_dependent_sync_failure_leaves_completed_task_lock_in_place(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root, kanban=False)
        add_dependent_task(root, blockers=["E9999/T0999 — Waiting"], malformed_index=True)
        try:
            result = mod.finalize(mod.resolve_context(v1), close_authorized=True, current_owner="tester")
            self.assertEqual(result.outcome, "failed")
            self.assertTrue((v1 / ".lock").exists())
            self.assertIn("dependent progress sync failed", "\n".join(result.blockers))
        finally:
            tmp.cleanup()

    def test_dependent_unblock_idempotent_on_rerun(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root, kanban=False)
        dependent = add_dependent_task(root, blockers=["E9999/T0999 — Waiting"])
        try:
            first = mod.finalize(mod.resolve_context(v1), close_authorized=True, current_owner="tester")
            self.assertEqual(first.outcome, "finalized")
            dependent_content = (dependent / "checklist.md").read_text()
            second = mod.finalize(mod.resolve_context(v1), close_authorized=True, current_owner="tester")
            self.assertEqual(second.outcome, "finalized")
            self.assertEqual((dependent / "checklist.md").read_text(), dependent_content)
            self.assertFalse(any(item.startswith("unblocked E9998/T0123") for item in second.changed))
        finally:
            tmp.cleanup()


if __name__ == "__main__":
    unittest.main()
