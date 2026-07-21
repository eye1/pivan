import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "kanban_completion_backfill.py"
spec = importlib.util.spec_from_file_location("kanban_completion_backfill", SCRIPT)
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)


def canonical_kanban(transitions=None, lane="Done"):
    return {
        "schemaVersion": 1,
        "modeType": "Dispatcher-managed",
        "autonomyLevel": "A3",
        "ownerSession": None,
        "lastUpdated": "2026-07-21T10:00:00Z",
        "allowedActions": [],
        "forbiddenActions": [],
        "timeBudget": None,
        "stopConditions": [],
        "lanePersona": None,
        "hitlGates": {"qaManualSmoke": False, "reviewPr": False},
        "currentLane": lane,
        "substate": "Complete" if lane == "Done" else "Running",
        "returnCount": 0,
        "targetReturnLane": None,
        "repositories": [],
        "guardrails": [],
        "handoffNextAction": "Done." if lane == "Done" else "Continue.",
        "handoffResumePrompt": None,
        "handoffEvidence": None,
        "transitions": transitions or [],
        "pushback": None,
        "scheduler": None,
        "warnings": [],
        "historicalExecutionEvidence": [],
    }


def make_task(root: Path, name: str, status="✅ Done", created="2026-07-20", trace=None, kanban=None):
    task = root / "epics" / "E0001-fixture" / name
    task.mkdir(parents=True)
    (task / "checklist.md").write_text(
        f"# Task\n\n## Status: {status}\n**Created at:** {created}\n**Progress:** ██████████ 100%\n"
    )
    if trace is not None:
        (task / "trace.md").write_text(trace)
    if kanban is not False:
        (task / "kanban.json").write_text(json.dumps(kanban or canonical_kanban(), indent=2) + "\n")
    return task


class TestKanbanCompletionBackfill(unittest.TestCase):
    def test_classification_precedence_and_malformed_done_count(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            make_task(root, "T001-valid", kanban=canonical_kanban([
                {"at": "not-a-date", "fromLane": "Review/PR", "toLane": "Done", "reason": "bad"},
                {"at": "2026-07-20T09:00:00Z", "fromLane": "Review/PR", "toLane": "Done", "reason": "good"},
            ]))
            make_task(root, "T002-trace", trace="### 2026-07-21 09:30 — closed\n")
            make_task(root, "T003-created", trace="no canonical headings\n")
            make_task(root, "T004-open", status="🟡 In progress")

            classes = [mod.classify_task(task) for task in mod.task_dirs(root)]
            by_name = {item.task_dir.name: item for item in classes}

            self.assertEqual(by_name["T001-valid"].category, "done-transition-present")
            self.assertEqual(by_name["T001-valid"].malformed_done_count, 1)
            self.assertEqual(by_name["T002-trace"].category, "trace-fallback-candidate")
            self.assertEqual(by_name["T003-created"].category, "created-date-fallback-candidate")
            self.assertEqual(by_name["T004-open"].category, "excluded-non-done")

    def test_apply_is_idempotent_and_uses_trace_before_created_date(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = make_task(
                root,
                "T001-trace",
                created="2026-07-19",
                trace="### 2026-07-20 16:45 — final sweep\n",
            )
            item = mod.classify_task(task)
            self.assertEqual(item.category, "trace-fallback-candidate")
            self.assertTrue(mod.write_backfill(item))
            first = json.loads((task / "kanban.json").read_text())
            self.assertEqual(len(first["transitions"]), 1)
            self.assertEqual(first["transitions"][-1]["toLane"], "Done")
            self.assertIn("trace-heading", first["transitions"][-1]["reason"])
            self.assertTrue(mod.write_backfill(mod.classify_task(task)) is False)
            second = json.loads((task / "kanban.json").read_text())
            self.assertEqual(second["transitions"], first["transitions"])

    def test_created_date_fallback_normalizes_to_rfc3339_local_noon(self):
        evidence = mod.normalize_creation_timestamp("2026-07-20")
        self.assertIsNotNone(evidence)
        self.assertIn("T12:00:00", evidence.at)
        self.assertRegex(evidence.at, r"2026-07-20T12:00:00(?:Z|[+-]\d{2}:\d{2})")

    def test_no_completion_evidence_when_done_has_no_deterministic_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = root / "epics" / "E0001-fixture" / "T001-empty"
            task.mkdir(parents=True)
            (task / "checklist.md").write_text("# Task\n\n## Status: ✅ Done\n")
            (task / "kanban.json").write_text(json.dumps(canonical_kanban(), indent=2) + "\n")
            item = mod.classify_task(task)
            self.assertEqual(item.category, "no-completion-evidence")


if __name__ == "__main__":
    unittest.main()
