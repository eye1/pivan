import unittest
from unittest import mock

from scripts import local_full_ci_applicability as local_ci


class TestLocalFullCiApplicability(unittest.TestCase):
    def assert_decision(self, files, *, profile, required=True, domains=()):
        result = local_ci.evaluate(files)
        self.assertEqual(result.profile, profile, result)
        self.assertEqual(result.required, required, result)
        self.assertEqual(result.domains, tuple(domains), result)
        return result

    def test_frontend_only_selects_frontend_profile(self):
        result = self.assert_decision(["src/App.tsx", "src/__tests__/App.test.tsx"], profile="frontend", domains=("frontend",))
        self.assertIn("narrow Node/frontend", result.reason)
        self.assertNotIn("Rust clippy", result.stages_for("final"))
        self.assertNotIn("Frontend coverage", result.stages_for("final"))

    def test_rust_only_selects_rust_profile(self):
        result = self.assert_decision(["src-tauri/src/lib.rs"], profile="rust", domains=("rust",))
        self.assertIn("Rust clippy", result.stages_for("final"))
        self.assertIn("cargo-udeps", result.stages_for("final"))
        self.assertNotIn("ESLint", result.stages_for("final"))
        self.assertNotIn("Rust coverage", result.stages_for("final"))

    def test_harness_only_selects_harness_profile(self):
        result = self.assert_decision(["tools/pivan-harness/cli.py"], profile="harness", domains=("harness",))
        self.assertIn("Portable harness tests", result.stages_for("final"))
        self.assertNotIn("TypeScript/Vite build", result.stages_for("final"))

    def test_exempt_only_is_not_applicable(self):
        result = self.assert_decision(
            ["docs/agent-task-workflow.md", "release-notes/unreleased/T719-example.md", ".github/pr-assets/T719/smoke.png"],
            profile="exempt",
            required=False,
        )
        self.assertTrue(result.release_notes_changed)

    def test_docs_plus_one_domain_stays_narrow(self):
        self.assert_decision(["docs/pivan-overview.md", "src/App.tsx"], profile="frontend", domains=("frontend",))
        self.assert_decision(["README.md", "src-tauri/src/lib.rs"], profile="rust", domains=("rust",))

    def test_multi_domain_fails_closed_to_full_profile(self):
        result = self.assert_decision(["src/App.tsx", "src-tauri/src/lib.rs"], profile="full", domains=("frontend", "rust"))
        self.assertIn("multiple heavyweight domains", result.reason)
        self.assertIn("Tauri app build (no raw DMG)", result.stages_for("final"))
        self.assertNotIn("Frontend coverage", result.stages_for("final"))

    def test_ambiguous_config_script_and_unknown_fail_closed_to_full_profile(self):
        for path in ["package.json", "package-lock.json", ".github/workflows/ci.yaml", "scripts/local-full-ci.sh", "assets/icon.png"]:
            with self.subTest(path=path):
                result = self.assert_decision([path], profile="full")
                self.assertIn("fail closed", result.reason)

    def test_empty_delta_is_not_applicable(self):
        self.assert_decision([], profile="none", required=False)

    def test_fast_stage_contract_excludes_final_only_expensive_work(self):
        frontend = local_ci.evaluate(["src/App.tsx"])
        self.assertIn("TypeScript/Vite build", frontend.stages_for("fast"))
        self.assertNotIn("Frontend tests (uninstrumented)", frontend.stages_for("fast"))
        self.assertNotIn("Dead code check (knip)", frontend.stages_for("fast"))

        full = local_ci.evaluate(["scripts/local-full-ci.sh"])
        self.assertNotIn("cargo-udeps", full.stages_for("fast"))
        self.assertNotIn("Tauri app build (no raw DMG)", full.stages_for("fast"))
        self.assertNotIn("Frontend coverage", full.stages_for("fast"))
        self.assertNotIn("Rust coverage", full.stages_for("fast"))

    def test_git_delta_includes_committed_staged_unstaged_and_untracked_inputs(self):
        outputs = {
            ("git", "diff", "--name-only", "origin/main...HEAD"): "src/App.tsx\n",
            ("git", "diff", "--name-only", "--cached"): "src-tauri/src/lib.rs\n",
            ("git", "diff", "--name-only"): "tools/pivan-harness/cli.py\n",
            ("git", "ls-files", "--others", "--exclude-standard"): "release-notes/unreleased/T719.md\n",
        }

        def fake_run(command, **_kwargs):
            return mock.Mock(returncode=0, stdout=outputs[tuple(command)], stderr="")

        with mock.patch("scripts.local_full_ci_applicability.subprocess.run", side_effect=fake_run):
            paths, error = local_ci.changed_paths_from_git("origin/main", "HEAD")

        self.assertIsNone(error)
        self.assertEqual(
            paths,
            [
                "release-notes/unreleased/T719.md",
                "src-tauri/src/lib.rs",
                "src/App.tsx",
                "tools/pivan-harness/cli.py",
            ],
        )

    def test_git_delta_error_fails_closed(self):
        result = local_ci.fail_closed("git diff failed")
        self.assertTrue(result.required)
        self.assertEqual(result.profile, "full")
        self.assertTrue(result.classification_failed)
        self.assertIn("fail closed", result.reason)


if __name__ == "__main__":
    unittest.main()
