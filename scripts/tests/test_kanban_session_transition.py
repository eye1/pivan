import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "kanban_session_transition.py"

SYNC_PROGRESS = r'''
import re
import sys
from pathlib import Path

root = Path.cwd()
epic_slug, task_id = sys.argv[1], sys.argv[2]
epic = root / "epics" / epic_slug
task_dir = next(epic.glob(f"{task_id}-*"))
checklist = sorted(task_dir.glob("v*/checklist.md"))[-1]
status = ""
progress = ""
for line in checklist.read_text().splitlines():
    if line.startswith("## Status:"):
        status = line[len("## Status:"):].strip()
    if line.startswith("**Progress:**"):
        progress = line[len("**Progress:**"):].strip()
if not status or not progress:
    raise SystemExit("missing checklist status/progress")
index = epic / "INDEX.md"
lines = []
changed = False
for line in index.read_text().splitlines():
    if line.startswith(f"| {task_id} |"):
        parts = line.split("|")
        parts[4] = f" {progress} "
        parts[5] = f" {status} "
        line = "|".join(parts)
        changed = True
    lines.append(line)
if changed:
    index.write_text("\n".join(lines) + "\n")
print(f"SYNC {epic_slug}/{task_id}")
'''


KANBAN = """# Kanban Metadata — T999 fixture

## Mode

**Last updated:** 2026-06-24 10:00

## Lane

**Current lane:** Coding
**Substate:** Running

## Handoff

**Next action:** Finish.
**Evidence:** pending

## Scheduler

**Run state:** running
**Last heartbeat:** 2026-06-24 10:00
**Last outcome:** pending

## Transitions
"""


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
            "# Task T999 — Fixture\n\n"
            "## Status: ✅ Done\n"
            "**Progress:** ██████████ 100%\n"
        )
        (v1 / "kanban.json").write_text(KANBAN)
        return v1

    def run_phase_transition(self, v1: Path, phase: str) -> subprocess.CompletedProcess[str]:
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
                "2026-06-24 10:05",
            ],
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=False,
        )

    def run_done_transition(self, v1: Path) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [
                sys.executable,
                str(SCRIPT),
                str(v1),
                "--phase",
                "done",
                "--next-action",
                "Closed.",
                "--evidence",
                "Done evidence recorded.",
                "--timestamp",
                "2026-06-24 10:05",
            ],
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=False,
        )

    def test_review_pr_transition_keeps_autonomous_run_running(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))

            result = self.run_phase_transition(v1, "review-pr")

            self.assertEqual(result.returncode, 0, result.stderr)
            kanban = (v1 / "kanban.json").read_text()
            self.assertIn("**Current lane:** Review/PR", kanban)
            self.assertIn("**Substate:** PR open", kanban)
            self.assertIn("**Run state:** running", kanban)

    def test_needs_operator_transition_remains_explicit_human_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))

            result = self.run_phase_transition(v1, "needs-operator")

            self.assertEqual(result.returncode, 0, result.stderr)
            kanban = (v1 / "kanban.json").read_text()
            self.assertIn("**Current lane:** Review/PR", kanban)
            self.assertIn("**Substate:** Needs operator", kanban)
            self.assertIn("**Run state:** needs-operator", kanban)

    def test_done_transition_syncs_index_row_and_is_idempotent(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            v1 = self.make_workspace(root)
            index = root / "epics" / "E9999-fixture" / "INDEX.md"

            first = self.run_done_transition(v1)
            self.assertEqual(first.returncode, 0, first.stderr)
            self.assertIn("SYNC E9999-fixture/T999", first.stdout)
            first_index = index.read_text()
            self.assertIn("██████████ 100% | ✅ Done", first_index)

            second = self.run_done_transition(v1)
            self.assertEqual(second.returncode, 0, second.stderr)
            self.assertEqual(index.read_text(), first_index)


if __name__ == "__main__":
    unittest.main()
