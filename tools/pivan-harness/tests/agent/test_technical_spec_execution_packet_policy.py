#!/usr/bin/env python3
"""Structural checks for the T0636 technical-spec execution-packet policy.

These verify that the owning sections and routes exist, not their exact wording
(T1736: wording pins were removed in favour of structure and link integrity).
"""

from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[4]
BUNDLE = ROOT / "src-tauri/harness-skills"
RH_TASK = BUNDLE / ".agents/skills/task/SKILL.md"
RH_TASK_LIFECYCLE = BUNDLE / ".agents/skills/task/task-lifecycle.md"
DOCUMENTATION = BUNDLE / ".agents/skills/documentation/SKILL.md"


def section(text: str, heading: str) -> str:
    return text.split(f"{heading}\n", 1)[1].split("\n## ", 1)[0].split("\n### ", 1)[0]


class TechnicalSpecExecutionPacketPolicyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.rh_task = RH_TASK.read_text(encoding="utf-8")
        cls.execution = RH_TASK.with_name("task-execution.md").read_text(encoding="utf-8")
        cls.documentation = DOCUMENTATION.read_text(encoding="utf-8")
        cls.lifecycle = RH_TASK_LIFECYCLE.read_text(encoding="utf-8")
        cls.packet = DOCUMENTATION.read_text(encoding="utf-8").split("## Task packet\n", 1)[1].split("\n## ", 1)[0]

    def test_create_flow_routes_the_spec_decision_to_the_packet_owner(self) -> None:
        create = section(self.lifecycle, "## Create a new task")
        self.assertIn("tech-spec.md", create)
        self.assertIn("Technical specification: not applicable — <reason>", create)
        for route in (
            "../documentation/SKILL.md#task-packet",
            "#whole-packet-reconciliation",
            "#intent-first-engineering-formation",
        ):
            with self.subTest(route=route):
                self.assertIn(route, create)

    def test_packet_owner_sizes_the_packet_and_keeps_the_spec_shape(self) -> None:
        # A small change gets no spec; a spec uses these sections, the contract coders consume.
        self.assertIn("A small change gets a plan and a checklist only", self.packet)
        self.assertIn("Technical specification: not applicable — <reason>", self.packet)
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
                self.assertIn(name, self.packet)
        for owner in ("`plan.md`", "`tech-spec.md`", "`checklist.md`", "`trace.md`"):
            with self.subTest(owner=owner):
                self.assertIn(owner, self.packet)

    def test_packet_owner_routes_validation_defaults_to_their_owners(self) -> None:
        for route in (
            "../delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation",
            "../task/SKILL.md#unified-run-contract",
            "../task/SKILL.md#diagnosis-and-bounded-necessary-repair",
        ):
            with self.subTest(route=route):
                self.assertIn(route, self.packet)

    def test_activation_and_deviation_sections_exist(self) -> None:
        for heading, anchor in (
            ("## Task selection and activation", "task-selection-and-activation"),
            ("### Bounded implementation deviation", "bounded-implementation-deviation"),
        ):
            with self.subTest(heading=heading):
                self.assertIn(f"task-execution.md#{anchor}", section(self.rh_task, heading))
        activation = section(self.execution, "## Task selection and activation")
        self.assertIn("tech-spec.md", activation)
        self.assertIn(
            "#material-scope-changes-require-operator-approval",
            section(self.execution, "## Bounded implementation deviation"),
        )

    def test_skill_entry_routes_documented_rule_changes(self) -> None:
        # The entry routes authoring to its owner instead of duplicating the rule.
        owner = section(self.rh_task, "## Changing a documented rule")
        self.assertIn("../documentation/SKILL.md", owner)
        self.assertIn("before changing docs", owner)
        self.assertIn("State the rule in force", self.documentation)
        self.assertNotIn("### Nonredundant packet authoring", self.lifecycle)


if __name__ == "__main__":
    unittest.main()
