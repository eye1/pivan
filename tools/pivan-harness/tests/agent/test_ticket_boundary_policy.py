#!/usr/bin/env python3
"""Regression checks for T0149's repository-change-first ticket boundary."""

from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SCAFFOLD = ROOT / "src-tauri/workspace-scaffold"
AGENTS = SCAFFOLD / "AGENTS.md"
RH_TASK = ROOT / "src-tauri/harness-skills/.agents/skills/rh-task/SKILL.md"


class TicketBoundaryPolicyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.agents = AGENTS.read_text(encoding="utf-8").split(
            "### Ticket boundary: repository changes and safety-sensitive operations\n", 1
        )[1].split("\n### ", 1)[0]
        # rh-task delegates the detailed boundary to AGENTS rather than copying it.
        cls.rh_task = RH_TASK.read_text(encoding="utf-8").split(
            "## Ticket boundary for operational actions\n", 1
        )[1].split("\n## ", 1)[0]

    def test_t1_and_t2_use_repository_change_first_boundary(self) -> None:
        self.assertIn("any tracked content/state change", self.agents)
        self.assertIn("regardless of size", self.agents)
        self.assertIn("bookkeeping needs no second task", self.agents)
        self.assertIn("AGENTS' task boundary", self.rh_task)
        self.assertIn("**before** tracked changes", self.rh_task)
        self.assertIn("Bookkeeping needs no second task", self.rh_task)

    def test_unchanged_unlisted_gist_mirror_does_not_require_new_task(self) -> None:
        self.assertIn("unchanged accepted document", self.agents)
        self.assertIn("Unchanged authorized mirroring", self.rh_task)
        self.assertIn("authorized unlisted Gist", self.agents)
        self.assertIn("needs none only without new content/risk/gates/durable obligations", self.rh_task)

    def test_tracked_changes_and_safety_exceptions_remain_gated(self) -> None:
        required = (
            "durable reports/research/evidence",
            "tracked changes",
            "release/tag",
            "manual production/deploy",
            "visibility/policy/approval/safety decisions",
            "bypass requests",
            "Establish an owner if scope grows",
        )
        for phrase in required:
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.rh_task)
        self.assertIn("require a task and gates", self.agents)
        self.assertIn("protection/failed-guardrail bypass", self.agents)

    def test_read_only_inspection_and_mechanical_restart_are_lightweight(self) -> None:
        for phrase in (
            "bounded read-only inspection",
            "mechanical runbook restart",
            "needs none only without new content/risk/gates/durable obligations",
        ):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.rh_task)


if __name__ == "__main__":
    unittest.main()
