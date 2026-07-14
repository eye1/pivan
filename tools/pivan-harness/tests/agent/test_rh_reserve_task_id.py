"""Unit tests for scripts/agent/rh-reserve-task-id.py."""

import json
import os
import subprocess
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SCRIPT = HARNESS_ROOT / "runtime" / "agent" / "rh-reserve-task-id.py"


def make_epic(tmp: str) -> Path:
    epic = Path(tmp) / "E9999-test-epic"
    epic.mkdir(parents=True)
    (epic / "INDEX.md").write_text("| # | Task | Versions | Progress | Status |\n|---|---|---|---|---|\n")
    return epic


def run_reserve(epic: Path, slug: str) -> subprocess.CompletedProcess:
    env = os.environ.copy()
    env["PIVAN_WORKSPACE_ROOT"] = str(epic.parent)
    return subprocess.run(
        ["python3", str(SCRIPT), str(epic), slug, "--json"],
        env=env,
        text=True,
        capture_output=True,
        check=False,
    )


class TestReserveTaskId(unittest.TestCase):
    def test_reserves_first_id_and_creates_task_folder(self):
        with tempfile.TemporaryDirectory() as tmp:
            epic = make_epic(tmp)

            result = run_reserve(epic, "new-task")

            self.assertEqual(result.returncode, 0, result.stderr)
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T001")
            self.assertEqual(payload["version"], "v1")
            self.assertTrue((epic / "T001-new-task" / "v1").is_dir())

    def test_existing_folder_and_index_ids_are_skipped(self):
        with tempfile.TemporaryDirectory() as tmp:
            epic = make_epic(tmp)
            (epic / "T001-existing" / "v1").mkdir(parents=True)
            (epic / "INDEX.md").write_text(
                "| # | Task | Versions | Progress | Status |\n"
                "|---|---|---|---|---|\n"
                "| T002 | [indexed](T002-indexed) | [v1](T002-indexed/v1/checklist.md) | 0% | 🟡 Not started |\n"
            )

            result = run_reserve(epic, "next-task")

            self.assertEqual(result.returncode, 0, result.stderr)
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T003")
            self.assertTrue((epic / "T003-next-task" / "v1").is_dir())

    def test_duplicate_existing_folder_ids_fail_before_allocation(self):
        with tempfile.TemporaryDirectory() as tmp:
            epic = make_epic(tmp)
            (epic / "T005-one").mkdir()
            (epic / "T005-two").mkdir()

            result = run_reserve(epic, "new-task")

            self.assertEqual(result.returncode, 1)
            self.assertIn("Duplicate task IDs found", result.stderr)
            self.assertIn("filesystem folders: T005", result.stderr)
            self.assertFalse((epic / "T006-new-task").exists())

    def test_duplicate_existing_index_ids_fail_before_allocation(self):
        with tempfile.TemporaryDirectory() as tmp:
            epic = make_epic(tmp)
            (epic / "INDEX.md").write_text(
                "| # | Task | Versions | Progress | Status |\n"
                "|---|---|---|---|---|\n"
                "| T007 | [one](T007-one) | [v1](T007-one/v1/checklist.md) | 0% | 🟡 Not started |\n"
                "| T007 | [two](T007-two) | [v1](T007-two/v1/checklist.md) | 0% | 🟡 Not started |\n"
            )

            result = run_reserve(epic, "new-task")

            self.assertEqual(result.returncode, 1)
            self.assertIn("INDEX.md rows: T007", result.stderr)
            self.assertFalse((epic / "T008-new-task").exists())

    def test_invalid_inputs_fail_clearly(self):
        with tempfile.TemporaryDirectory() as tmp:
            epic = make_epic(tmp)

            bad_slug = run_reserve(epic, "Bad_Slug")
            bad_epic = run_reserve(Path(tmp) / "not-an-epic", "good-slug")

            self.assertEqual(bad_slug.returncode, 1)
            self.assertIn("Invalid slug", bad_slug.stderr)
            self.assertEqual(bad_epic.returncode, 1)
            self.assertIn("Invalid epic path", bad_epic.stderr)

    def test_concurrent_reservations_get_unique_ids(self):
        with tempfile.TemporaryDirectory() as tmp:
            epic = make_epic(tmp)

            def reserve_one(_: int) -> subprocess.CompletedProcess:
                return run_reserve(epic, "parallel-task")

            with ThreadPoolExecutor(max_workers=8) as executor:
                results = list(executor.map(reserve_one, range(8)))

            for result in results:
                self.assertEqual(result.returncode, 0, result.stderr)
            ids = sorted(json.loads(result.stdout)["task_id"] for result in results)
            self.assertEqual(ids, [f"T{n:03d}" for n in range(1, 9)])
            for n in range(1, 9):
                self.assertTrue((epic / f"T{n:03d}-parallel-task" / "v1").is_dir())


if __name__ == "__main__":
    unittest.main()
