#!/usr/bin/env python3
"""Structural checks for T0149's repository-change-first ticket boundary.

AGENTS.md owns the workspace rule and task carries the operational version.
These check that both sections exist and keep their key boundaries, not exact
wording (T1736 removed wording pins). T1767 makes the boundary operational-first:
workspace operations proceed, development and risky delivery need a task.
"""

from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[4]
SCAFFOLD = ROOT / "src-tauri/workspace-scaffold"
AGENTS = SCAFFOLD / "AGENTS.md"
RH_TASK = ROOT / "src-tauri/harness-skills/.agents/skills/task/SKILL.md"
EXECUTION = RH_TASK.with_name("task-execution.md")


def section(text: str, heading: str) -> str:
    return text.split(f"{heading}\n", 1)[1].split("\n#", 1)[0]


class TicketBoundaryPolicyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.agents = section(AGENTS.read_text(encoding="utf-8"), "### Ticket boundary")
        cls.entry = RH_TASK.read_text(encoding="utf-8")
        execution = EXECUTION.read_text(encoding="utf-8")
        cls.rh_task = section(execution, "## Ticket boundary for operational actions")
        cls.rh_task_publication = section(execution, "## Explicit workspace maintenance")

    def test_entry_requires_the_action_specific_owners(self) -> None:
        for heading, anchor in (
            ("## Ticket boundary for operational actions", "ticket-boundary-for-operational-actions"),
            ("## Explicit workspace maintenance", "explicit-workspace-maintenance"),
        ):
            with self.subTest(heading=heading):
                self.assertIn(f"task-execution.md#{anchor}", section(self.entry, heading))

    def test_both_owners_define_the_boundary(self) -> None:
        self.assertIn("tracked", self.agents)
        self.assertIn("tracked", self.rh_task)

    def test_safety_sensitive_operations_need_a_task(self) -> None:
        for text in (self.agents, self.rh_task):
            with self.subTest(owner=text[:30]):
                lowered = text.lower()
                for topic in ("release", "deploy", "production"):
                    self.assertIn(topic, lowered)

    def test_operations_proceed_and_development_needs_a_task(self) -> None:
        for text in (self.agents, self.rh_task):
            with self.subTest(owner=text[:30]):
                lowered = " ".join(text.lower().split())
                for operation in ("administration", "as supplied", "rebuild", "restart", "debugging"):
                    self.assertIn(operation, lowered)
                self.assertIn("developing or changing maintained implementation", lowered)
                # Trackedness alone is no longer the trigger, and publication stays explicit.
                self.assertNotIn("any tracked", lowered)
                self.assertIn("workspace-publish", lowered + self.rh_task_publication)

    def test_scripts_in_a_supplied_package_are_not_excluded_from_publication(self) -> None:
        lowered = " ".join(self.rh_task_publication.lower().split())
        self.assertIn("installed unchanged, scripts included", lowered)
        self.assertNotIn("non-code", lowered)
        self.assertIn("alone is not publication approval", lowered)

    def test_read_only_and_mechanical_work_stays_lightweight(self) -> None:
        for text in (self.agents, self.rh_task):
            with self.subTest(owner=text[:30]):
                lowered = text.lower()
                self.assertIn("read-only", lowered)
                self.assertIn("runbook", lowered)


if __name__ == "__main__":
    unittest.main()
