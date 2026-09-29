"""Real Git-object evidence for content-aware validation stages, not renamed HEADs."""
import copy
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from scripts.local_validation_recovery import evaluate
from scripts.tests.test_local_validation_recovery import ROOT, cross_profile_ledger, reassess


class TestVerifiedValidationSources(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix="recovery source proof ")
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.env = {key: value for key, value in os.environ.items()
                    if not key.startswith(("PIVAN_", "GIT_")) and key != "BASH_ENV"}
        self.git("init", "-q", "-b", "fixture")
        self.first = self.commit("first")
        self.empty = self.commit("first")
        self.second = self.commit("second")
        self.record = cross_profile_ledger()
        for entry, head in zip(self.record["attempts"], (self.first, self.second)):
            entry.update(repo="fixture", head=head, command=["check", "full"], outcome="passed", failures=[])
        self.repositories = {"fixture": self.root}

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.root), "-c", "user.name=Fixture",
                               "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false",
                               "-c", "core.hooksPath=/dev/null", *args], env=self.env, check=True,
                              capture_output=True, text=True, timeout=10).stdout.strip()

    def commit(self, content):
        (self.root / "source.txt").write_text(content)
        self.git("add", "source.txt")
        self.git("commit", "-q", "--allow-empty", "-m", content)
        return self.git("rev-parse", "HEAD")

    def decision(self):
        return evaluate(self.record, repositories=self.repositories)

    def test_different_verified_content_is_a_new_stage_without_mutating_history(self):
        before = copy.deepcopy(self.record)
        result = self.decision()
        self.assertEqual(result["decision"], "continue-diagnosis", result)
        self.assertIn("not a pass or permission", result["finalValidation"])
        self.assertEqual(self.record, before)

    def test_same_tree_under_empty_commit_is_not_progress(self):
        self.assertNotEqual(self.first, self.empty)
        self.record["attempts"][1]["head"] = self.empty
        self.assertIn("same check repeated", self.decision()["reason"])

    def test_return_to_previously_validated_content_stops_even_after_other_content(self):
        repeated = dict(self.record["attempts"][1], head=self.commit("first"),
                        fingerprint="revert", changedCondition="different commit but old content", log="revert.log")
        self.record["attempts"].append(repeated)
        reassess(self.record)
        self.assertIn("same check repeated", self.decision()["reason"])

    def test_symbolic_missing_and_non_commit_object_ids_do_not_prove_content(self):
        for head in ("HEAD", "renamed-head", "0" * 40, self.git("rev-parse", "HEAD^{tree}")):
            with self.subTest(head=head):
                self.record["attempts"][1]["head"] = head
                self.assertIn("same check repeated", self.decision()["reason"])

    def test_repo_selection_is_explicit_not_from_ledger_paths_or_names(self):
        for repositories in (None, {}, {"other": self.root}, {"fixture": self.root / "absent"}):
            with self.subTest(repositories=repositories):
                result = evaluate(self.record, repositories=repositories)
                self.assertIn("same check repeated", result["reason"])
        self.record["attempts"][1]["repo"] = "renamed-repository"
        self.repositories["renamed-repository"] = self.root
        self.assertIn("same check repeated", self.decision()["reason"])

    def test_git_routing_environment_cannot_redirect_selected_repository(self):
        with patch.dict(os.environ, {"GIT_DIR": str(self.root / "absent"),
                                     "GIT_WORK_TREE": str(self.root / "absent"),
                                     "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "alias.status",
                                     "GIT_CONFIG_VALUE_0": "!false"}):
            self.assertEqual(self.decision()["decision"], "continue-diagnosis")

    def test_git_error_or_timeout_is_not_permission(self):
        for error in (OSError("git unavailable"), subprocess.TimeoutExpired("git", 5)):
            with self.subTest(error=error), patch("scripts.local_validation_recovery.subprocess.run", side_effect=error):
                self.assertIn("same check repeated", self.decision()["reason"])

    def test_changed_source_does_not_waive_recurring_failure_or_gate(self):
        original = copy.deepcopy(self.record)
        for changes, reason in (({"gates": ["operator gate"]}, "explicit gate"),
                                ({"maxAttempts": 2}, "hard episode budget"),
                                ({"repairAuthorized": False}, "not authorized")):
            self.record = dict(copy.deepcopy(original), **changes)
            self.assertIn(reason, self.decision()["reason"])
        self.record = original
        self.record["attempts"][1].update(outcome="failed", failures=["regression:A"])
        self.assertIn("recur", self.decision()["reason"])

    def test_cli_binding_is_read_only_and_default_is_conservative(self):
        path = self.root / "ledger.json"
        path.write_text(json.dumps(self.record))
        before = path.read_bytes()
        command = [sys.executable, str(ROOT / "scripts/local_validation_recovery.py"), str(path)]
        for options, expected in (([], 1), (["--repository", f"fixture={self.root}"], 0),
                                  (["--repository", "fixture=relative"], 2),
                                  (["--repository", f"fixture={self.root}", "--repository", f"fixture={self.root}"], 2)):
            result = subprocess.run(command + options, env=self.env, text=True, capture_output=True, timeout=15)
            self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
            self.assertEqual(path.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
