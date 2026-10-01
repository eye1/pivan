import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "kanban_session_transition.py"

def canonical_kanban():
    return {
        "schemaVersion": 1,
        "modeType": "Dispatcher-managed",
        "autonomyLevel": "A3",
        "ownerSession": None,
        "lastUpdated": "2026-06-24T10:00:00Z",
        "allowedActions": [],
        "forbiddenActions": [],
        "timeBudget": None,
        "stopConditions": [],
        "lanePersona": None,
        "hitlGates": {"qaManualSmoke": False, "reviewPr": False},
        "currentLane": "Coding",
        "substate": "Running",
        "returnCount": 0,
        "targetReturnLane": None,
        "repositories": [],
        "guardrails": [],
        "handoffNextAction": "Finish.",
        "handoffResumePrompt": None,
        "handoffEvidence": None,
        "transitions": [],
        "pushback": None,
        "scheduler": {
            "runState": "running",
            "runId": "run-1",
            "attempt": 1,
            "controller": "test",
            "taskPath": "/ws/task",
            "version": None,
            "piSession": None,
            "piSessionName": None,
            "piSessionPath": None,
            "continuationOf": None,
            "executionModel": None,
            "sessionCostUsd": None,
            "started": "2026-06-24T10:00:00Z",
            "deadline": None,
            "lastHeartbeat": "2026-06-24T10:00:00Z",
            "pauseRequested": None,
            "stopRequested": None,
            "stopReason": None,
            "lastOutcome": None,
        },
        "warnings": [],
        "historicalExecutionEvidence": [],
    }


def current_kanban():
    metadata = canonical_kanban()
    metadata.update(schemaVersion=3, phaseDeclaredAt=None, substate="Working",
                    localValidation={"version": 2, "legacyFailure": None, "requirements": [], "observations": []})
    metadata["scheduler"].pop("deadline")
    metadata["hitlGates"]["deployRelease"] = False
    return metadata


