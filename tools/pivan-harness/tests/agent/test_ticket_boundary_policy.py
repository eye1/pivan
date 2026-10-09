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
        cls.agents = AGENTS.read_text(encoding="utf-8")
        cls.rh_task = RH_TASK.read_text(encoding="utf-8")

    def test_t1_and_t2_use_repository_change_first_boundary(self) -> None:
        # Both maintained phrasings express the same repository-change-first
        # boundary; editorial compression must not invalidate the safety check.
        self.assertRegex(self.agents, r"changing tracked repository content or state|any tracked content/state change")
        self.assertIn("regardless of size", self.agents)
        self.assertRegex(self.agents, r"never require a second task|bookkeeping needs no second task")
        self.assertIn("Start with repository change", self.rh_task)
        self.assertIn("regardless of size", self.rh_task)
        self.assertIn("does not recursively require another", self.rh_task)

    def test_unchanged_unlisted_gist_mirror_does_not_require_new_task(self) -> None:
        self.assertIn("unchanged accepted document", self.agents)
        self.assertIn("unchanged accepted RFC", self.rh_task)
        self.assertIn("unlisted Gist", self.agents)
        self.assertIn("unlisted Gist needs no new task", self.rh_task)

    def test_tracked_changes_and_safety_exceptions_remain_gated(self) -> None:
        required = (
            "new repository report",
            "source edit",
            "release/tag",
            "manual deploy or production mutation",
            "public-visibility decision",
            "protected-branch exception",
            "failed-guardrail bypass",
        )
        for phrase in required:
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.rh_task)

    def test_read_only_inspection_and_mechanical_restart_are_lightweight(self) -> None:
        for phrase in (
            "Bounded read-only production inspection",
            "mechanical runbook restart",
            "need no new task",
        ):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.rh_task)


if __name__ == "__main__":
    unittest.main()
