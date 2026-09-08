#!/usr/bin/env python3
"""Regression checks for T0147's E0001-owned merge-triggered CI/CD boundary."""

from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
RH_TASK = ROOT / "src-tauri/workspace-scaffold/.agents/skills/rh-task/SKILL.md"


class MergeTriggeredDeployPolicyTests(unittest.TestCase):
    def test_skill_allows_checked_automatic_ci_cd_without_implicit_hitl(self) -> None:
        text = RH_TASK.read_text(encoding="utf-8")
        for required in (
            "push-triggered CI/CD",
            "Review/PR or deploy/release HITL gate",
            "explicit no-deploy policy",
        ):
            with self.subTest(required=required):
                self.assertIn(required, text)

    def test_skill_preserves_manual_fleet_and_bypass_stops(self) -> None:
        text = RH_TASK.read_text(encoding="utf-8")
        for required in (
            "manual deploy/rerun/release",
            "fleet rollout/reprovision",
            "protected-branch bypass/direct-push",
            "known failed required CI/guardrails",
            "unregistered pending evidence",
            "conflicts",
            "unsafe branch state",
            "missing credentials/network",
        ):
            with self.subTest(required=required):
                self.assertIn(required, text)


if __name__ == "__main__":
    unittest.main()
