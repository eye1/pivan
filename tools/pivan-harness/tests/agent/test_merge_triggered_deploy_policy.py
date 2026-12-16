#!/usr/bin/env python3

from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[4]
RH_TASK = ROOT / "src-tauri/harness-skills/.agents/skills/task/SKILL.md"


def execution_rule(heading: str) -> str:
    entry = RH_TASK.read_text(encoding="utf-8")
    contract = entry.split("## Unified run contract\n", 1)[1].split("\n### ", 1)[0]
    anchor = heading.lower().replace(" ", "-")
    assert f"(task-execution.md#{anchor})" in contract
    helper = RH_TASK.with_name("task-execution.md").read_text(encoding="utf-8")
    rule = helper.split(f"## {heading}\n", 1)[1].split("\n## ", 1)[0]
    return " ".join(rule.lower().split())


class MergeTriggeredDeployPolicyTests(unittest.TestCase):
    def test_skill_allows_checked_automatic_ci_cd_without_implicit_hitl(self) -> None:
        text = execution_rule("Checked PR merge")
        for concept in (
            "push-triggered ci/cd",
            "review/pr or deploy hitl",
            "(#action-specific-stops)",
            "task-pr-merge",
            "exact current head",
        ):
            with self.subTest(concept=concept):
                self.assertIn(concept, text)

    def test_skill_preserves_manual_fleet_and_bypass_stops(self) -> None:
        text = execution_rule("Action-specific stops")
        for concept in (
            "explicit no-deploy policy",
            "manual deploys, reruns or releases",
            "fleet rollout/reprovision",
            "protected-branch bypass or direct-push",
            "known failed required checks or guardrails",
            "pending evidence",
            "conflicts",
            "unsafe branch state",
            "missing credentials or network",
        ):
            with self.subTest(concept=concept):
                self.assertIn(concept, text)


if __name__ == "__main__":
    unittest.main()
