#!/usr/bin/env python3
"""Structural checks for the T0636 technical-spec execution-packet policy.

These verify that the owning sections and routes exist, not their exact wording
(T1736: wording pins were removed in favour of structure and link integrity).
"""

from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[4]
BUNDLE = ROOT / "src-tauri/harness-skills"
RH_TASK = BUNDLE / ".agents/skills/rh-task/SKILL.md"
RH_TASK_LIFECYCLE = BUNDLE / ".agents/skills/rh-task/task-lifecycle.md"


def section(text: str, heading: str) -> str:
    return text.split(f"{heading}\n", 1)[1].split("\n## ", 1)[0].split("\n### ", 1)[0]


class TechnicalSpecExecutionPacketPolicyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.rh_task = RH_TASK.read_text(encoding="utf-8")
        cls.lifecycle = RH_TASK_LIFECYCLE.read_text(encoding="utf-8")

    def test_create_flow_owns_spec_decision_and_shape(self) -> None:
        create = section(self.lifecycle, "## Create a new task")
        self.assertIn("tech-spec.md", create)
        self.assertIn("Technical specification: not applicable — <reason>", create)
        # The ten spec sections are the contract consumed by coders.
        for name in (
            "Execution outcome and guardrails",
            "Current behavior and evidence",
            "Target files and symbols",
            "Required behavior",
            "Interfaces and data shapes",
            "Edge cases and rejected cases",
            "Tests and validation",
            "Compatibility, rollout, and observability",
            "Open technical decisions",
            "Coder deviation authority",
        ):
            with self.subTest(section=name):
                self.assertIn(name, create)

    def test_create_flow_routes_validation_defaults_to_their_owners(self) -> None:
        create = section(self.lifecycle, "## Create a new task")
        for route in (
            "SKILL.md#early-smoke-and-stable-head-validation",
            "SKILL.md#unified-run-contract",
            "SKILL.md#diagnosis-and-bounded-necessary-repair",
            "#nonredundant-packet-authoring",
            "#whole-packet-reconciliation",
            "#intent-first-engineering-formation",
        ):
            with self.subTest(route=route):
                self.assertIn(route, create)

    def test_activation_and_deviation_sections_exist(self) -> None:
        activation = section(self.rh_task, "## Task selection and activation")
        self.assertIn("tech-spec.md", activation)
        self.assertIn("### Bounded implementation deviation", self.rh_task)
        self.assertIn(
            "#material-scope-changes-require-operator-approval",
            section(self.rh_task, "### Bounded implementation deviation"),
        )

    def test_lifecycle_owns_nonredundant_packet_authoring(self) -> None:
        self.assertIn("### Nonredundant packet authoring", self.lifecycle)
        authoring = section(self.lifecycle, "### Nonredundant packet authoring")
        for owner in ("`plan.md`", "`tech-spec.md`", "`checklist.md`", "`trace.md`"):
            with self.subTest(owner=owner):
                self.assertIn(owner, authoring)

    def test_skill_entry_owns_documented_rule_changes(self) -> None:
        # The owner sits in the entry that implementation sessions read; the
        # on-demand lifecycle helper links to it instead of restating it.
        owner = section(self.rh_task, "## Changing a documented rule")
        self.assertIn("`repos.json`", owner)
        self.assertIn("task-lifecycle.md#nonredundant-packet-authoring", owner)
        self.assertIn(
            "SKILL.md#changing-a-documented-rule",
            section(self.lifecycle, "### Nonredundant packet authoring"),
        )


if __name__ == "__main__":
    unittest.main()