class TestKanbanSessionTransition(unittest.TestCase):
    def make_workspace(self, root: Path) -> Path:
        (root / "AGENTS.md").write_text("# Fixture policy\n")
        (root / "README.md").write_text("# Fixture workspace\n")
        epic = root / "epics" / "E9999-fixture"
        task = epic / "T0999-fixture"
        task.mkdir(parents=True)
        (epic / "INDEX.md").write_text(
            "# Fixture\n\n"
            "| # | Slug | Checklist | Progress | Status |\n"
            "|---|---|---|---|---|\n"
            "| T0999 | [fixture](T0999-fixture/checklist.md) | root | □□□□□□□□□□   0% | 🟡 Not started |\n"
        )
        (task / "checklist.md").write_text(
            "# Task T0999 — Fixture\n\n## Status: 🟡 In progress\n**Epic:** E9999-fixture\n"
        )
        metadata = current_kanban()
        metadata["scheduler"]["taskPath"] = str(task)
        (task / "kanban.json").write_text(json.dumps(metadata, indent=2) + "\n")
        return task

    def run_transition(self, v1: Path, phase: str, *extra: str):
        return subprocess.run(
            [
                sys.executable,
                str(SCRIPT),
                str(v1),
                "--phase",
                phase,
                "--next-action",
                "Continue.",
                "--evidence",
                f"{phase} evidence recorded.",
                "--timestamp",
                "2026-06-24T10:05:00Z",
                *extra,
            ],
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=False,
        )


    def test_implementation_phase_alias_writes_canonical_coding(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            result = self.run_transition(v1, "implementation")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("Implementation -> Implementation", result.stdout)
            kanban = json.loads((v1 / "kanban.json").read_text())
            self.assertEqual(kanban["currentLane"], "Coding")
            self.assertEqual(kanban["substate"], "Working")
            self.assertEqual(kanban["scheduler"]["runState"], "running")
            self.assertEqual(kanban["transitions"], [])  # Same-state reaffirmation is not movement.
            self.assertNotIn("implementationStartedAt", kanban)
            self.assertEqual(kanban["phaseDeclaredAt"], "2026-06-24T10:05:00Z")

    def test_single_start_field_preserved_across_retries_and_non_start_updates(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_workspace(Path(tmp))
            path = task / "kanban.json"
            metadata = current_kanban()
            metadata["implementationStartedAt"] = "2026-06-24T09:00:00Z"
            metadata["transitions"] = [{"at": "2026-06-24T09:00:00Z", "fromLane": "Intake", "toLane": "Coding", "reason": "Started"}]
            path.write_text(json.dumps(metadata))
            for phase in ("implementation", "qa", "implementation", "needs-operator"):
                result = self.run_transition(task, phase)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(json.loads(path.read_text())["implementationStartedAt"], "2026-06-24T09:00:00Z")

    def test_reopen_only_history_is_not_an_original_start(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_workspace(Path(tmp))
            path = task / "kanban.json"
            metadata = canonical_kanban()
            metadata["transitions"] = [
                {"at": "2026-06-24T08:00:00Z", "toLane": "Done"},
                {"at": "2026-06-24T09:00:00Z", "fromLane": "Done", "toLane": "Coding", "reason": "Operator reopened"},
            ]
            path.write_text(json.dumps(metadata))
            before = path.read_bytes()
            result = self.run_transition(task, "implementation")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("Historical task profiles are read-only", result.stderr)
            self.assertEqual(path.read_bytes(), before)

    def test_historical_reordered_reopen_is_not_an_executable_start_grant(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_workspace(Path(tmp))
            path = task / "kanban.json"
            metadata = canonical_kanban()
            metadata["transitions"] = [
                {"at": "2026-06-24T09:00:00Z", "fromLane": "Done", "toLane": "Coding"},
                {"at": "2026-06-24T08:00:00Z", "fromLane": "Done", "toLane": "Done"},
                {"at": "2026-06-24T08:00:00Z", "phase": "implementation", "toLane": "Coding"},
            ]
            path.write_text(json.dumps(metadata))
            before = path.read_bytes()
            result = self.run_transition(task, "implementation")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("Historical task profiles are read-only", result.stderr)
            self.assertEqual(path.read_bytes(), before)

    def test_new_repository_sentinels_rejected_without_writes(self):
        for field, flag in (("baseBranch", "--base-branch"), ("featureBranch", "--feature-branch"), ("deployTarget", "--deploy-target")):
            for value in ("none", " N/A ", "pending", "unknown", ""):
                for json_input in (False, True):
                    with self.subTest(field=field, value=value, json_input=json_input), tempfile.TemporaryDirectory() as tmp:
                        task = self.make_workspace(Path(tmp))
                        before = (task / "kanban.json").read_bytes()
                        repo = {"name": "fixture", "baseBranch": "main", "featureBranch": "feature", "deployTarget": None, "pullRequests": []}
                        repo[field] = value
                        flags = ("--repository-json", json.dumps(repo)) if json_input else ("--repo", "fixture", flag, value)
                        result = self.run_transition(task, "implementation", *flags)
                        self.assertNotEqual(result.returncode, 0)
                        self.assertIn("null", result.stderr)
                        self.assertEqual((task / "kanban.json").read_bytes(), before)

    def test_repository_identifiers_and_json_null_preserved(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_workspace(Path(tmp))
            repo = {"name": "fixture", "baseBranch": "main", "featureBranch": "feature/none", "deployTarget": None, "pullRequests": []}
            result = self.run_transition(task, "implementation", "--repository-json", json.dumps(repo))
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads((task / "kanban.json").read_text())["repositories"], [repo])

    def test_legacy_non_start_update_does_not_invent_start(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_workspace(Path(tmp))
            result = self.run_transition(task, "needs-operator")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertNotIn("implementationStartedAt", json.loads((task / "kanban.json").read_text()))

    def test_preserved_first_start_reader_rejects_invalid_instants_without_mutation(self):
        for value in ("2026-06-24 10:00", "2026-02-30T10:00:00Z", "not-time", 5):
            with self.subTest(value=value), tempfile.TemporaryDirectory() as tmp:
                task = self.make_workspace(Path(tmp))
                path = task / "kanban.json"
                metadata = json.loads(path.read_text())
                metadata["implementationStartedAt"] = value
                path.write_text(json.dumps(metadata))
                before = path.read_bytes()
                result = self.run_transition(task, "qa")
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(path.read_bytes(), before)

    def test_phase_declaration_rejects_malformed_and_invalid_instants(self):
        for at in ("not-a-timestamp", "2026-02-30T10:00:00Z"):
            with tempfile.TemporaryDirectory() as tmp:
                task = self.make_workspace(Path(tmp))
                before = (task / "kanban.json").read_bytes()
                result = self.run_transition(task, "implementation", "--timestamp", at)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual((task / "kanban.json").read_bytes(), before)

    def test_historical_deadline_artifacts_are_never_rewritten_by_new_execution(self):
        fixture = json.loads((SCRIPT.parents[1] / "src/__tests__/fixtures/task-run-legacy.json").read_text())
        for value in (None, "2000-01-01T00:00:00Z", "2099-01-01T00:00:00Z", "bad", 42, {"invalid": True}):
            with self.subTest(value=value), tempfile.TemporaryDirectory() as tmp:
                task = self.make_workspace(Path(tmp))
                data = json.loads(json.dumps(fixture))
                data["scheduler"]["deadline"] = value
                (task / "kanban.json").write_text(json.dumps(data))
                before = (task / "kanban.json").read_bytes()
                result = self.run_transition(task, "needs-operator")
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Historical task profiles are read-only", result.stderr)
                self.assertEqual((task / "kanban.json").read_bytes(), before)

    def test_transition_preserves_optional_planning_session_cost(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            kanban_path = v1 / "kanban.json"
            metadata = json.loads(kanban_path.read_text())
            metadata["planningSessionCostUsd"] = 0.012345
            kanban_path.write_text(json.dumps(metadata, indent=2) + "\n")

            result = self.run_transition(v1, "implementation")

            self.assertEqual(result.returncode, 0, result.stderr)
            kanban = json.loads(kanban_path.read_text())
            self.assertEqual(kanban["planningSessionCostUsd"], 0.012345)

    def test_review_pr_transition_keeps_autonomous_run_running(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            result = self.run_transition(v1, "review-pr")
            self.assertEqual(result.returncode, 0, result.stderr)
            kanban = json.loads((v1 / "kanban.json").read_text())
            self.assertEqual(kanban["currentLane"], "Review/PR")
            self.assertEqual(kanban["substate"], "Working")
            self.assertEqual(kanban["scheduler"]["runState"], "running")
            self.assertEqual(kanban["transitions"][-1]["fromLane"], "Coding")

    def test_runner_merge_pending_requires_real_delivery_facts_not_partial_ci_records(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            kanban_path = v1 / "kanban.json"
            metadata = json.loads(kanban_path.read_text())
            metadata["remoteCi"] = {
                "activeRequests": [
                    {"kind": "feature", "state": "pending"},
                    {"kind": "base", "state": "pending"},
                ],
                "runHistory": [],
            }
            kanban_path.write_text(json.dumps(metadata, indent=2) + "\n")
            before = kanban_path.read_bytes()
            result = self.run_transition(v1, "runner-merge-pending")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("Delivery declaration refused", result.stderr)
            self.assertEqual(kanban_path.read_bytes(), before)

    def test_needs_operator_observation_cannot_settle_worker_or_invent_approval(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            result = self.run_transition(v1, "needs-operator")
            self.assertEqual(result.returncode, 0, result.stderr)
            kanban = json.loads((v1 / "kanban.json").read_text())
            self.assertEqual(kanban["substate"], "Working")
            self.assertEqual(kanban["scheduler"]["runState"], "running")
            self.assertEqual(kanban["hitlGates"], current_kanban()["hitlGates"])

    def test_multi_repo_and_multi_pr_updates_preserve_relationships(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            repo = json.dumps({
                "name": "repohub-gui",
                "baseBranch": "main",
                "featureBranch": "e0007-t0542",
                "deployTarget": None,
                "pullRequests": [],
            })
            pr_one = json.dumps({
                "repository": "repohub-gui",
                "number": 410,
                "url": "https://github.com/example-org/repohub-gui/pull/410",
                "state": "open",
                "ci": "pending",
                "taskLink": "checklist.md",
            })
            pr_two = json.dumps({
                "repository": "repohub-gui",
                "number": 411,
                "url": "https://github.com/example-org/repohub-gui/pull/411",
                "state": "merged",
                "ci": "passed",
                "taskLink": None,
            })
            result = self.run_transition(
                v1,
                "review-pr",
                "--repository-json",
                repo,
                "--pull-request-json",
                pr_one,
                "--pull-request-json",
                pr_two,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            kanban = json.loads((v1 / "kanban.json").read_text())
            repository = kanban["repositories"][0]
            self.assertEqual(repository["featureBranch"], "e0007-t0542")
            self.assertEqual([pr["number"] for pr in repository["pullRequests"]], [410, 411])

    def test_done_request_without_proof_leaves_all_lifecycle_state_unchanged(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_workspace(root)
            checklist = task / "checklist.md"
            checklist.write_text("# Task T0999 — Fixture\n\n## Status: 🟡 In progress\n**Progress:** ███████░░░ 70%\n")
            index = root / "epics" / "E9999-fixture" / "INDEX.md"
            original_index = index.read_text()
            original_checklist = checklist.read_text()
            original_metadata = (task / "kanban.json").read_bytes()
            for _ in range(2):
                result = self.run_transition(task, "done")
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Delivery declaration refused", result.stderr)
                self.assertEqual((task / "kanban.json").read_bytes(), original_metadata)
                self.assertEqual(index.read_text(), original_index)
                self.assertEqual(checklist.read_text(), original_checklist)

    def test_invalid_custom_tuple_and_stopped_resume_are_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_workspace(Path(tmp))
            path = task / "kanban.json"
            before = path.read_bytes()
            result = subprocess.run([
                sys.executable, str(SCRIPT), str(task), "--lane", "Done", "--substate", "Complete",
                "--run-state", "succeeded", "--next-action", "Close", "--evidence", "Claim",
            ], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(path.read_bytes(), before)
            metadata = json.loads(path.read_text())
            metadata["scheduler"]["stopRequested"] = True
            path.write_text(json.dumps(metadata))
            before = path.read_bytes()
            result = self.run_transition(task, "qa")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("Stop/pause", result.stderr)
            self.assertEqual(path.read_bytes(), before)

    def test_rejects_legacy_json_shape(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            (v1 / "kanban.json").write_text(json.dumps({"currentLane": "Coding"}))
            result = self.run_transition(v1, "coding")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("pivan-harness kanban-json-validate", result.stderr)


if __name__ == "__main__":
    unittest.main()
