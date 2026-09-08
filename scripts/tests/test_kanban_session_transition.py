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
            "# Task T0999 — Fixture\n\n## Status: ✅ Done\n**Progress:** ██████████ 100%\n"
        )
        (task / "kanban.json").write_text(json.dumps(canonical_kanban(), indent=2) + "\n")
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
            self.assertEqual(kanban["substate"], "Running")
            self.assertEqual(kanban["scheduler"]["runState"], "running")
            self.assertEqual(kanban["transitions"][-1]["toLane"], "Coding")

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
            self.assertEqual(kanban["substate"], "PR open")
            self.assertEqual(kanban["scheduler"]["runState"], "running")
            self.assertEqual(kanban["transitions"][-1]["fromLane"], "Coding")

    def test_runner_merge_pending_transition_is_non_operator_review_pr_state(self):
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
            result = self.run_transition(v1, "runner-merge-pending")
            self.assertEqual(result.returncode, 0, result.stderr)
            kanban = json.loads((v1 / "kanban.json").read_text())
            self.assertEqual(kanban["currentLane"], "Review/PR")
            self.assertEqual(kanban["substate"], "Runner merge pending")
            self.assertEqual(kanban["scheduler"]["runState"], "running")
            self.assertEqual(kanban["remoteCi"]["activeRequests"][0]["state"], "merge-pending")
            self.assertEqual(kanban["remoteCi"]["activeRequests"][1]["state"], "pending")

    def test_needs_operator_transition_remains_explicit_human_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            result = self.run_transition(v1, "needs-operator")
            self.assertEqual(result.returncode, 0, result.stderr)
            kanban = json.loads((v1 / "kanban.json").read_text())
            self.assertEqual(kanban["substate"], "Needs operator")
            self.assertEqual(kanban["scheduler"]["runState"], "needs-operator")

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

    def test_done_transition_syncs_index_row_and_is_idempotent(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            v1 = self.make_workspace(root)
            index = root / "epics" / "E9999-fixture" / "INDEX.md"
            first = self.run_transition(v1, "done")
            self.assertEqual(first.returncode, 0, first.stderr)
            self.assertIn("task: T0999", first.stdout)
            self.assertIn("INDEX.md ✅", first.stdout)
            first_index = index.read_text()
            self.assertIn("■■■■■■■■■■ 100% | ✅ Done", first_index)
            second = self.run_transition(v1, "done")
            self.assertEqual(second.returncode, 0, second.stderr)
            self.assertEqual(index.read_text(), first_index)

    def test_rejects_legacy_json_shape(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            (v1 / "kanban.json").write_text(json.dumps({"currentLane": "Coding"}))
            result = self.run_transition(v1, "coding")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("pivan-harness kanban-json-validate", result.stderr)


if __name__ == "__main__":
    unittest.main()
