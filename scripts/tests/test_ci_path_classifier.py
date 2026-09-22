import itertools
import unittest

from scripts.ci_path_classifier import classify_paths, fail_closed


class TestCiPathClassifier(unittest.TestCase):
    def assert_jobs(self, files, *, full, docs, release_notes=False, node=False, rust=False, harness=False):
        result = classify_paths(files)
        self.assertEqual(result.full_ci, full, result)
        self.assertEqual(result.docs_only, docs, result)
        self.assertEqual(result.release_notes_changed, release_notes, result)
        self.assertEqual(result.node_ci, node, result)
        self.assertEqual(result.rust_ci, rust, result)
        self.assertEqual(result.harness_ci, harness, result)
        return result

    def test_docs_only_skips_heavyweight_jobs(self):
        result = self.assert_jobs(
            ["docs/dev-bridge.md", "README.md"],
            full=False,
            docs=True,
        )
        self.assertIn("skip heavyweight CI", result.reason)

    def test_release_notes_only_runs_fragment_validation_without_heavy_jobs(self):
        self.assert_jobs(
            ["release-notes/unreleased/T0612-no-cost-ci-speed-alternatives.md"],
            full=False,
            docs=True,
            release_notes=True,
        )

    def test_frontend_only_runs_node_jobs_not_rust_or_harness(self):
        self.assert_jobs(
            ["src/App.tsx", "src/components/WorkspaceCiIndicator.tsx"],
            full=True,
            docs=False,
            node=True,
        )

    def test_rust_only_runs_rust_jobs_not_node_or_harness(self):
        self.assert_jobs(
            ["src-tauri/src/lib.rs", "src-tauri/Cargo.toml"],
            full=True,
            docs=False,
            rust=True,
        )

    def test_harness_only_runs_harness_job_not_node_or_rust(self):
        self.assert_jobs(
            ["tools/pivan-harness/cli.py", "tools/pivan-harness/tests/test_cli.py"],
            full=True,
            docs=False,
            harness=True,
        )

    def test_frontend_and_rust_mixed_runs_both_relevant_job_sets(self):
        self.assert_jobs(
            ["src/App.tsx", "src-tauri/src/lib.rs"],
            full=True,
            docs=False,
            node=True,
            rust=True,
        )

    def test_workflow_or_script_changes_fail_closed_to_all_heavy_jobs(self):
        result = self.assert_jobs(
            [".github/workflows/ci.yaml", "scripts/ci_path_classifier.py"],
            full=True,
            docs=False,
            node=True,
            rust=True,
            harness=True,
        )
        self.assertIn("fail closed", result.reason)

    def test_unknown_or_dependency_config_changes_fail_closed_to_all_heavy_jobs(self):
        self.assert_jobs(
            ["package-lock.json"],
            full=True,
            docs=False,
            node=True,
            rust=True,
            harness=True,
        )

    def test_exact_owned_scripts_and_neutral_assets(self):
        ownership = {
            "scripts/check-rust-backend-guardrails.py": ("rust", "src-tauri/src/lib.rs"),
            "scripts/tests/test_rust_backend_guardrails.py": ("rust", "src-tauri/src/lib.rs"),
            "scripts/coverage.sh": ("node", "src/App.tsx"),
            "scripts/task_worktree.sh": ("harness", "tools/pivan-harness/cli.py"),
        }
        for path, (domain, source) in ownership.items():
            for spelling in (path, "./" + path, path.replace("/", "\\")):
                for extra in ([], [source], ["docs/guide.md", ".github/pr-assets/T1009/smoke.png", "release-notes/unreleased/T1009.md"]):
                    with self.subTest(path=spelling, extra=extra):
                        result = self.assert_jobs(
                            [spelling, *extra], full=True, docs=False,
                            release_notes=any(p.startswith("release-notes/") for p in extra),
                            **{domain: True},
                        )
                        self.assertIn("narrow allowlists", result.reason)
        for a, b in itertools.combinations(ownership, 2):
            with self.subTest(pair=(a, b)):
                self.assert_jobs([a, b], full=True, docs=False,
                                 **{ownership[p][0]: True for p in (a, b)})

    def test_owned_scripts_do_not_exempt_ambiguous_neighbors(self):
        for unknown in (
            "scripts/coverage.sh.bak", "scripts/coverage.py", "scripts/task_worktree.sh.old",
            "scripts/task_worktree.py", "scripts/check-rust-backend-guardrails-extra.py",
            "scripts/tests/test_rust_backend_guardrails_extra.py",
            "other/coverage.sh", "scripts/new-rust-helper.py",
            "scripts/ci_path_classifier.py", "scripts/local_full_ci_applicability.py",
            "scripts/local-full-ci.sh", "package.json", "package-lock.json",
            ".github/workflows/ci.yaml", "unknown.config",
        ):
            with self.subTest(path=unknown):
                result = self.assert_jobs(
                    ["scripts/coverage.sh", unknown], full=True, docs=False,
                    node=True, rust=True, harness=True,
                )
                self.assertIn("fail closed", result.reason)
                self.assertIn(unknown, result.reason)

    def test_empty_input_remains_fail_closed(self):
        self.assert_jobs([], full=True, docs=False, node=True, rust=True, harness=True)

    def test_explicit_fail_closed_preserves_release_note_flag(self):
        result = fail_closed(["release-notes/unreleased/T0612.md"], "Diff failed; fail closed.")
        self.assertTrue(result.full_ci)
        self.assertTrue(result.node_ci)
        self.assertTrue(result.rust_ci)
        self.assertTrue(result.harness_ci)
        self.assertTrue(result.release_notes_changed)
        self.assertFalse(result.docs_only)


if __name__ == "__main__":
    unittest.main()
