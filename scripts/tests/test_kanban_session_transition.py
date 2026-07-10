import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "kanban_session_transition.py"

SYNC_PROGRESS = r'''
import sys
from pathlib import Path
root = Path.cwd()
epic_slug, task_id = sys.argv[1], sys.argv[2]
epic = root / "epics" / epic_slug
task_dir = next(epic.glob(f"{task_id}-*"))
checklist = sorted(task_dir.glob("v*/checklist.md"))[-1]
status = progress = ""
for line in checklist.read_text().splitlines():
    if line.startswith("## Status:"):
        status = line[len("## Status:"):].strip()
    if line.startswith("**Progress:**"):
        progress = line[len("**Progress:**"):].strip()
index = epic / "INDEX.md"
lines = []
for line in index.read_text().splitlines():
    if line.startswith(f"| {task_id} |"):
        parts = line.split("|")
        parts[4] = f" {progress} "
        parts[5] = f" {status} "
        line = "|".join(parts)
    lines.append(line)
index.write_text("\n".join(lines) + "\n")
print(f"SYNC {epic_slug}/{task_id}")
'''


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
            "version": "v1",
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
        scripts = root / "scripts" / "agent"
        scripts.mkdir(parents=True)
        (scripts / "rh-sync-progress.py").write_text(SYNC_PROGRESS)
        epic = root / "epics" / "E9999-fixture"
        task = epic / "T999-fixture"
        v1 = task / "v1"
        v1.mkdir(parents=True)
        (epic / "INDEX.md").write_text(
            "# Fixture\n\n"
            "| # | Slug | Versions | Progress | Status |\n"
            "|---|---|---|---|---|\n"
            "| T999 | [fixture](T999-fixture/v1/checklist.md) | [v1](T999-fixture/v1/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |\n"
        )
        (v1 / "checklist.md").write_text(
            "# Task T999 — Fixture\n\n## Status: ✅ Done\n**Progress:** ██████████ 100%\n"
        )
        (v1 / "kanban.json").write_text(json.dumps(canonical_kanban(), indent=2) + "\n")
        return v1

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
                "featureBranch": "e0007-t542",
                "deployTarget": None,
                "pullRequests": [],
            })
            pr_one = json.dumps({
                "repository": "repohub-gui",
                "number": 410,
                "url": "https://github.com/spletnik/repohub-gui/pull/410",
                "state": "open",
                "ci": "pending",
                "taskLink": "checklist.md",
            })
            pr_two = json.dumps({
                "repository": "repohub-gui",
                "number": 411,
                "url": "https://github.com/spletnik/repohub-gui/pull/411",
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
            self.assertEqual(repository["featureBranch"], "e0007-t542")
            self.assertEqual([pr["number"] for pr in repository["pullRequests"]], [410, 411])

    def test_done_transition_syncs_index_row_and_is_idempotent(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            v1 = self.make_workspace(root)
            index = root / "epics" / "E9999-fixture" / "INDEX.md"
            first = self.run_transition(v1, "done")
            self.assertEqual(first.returncode, 0, first.stderr)
            self.assertIn("SYNC E9999-fixture/T999", first.stdout)
            first_index = index.read_text()
            self.assertIn("██████████ 100% | ✅ Done", first_index)
            second = self.run_transition(v1, "done")
            self.assertEqual(second.returncode, 0, second.stderr)
            self.assertEqual(index.read_text(), first_index)

    def test_rejects_legacy_json_shape(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            (v1 / "kanban.json").write_text(json.dumps({"currentLane": "Coding"}))
            result = self.run_transition(v1, "coding")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("rh-kanban-json-migrate.py", result.stderr)


if __name__ == "__main__":
    unittest.main()
