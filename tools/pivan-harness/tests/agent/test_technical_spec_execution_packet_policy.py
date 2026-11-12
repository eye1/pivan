#!/usr/bin/env python3
"""Regression checks for T0636 technical-spec execution-packet policy."""

from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[4]
BUNDLE = ROOT / "src-tauri/harness-skills"
RH_TASK = BUNDLE / ".agents/skills/rh-task/SKILL.md"
RH_TASK_LIFECYCLE = BUNDLE / ".agents/skills/rh-task/task-lifecycle.md"


class TechnicalSpecExecutionPacketPolicyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.rh_task = RH_TASK.read_text(encoding="utf-8")
        cls.lifecycle = RH_TASK_LIFECYCLE.read_text(encoding="utf-8")

    def test_lifecycle_creates_tech_spec_only_for_applicable_implementation_tasks(self) -> None:
        for required in (
            "Create `tech-spec.md` when the task's primary execution changes tracked application or harness implementation",
            "source code, tests, scripts, configuration, workflows, schemas, build/install behavior, or packaged runtime behavior",
            "Mixed tasks with implementation work are applicable",
            "Docs-only tasks, durable research/audit/report deliverables, and bounded mechanical/operational actions",
            "Technical specification: not applicable — <reason>",
            "instead of creating an empty artifact",
        ):
            with self.subTest(required=required):
                self.assertIn(required, self.lifecycle)

    def test_lifecycle_defines_nonduplicative_spec_shape_and_navigation(self) -> None:
        for required in (
            "navigation back to `checklist.md` and `plan.md`",
            "Execution outcome and guardrails",
            "Current behavior and evidence",
            "Target files and symbols",
            "Interfaces and data shapes",
            "Edge cases and rejected cases",
            "Open technical decisions",
            "Coder deviation authority",
            "should not duplicate the plan's acceptance criteria",
            "or technical specification",
            "any applicable `tech-spec.md` have nav links",
            "Do not invent unproven code details",
        ):
            with self.subTest(required=required):
                self.assertIn(required, self.lifecycle)

    def test_activation_uses_checklist_plus_spec_as_primary_packet_with_fallback(self) -> None:
        for required in (
            "applicable `tech-spec.md`",
            "read `checklist.md` plus `tech-spec.md` as the primary coder execution packet",
            "latest relevant `trace.md` delta",
            "Open `plan.md` and broader repo docs on demand",
            "If no technical specification exists because the task is exempt or predates the procedure",
            "existing `checklist.md`/`plan.md`/`trace.md` path",
        ):
            with self.subTest(required=required):
                self.assertIn(required, self.rh_task)

    def test_bounded_deviation_preserves_scope_acceptance_policy_and_safety(self) -> None:
        for required in (
            "Bounded implementation deviation",
            "repository evidence shows a safer, simpler, or more correct implementation",
            "task goal, scope, acceptance criteria, policy gates, and safety constraints",
            "Record minor adaptations in the next normal task-state update",
            "Update `tech-spec.md` and task state before phase completion or handoff",
            "Stop for clarification before changing scope, acceptance, public behavior not already authorized",
            "policy/safety boundaries, deploy/release authority, or another explicit human gate",
        ):
            with self.subTest(required=required):
                self.assertIn(required, self.rh_task)

    def test_lifecycle_owns_nonredundant_packet_authoring(self) -> None:
        section = self.lifecycle.split("### Nonredundant packet authoring\n", 1)[1].split("\n### ", 1)[0]
        for required in (
            "non-trivial redundancy",
            "`plan.md` owns intent, scope, acceptance, non-goals and rationale",
            "`tech-spec.md` owns the task-specific technical contract",
            "`checklist.md` owns\nactionable steps",
            "`trace.md` owns execution deltas",
            "The spec does not re-express acceptance",
            "the plan does not\nmirror checklist steps",
            "packets cite it instead of copying it",
            "task-specific deviations or stronger obligations",
            "required guardrails remain\ndiscoverable and binding",
            "not its full text",
            "never delete required content or guess a pointer",
            "not a size limit",
        ):
            with self.subTest(required=required):
                self.assertIn(required, section)
        create = self.lifecycle.split("## Create a new task\n", 1)[1].split("\n## ", 1)[0]
        # Spec validation guidance routes to standing owners instead of restating them.
        for route in (
            "SKILL.md#early-smoke-and-stable-head-validation",
            "SKILL.md#unified-run-contract",
            "SKILL.md#diagnosis-and-bounded-necessary-repair",
            "#nonredundant-packet-authoring",
        ):
            with self.subTest(route=route):
                self.assertIn(route, create)
        self.assertIn("not semantic deduplication", create)


if __name__ == "__main__":
    unittest.main()
