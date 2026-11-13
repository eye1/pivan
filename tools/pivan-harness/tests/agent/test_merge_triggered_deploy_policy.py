#!/usr/bin/env python3
"""Regression checks for T0147's E0001-owned merge-triggered CI/CD boundary.

The rh-task run contract must keep these concepts; exact wording is not pinned (T1736).
"""

from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[4]
RH_TASK = ROOT / "src-tauri/harness-skills/.agents/skills/rh-task/SKILL.md"


def run_contract() -> str:
    text = RH_TASK.read_text(encoding="utf-8")
    return text.split("## Unified run contract\n", 1)[1].split("\n## ", 1)[0].lower()


class MergeTriggeredDeployPolicyTests(unittest.TestCase):
    def test_skill_allows_checked_automatic_ci_cd_without_implicit_hitl(self) -> None:
        text = run_contract()
        for concept in (
            "push-triggered ci/cd",
            "review/pr or deploy hitl",
            "no-deploy policy",
            "task-pr-merge",
            "exact current head",
        ):
            with self.subTest(concept=concept):
                self.assertIn(concept, text)

    def test_skill_preserves_manual_fleet_and_bypass_stops(self) -> None:
        text = run_contract()
        for concept in (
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
