import importlib.util
import json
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


CHECKLIST = """# Task T999 — Fixture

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
    task = epic / "T999-fixture"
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
            "| T999 | [fixture](T999-fixture/checklist.md) | ■■■■■■■■■□  90% | 🟡 In progress |\n"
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
                    "transitions": [],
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


class TestTaskFinalize(unittest.TestCase):
    def finalize_workspace(self, **kwargs):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        v1 = make_workspace(root, **kwargs)
        ctx = mod.resolve_context(v1)
        return tmp, root, v1, mod.finalize(ctx, close_authorized=True, current_owner="tester")

    def test_close_eligible_finalization_marks_done_syncs_and_removes_lock(self):
        tmp, root, v1, result = self.finalize_workspace()
        try:
            self.assertEqual(result.outcome, "finalized")
            self.assertFalse((v1 / ".lock").exists())
            checklist = (v1 / "checklist.md").read_text()
            kanban = json.loads((v1 / "kanban.json").read_text())
            self.assertIn("## Status: ✅ Done", checklist)
            self.assertIn("**Progress:** ██████████ 100%", checklist)
            self.assertEqual(kanban["currentLane"], "Done")
            self.assertEqual(kanban["scheduler"]["runState"], "succeeded")
            self.assertIn("PR #12 merged", kanban["handoffEvidence"])
            validate_mod.validate(kanban)
            self.assertEqual(
                set(kanban["transitions"][-1]),
                {"at", "fromLane", "toLane", "reason"},
            )
            self.assertEqual(kanban["transitions"][-1]["toLane"], "Done")
            self.assertIn("| T999 |", (root / "epics" / "E9999-fixture" / "INDEX.md").read_text())
            self.assertIn("✅ Done", (root / "epics" / "E9999-fixture" / "INDEX.md").read_text())
        finally:
            tmp.cleanup()

    def test_finalization_accepts_stale_pending_pr_metadata_with_successful_history(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        remote_ci = {
            "activeRequests": [],
            "runHistory": [{
                "runId": 31367651782,
                "repository": {"owner": "spletnik", "name": "repohub-gui"},
                "branch": "feature",
                "status": "completed",
                "conclusion": "success",
                "requestIds": ["E9999-T999-spletnik-repohub-gui-feature-abc123"],
                "epicId": "E9999",
                "taskId": "T999",
            }],
        }
        v1 = make_workspace(
            root,
            evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment release-notes/unreleased/T999.md added.",
            last_outcome="Local ci:local-full passed; release-note decision recorded; remote CI active request completed successfully.",
            repositories=[{
                "name": "repohub-gui",
                "baseBranch": "main",
                "featureBranch": "feature",
                "deployTarget": None,
                "pullRequests": [{
                    "number": 12,
                    "url": "https://github.com/spletnik/repohub-gui/pull/12",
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
            "url": "https://github.com/spletnik/repohub-gui/pull/12",
            "headRefName": "feature",
            "mergedAt": "2026-08-10T07:53:51Z",
            "mergeCommit": {"oid": "merge-sha"},
            "statusCheckRollup": [
                {"name": "Frontend Tests (Vitest 1/2)", "status": "IN_PROGRESS", "conclusion": "", "detailsUrl": "https://github.com/spletnik/repohub-gui/actions/runs/31367651782/job/101"},
                {"name": "Frontend Tests (Vitest 2/2)", "status": "IN_PROGRESS", "conclusion": "", "detailsUrl": "https://github.com/spletnik/repohub-gui/actions/runs/31367651782/job/102"},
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
        (v1 / "checklist.md").write_text("# Task T999 — Fixture\n")
        try:
            ctx = mod.resolve_context(v1)
            result = mod.finalize(ctx, close_authorized=True)
            self.assertEqual(result.outcome, "failed")
            self.assertTrue(any("Status" in blocker for blocker in result.blockers))
            self.assertTrue((v1 / ".lock").exists())
        finally:
            tmp.cleanup()

    def test_non_kanban_in_progress_is_marked_done_then_synced_and_unlocked(self):
        tmp, root, v1, result = self.finalize_workspace(kanban=False)
        try:
            self.assertEqual(result.outcome, "finalized")
            self.assertFalse((v1 / ".lock").exists())
            checklist = (v1 / "checklist.md").read_text()
            self.assertIn("## Status: ✅ Done", checklist)
            self.assertIn("**Progress:** ██████████ 100%", checklist)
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


if __name__ == "__main__":
    unittest.main()
