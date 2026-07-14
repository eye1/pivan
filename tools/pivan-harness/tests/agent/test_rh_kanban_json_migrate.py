#!/usr/bin/env python3
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SPEC = importlib.util.spec_from_file_location("kanban_migrate", HARNESS_ROOT / "runtime/agent/rh-kanban-json-migrate.py")
mod = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = mod
assert SPEC.loader
SPEC.loader.exec_module(mod)


def legacy(**overrides):
    value = {
        "modeType": "Dispatcher-managed", "autonomyLevel": "A3", "ownerSession": None,
        "lastUpdated": "2026-07-10 09:00", "allowedActions": [], "forbiddenActions": [],
        "timeBudget": None, "stopConditions": [], "lanePersona": None,
        "hitlGates": {"qaManualSmoke": False, "reviewPr": False},
        "currentLane": "Coding", "substate": "Running", "returnCount": 0,
        "targetReturnLane": "none", "repos": ["repohub-gui"], "baseBranch": "main",
        "featureBranch": "feature", "pr": "pending", "prNumber": "pending",
        "prUrl": "pending", "prState": "pending", "prCi": "pending",
        "prTaskLink": "pending", "deployTarget": "none", "guardrails": [],
        "handoffNextAction": "continue", "handoffResumePrompt": None,
        "handoffEvidence": None, "transitions": [], "pushback": None,
        "scheduler": None, "warnings": [],
    }
    value.update(overrides)
    return value


class MigrationTests(unittest.TestCase):
    def test_single_repository_sentinels_and_types(self):
        result = mod.migrate(legacy(prNumber="42", prUrl="https://github.com/spletnik/repohub-gui/pull/42"))
        self.assertEqual(result["schemaVersion"], 1)
        self.assertEqual(result["lastUpdated"], "2026-07-10T09:00:00Z")
        repo = result["repositories"][0]
        self.assertEqual(repo["name"], "repohub-gui")
        self.assertEqual(repo["pullRequests"][0]["number"], 42)
        self.assertIsNone(repo["deployTarget"])

    def test_multi_repo_multi_pr_association_uses_urls(self):
        result = mod.migrate(legacy(
            repos=["km-repo-tasks", "repohub-gui"],
            featureBranch="km-repo-tasks: task/t1; repohub-gui: gui/t1",
            prUrl="https://github.com/spletnik/km-repo-tasks/pull/1; https://github.com/spletnik/repohub-gui/pull/2",
            prState="merged; open", prCi="passed; pending", prTaskLink="both PR bodies",
        ))
        repos = {repo["name"]: repo for repo in result["repositories"]}
        self.assertEqual(repos["km-repo-tasks"]["featureBranch"], "task/t1")
        self.assertEqual(repos["repohub-gui"]["pullRequests"][0]["number"], 2)
        self.assertEqual(repos["repohub-gui"]["pullRequests"][0]["state"], "open")

    def test_ambiguous_evidence_is_preserved_not_guessed(self):
        result = mod.migrate(legacy(repos=["one", "two"], featureBranch="unlabelled-feature"))
        self.assertTrue(any(item["field"] == "featureBranch" for item in result["historicalExecutionEvidence"]))
        self.assertTrue(all(repo["featureBranch"] is None for repo in result["repositories"]))

    def test_malformed_repo_prose_does_not_create_false_repository_records(self):
        result = mod.migrate(legacy(
            repos=[
                "spletnik/staffera-v2 (`repos/staffera-v2`",
                "all worktrees removed after merge)",
                "cloned to repos/_worktrees/repohub-gui/task-branch",
                "N/A — audit-only",
            ],
            warnings=["legacy parser warning"],
        ))
        self.assertEqual(
            [repository["name"] for repository in result["repositories"]],
            ["staffera-v2", "repohub-gui"],
        )
        self.assertEqual(result["warnings"], [])
        self.assertTrue(any(
            item["field"] == "warnings" for item in result["historicalExecutionEvidence"]
        ))

    def test_migration_is_idempotent(self):
        first = mod.migrate(legacy())
        self.assertEqual(mod.migrate(first), first)

    def test_unknown_legacy_key_fails_closed(self):
        with self.assertRaises(mod.MigrationError):
            mod.migrate(legacy(unexpected=True))

    def test_canonical_nested_unknown_key_fails_closed(self):
        canonical = mod.migrate(legacy())
        canonical["repositories"][0]["unexpected"] = True
        with self.assertRaises(mod.MigrationError):
            mod.migrate(canonical)

    def test_hitl_gate_evolution_is_lifecycle_aware(self):
        canonical = mod.migrate(legacy())
        canonical["hitlGates"]["deployRelease"] = False
        mod.validate(canonical, profile="terminal")

        canonical["hitlGates"]["customApproval"] = True
        diagnostics = []
        mod.validate(canonical, profile="active", diagnostics=diagnostics)
        self.assertTrue(any("customApproval" in item for item in diagnostics))
        with self.assertRaises(mod.MigrationError):
            mod.validate(canonical, profile="terminal")
        with self.assertRaises(mod.MigrationError):
            mod.validate(canonical, profile="not-started")

        canonical["hitlGates"]["customApproval"] = "yes"
        with self.assertRaises(mod.MigrationError):
            mod.validate(canonical, profile="active", diagnostics=[])

    def test_checklist_lifecycle_profile_fails_safe(self):
        with tempfile.TemporaryDirectory() as tmp:
            version = Path(tmp)
            checklist = version / "checklist.md"
            for status, expected in [
                ("🟡 In progress", "active"),
                ("🟡 Not started", "not-started"),
                ("✅ Done", "terminal"),
                ("❌ Cancelled", "terminal"),
                ("🔴 Blocked", "strict"),
            ]:
                checklist.write_text(f"# Task\n\n## Status: {status}\n")
                self.assertEqual(mod.lifecycle_profile(version / "kanban.json"), expected)
            checklist.unlink()
            self.assertEqual(mod.lifecycle_profile(version / "kanban.json"), "strict")

    def test_canonical_nested_types_and_enums_fail_closed(self):
        canonical = mod.migrate(legacy())
        canonical["scheduler"] = {
            "runState": "working", "runId": None, "attempt": None, "controller": None,
            "taskPath": None, "version": None, "piSession": None, "piSessionName": None,
            "piSessionPath": None, "continuationOf": None, "executionModel": None,
            "sessionCostUsd": None, "started": None, "deadline": None,
            "lastHeartbeat": None, "pauseRequested": None, "stopRequested": None,
            "stopReason": None, "lastOutcome": None,
        }
        with self.assertRaises(mod.MigrationError):
            mod.migrate(canonical)

        canonical = mod.migrate(legacy())
        canonical["hitlGates"]["qaManualSmoke"] = "yes"
        with self.assertRaises(mod.MigrationError):
            mod.migrate(canonical)


if __name__ == "__main__":
    unittest.main()
