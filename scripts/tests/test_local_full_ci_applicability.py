import itertools
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

from scripts import doc_test_inputs, local_full_ci_applicability as local_ci


class TestLocalFullCiApplicability(unittest.TestCase):
    def assert_decision(self, files, *, profile, required=True, domains=()):
        result = local_ci.evaluate(files)
        self.assertEqual(result.profile, profile, result)
        self.assertEqual(result.required, required, result)
        self.assertEqual(result.domains, tuple(domains), result)
        return result

    def test_frontend_only_selects_frontend_profile(self):
        result = self.assert_decision(["src/App.tsx", "src/__tests__/App.test.tsx"], profile="frontend", domains=("frontend",))
        self.assertNotIn("Rust clippy", result.stages_for("final"))
        self.assertNotIn("Frontend coverage", result.stages_for("final"))

    def test_frontend_manifests_select_frontend_profile_without_app_build(self):
        for manifest in ('frontend-tooling/frontend-decisions.json', 'frontend-tooling/frontend-test-types.json'):
            for companions in ([], ['src/App.tsx'], ['docs/dev-bridge.md'], ['release-notes/unreleased/note.md']):
                with self.subTest(manifest=manifest, companions=companions):
                    result = self.assert_decision([manifest, *companions], profile='frontend', domains=('frontend',))
                    self.assertFalse(result.app_build_required, result)

    def test_frontend_manifests_do_not_narrow_ambiguous_mixes(self):
        for manifest in ('frontend-tooling/frontend-decisions.json', 'frontend-tooling/frontend-test-types.json'):
            for companion in ('frontend-tooling/frontend-test-types.mjs', 'scripts/check_frontend_decisions.mjs',
                              '.github/workflows/ci.yaml', 'frontend-tooling/frontend-ownership.json',
                              manifest + '.bak'):
                with self.subTest(manifest=manifest, companion=companion):
                    result = local_ci.evaluate([manifest, companion])
                    self.assertEqual(result.profile, 'full', result)
                    self.assertTrue(result.app_build_required, result)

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

    def test_locking_inventory_only_selects_existing_rust_and_harness_checks(self):
        for path in ('scripts/locking-contract-exceptions.json', 'scripts/locking_contract.py'):
            with self.subTest(path=path):
                result = self.assert_decision([path], profile='full', domains=('harness', 'rust'))
                for tier in ('fast', 'final'):
                    self.assertIn('Rust backend guardrails', result.stages_for(tier))
        self.assert_decision(['scripts/rust_locking.py'], profile='rust', domains=('rust',))
        self.assert_decision(['scripts/rust_atomic_writes.py'], profile='rust', domains=('rust',))
        self.assert_decision(['scripts/python_locking.py'], profile='harness', domains=('harness',))

    def test_exempt_only_is_not_applicable(self):
        result = self.assert_decision(
            ["docs/development-testing.md", "release-notes/unreleased/T0719-example.md", ".github/pr-assets/T0719/smoke.png"],
            profile="exempt",
            required=False,
        )
        self.assertTrue(result.release_notes_changed)

    def test_unsafe_invariant_record_selects_rust_guardrails_but_other_adrs_stay_exempt(self):
        result = self.assert_decision(["docs/adr/0005-unsafe-ffi-invariants.md"], profile="rust", domains=("rust",))
        for tier in ("fast", "final"):
            self.assertIn("Rust backend guardrails", result.stages_for(tier))
        self.assert_decision(["docs/adr/0004-file-watching-ownership.md", "docs/adr/README.md"],
                             profile="exempt", required=False)

    def test_docs_plus_one_domain_stays_narrow(self):
        self.assert_decision(["docs/pivan-overview.md", "src/App.tsx"], profile="frontend", domains=("frontend",))
        self.assert_decision(["README.md", "src-tauri/src/lib.rs"], profile="rust", domains=("rust",))

    def test_doc_inputs_pick_narrow_or_mixed_local_profiles(self):
        self.assert_decision(['docs/product-overview.md'], profile='frontend', domains=('frontend',))
        self.assert_decision(['docs/product-overview.md', 'src-tauri/src/lib.rs'],
                             profile='full', domains=('frontend', 'rust'))
        result = self.assert_decision(['src-tauri/workspace-scaffold/AGENTS.md'],
                                      profile='harness', domains=('harness',))
        for tier in ('fast', 'final'):
            self.assertEqual(result.stages_for(tier)[0], 'Scaffold ownership')
            self.assertFalse(result.to_payload(tier)['app_build_required'])
        self.assert_decision(['docs/adr/README.md'], profile='exempt', required=False)

    def test_foreign_source_reader_is_added_to_its_original_local_domain(self):
        self.assert_decision(['src-tauri/src/pi_rpc_ops/session_launch.rs'], profile='full', domains=('frontend', 'rust'))
        self.assert_decision(['src/piExtensions/pivanSessionCatalog.ts'], profile='full', domains=('frontend', 'rust'))
        self.assert_decision(['src-tauri/src/lib.rs'], profile='rust', domains=('rust',))

    def test_missing_registry_selects_full_local_profile(self):
        with mock.patch.object(doc_test_inputs, 'REGISTRY', Path(__file__).with_suffix('.nonexistent.json')):
            result = self.assert_decision(['docs/guide.md'], profile='full', domains=('frontend', 'harness', 'rust'))
        self.assertTrue(result.classification_failed)

    def test_real_scaffold_seeds_and_embedding_keep_native_coverage(self):
        for path, domains in (
            ("src-tauri/workspace-scaffold/scaffold-ownership.json", ("frontend", "harness", "rust")),
            ("src-tauri/workspace-scaffold/.githooks/pre-commit", ("harness", "rust")),
            ("src-tauri/workspace-scaffold/config.json", ("harness", "rust")),
            ("src-tauri/build.rs", ("frontend", "harness", "rust")),
        ):
            with self.subTest(path=path):
                result = self.assert_decision([path, "src-tauri/workspace-scaffold/AGENTS.md"],
                                              profile="full", domains=domains)
                self.assertIn("Rust build", result.stages_for("final"))

    def test_multi_domain_fails_closed_to_full_profile(self):
        result = self.assert_decision(["src/App.tsx", "src-tauri/src/lib.rs"], profile="full", domains=("frontend", "rust"))
        self.assertIn("Tauri app build (no raw DMG)", result.stages_for("final"))
        self.assertNotIn("Frontend coverage", result.stages_for("final"))

    def test_ambiguous_config_script_and_unknown_fail_closed_to_full_profile(self):
        for path in ["package.json", "package-lock.json", ".github/workflows/ci.yaml", "scripts/local-full-ci.sh", "assets/icon.png"]:
            with self.subTest(path=path):
                result = self.assert_decision([path], profile="full")
                self.assertEqual(result.files, (path,))

    def test_exact_owned_scripts_select_domain_stages_in_both_tiers(self):
        ownership = {
            "scripts/check-rust-backend-guardrails.py": ("rust", "src-tauri/crates/pivan-domain/src/lib.rs"),
            "scripts/tests/test_rust_backend_guardrails.py": ("rust", "src-tauri/crates/pivan-domain/src/lib.rs"),
            "docs/adr/0005-unsafe-ffi-invariants.md": ("rust", "src-tauri/crates/pivan-domain/src/lib.rs"),
            "scripts/check_harness_layers.py": ("harness", "tools/pivan-harness/cli.py"),
            "scripts/tests/test_check_harness_layers.py": ("harness", "tools/pivan-harness/cli.py"),
            "scripts/check_doc_budgets.py": ("harness", "tools/pivan-harness/cli.py"),
            "scripts/tests/test_check_doc_budgets.py": ("harness", "tools/pivan-harness/cli.py"),
            "scripts/check_markdown_links.py": ("harness", "tools/pivan-harness/cli.py"),
            "scripts/tests/test_check_markdown_links.py": ("harness", "tools/pivan-harness/cli.py"),
            "scripts/python-dead-code.json": ("harness", "tools/pivan-harness/cli.py"),
            "vitest.config.ts": ("frontend", "src/App.tsx"),
        }
        for path, (domain, source) in ownership.items():
            for spelling in (path, "./" + path, path.replace("/", "\\")):
                for extra in ([], [source], ["docs/guide.md", ".github/pr-assets/T1009/smoke.png", "release-notes/unreleased/T1009.md"]):
                    with self.subTest(path=spelling, extra=extra):
                        result = self.assert_decision([spelling, *extra], profile=domain, domains=(domain,))
                        self.assertEqual(result.release_notes_changed, any(p.startswith("release-notes/") for p in extra))
                        for tier in ("fast", "final"):
                            payload = result.to_payload(tier)
                            self.assertEqual(payload["profile"], domain)
                            self.assertFalse(payload["classification_failed"])
                            self.assertEqual(payload["stages"], list(local_ci.evaluate([source]).stages_for(tier)))
                            self.assertNotIn("Frontend coverage", payload["stages"])
                            self.assertNotIn("Rust coverage", payload["stages"])
        for a, b in itertools.combinations(ownership, 2):
            domains = tuple(sorted({ownership[p][0] for p in (a, b)}))
            with self.subTest(pair=(a, b)):
                self.assert_decision([a, b], profile=domains[0] if len(domains) == 1 else "full", domains=domains)

    def test_owned_scripts_plus_near_misses_or_ci_controls_stay_full(self):
        for unknown in (
            "vitest.config.ts.bak", "vitest.config.py",
            "scripts/check-rust-backend-guardrails-extra.py",
            "scripts/tests/test_rust_backend_guardrails_extra.py", "other/vitest.config.ts",
            "scripts/new-rust-helper.py", "scripts/ci_path_classifier.py",
            "scripts/local_full_ci_applicability.py", "scripts/local-full-ci.sh",
            "package.json", "package-lock.json", ".github/workflows/ci.yaml", "unknown.config",
        ):
            with self.subTest(path=unknown):
                result = self.assert_decision(["vitest.config.ts", unknown], profile="full", domains=("frontend",))
                self.assertIn(unknown, result.files)
                for tier in ("fast", "final"):
                    self.assertEqual(result.stages_for(tier), local_ci.fail_closed("error").stages_for(tier))

    def test_python_analysis_is_orthogonal_to_domains_and_not_fast_or_exempt(self):
        for path in ("scripts/check-rust-backend-guardrails.py", "src-tauri/new.py",
                     "tools/pivan-harness/cli.py", "unknown/new.py", "src/App.tsx",
                     "scripts/check_python_dead_code.py", "scripts/python-dead-code.json",
                     "scripts/python-dead-code-requirements.txt", "ruff.toml"):
            with self.subTest(path=path):
                result = local_ci.evaluate([path])
                for stage in ("Python dead code", "Python correctness lint"):
                    self.assertEqual(result.stages_for("final").count(stage), 1)
                    self.assertNotIn(stage, result.stages_for("fast"))
        for stage in ("Python dead code", "Python correctness lint"):
            self.assertIn(stage, local_ci.fail_closed("fixture").stages_for("final"))
            for paths in ([], ["docs/guide.md"], ["release-notes/unreleased/example.md"]):
                self.assertNotIn(stage, local_ci.evaluate(paths).stages_for("final"))

    def test_repository_checks_run_for_nonempty_deltas_in_both_tiers(self):
        for tier in ("fast", "final"):
            self.assertEqual(local_ci.evaluate([]).stages_for(tier), ())
            for path in ("docs/adr/README.md", "release-notes/unreleased/example.md", "src/App.tsx",
                         "src-tauri/src/lib.rs", "tools/pivan-harness/cli.py", "scripts/local-full-ci.sh"):
                with self.subTest(path=path, tier=tier):
                    self.assertEqual(local_ci.evaluate([path]).stages_for(tier)[:6], (
                        "ADR code locations", "Harness layers", "Production file sizes", "Doc budgets", "Markdown links", "Doc test inputs",
                    ))

    def test_empty_delta_is_not_applicable(self):
        self.assert_decision([], profile="none", required=False)

    def test_full_final_guardrails_precede_expensive_suites_after_prerequisites(self):
        stages = local_ci.evaluate(["scripts/local-full-ci.sh"]).stages_for("final")
        self.assertEqual(stages[:15], (
            "ADR code locations", "Harness layers", "Production file sizes", "Doc budgets", "Markdown links", "Doc test inputs",
            "Python dead code", "Python correctness lint", "No code comments",
            "Portable harness prerequisites", "Rust final prerequisites",
            "Tool availability", "npm dependencies", "Rust format", "Rust backend guardrails",
        ))
        for expensive in ("TypeScript/Vite build", "Frontend tests (uninstrumented)",
                          "Portable harness tests", "Rust clippy", "Rust build", "Rust tests",
                          "cargo-udeps", "Tauri app build (no raw DMG)"):
            self.assertGreater(stages.index(expensive), stages.index("Rust backend guardrails"))
        self.assertEqual(len(stages), len(set(stages)))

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

    def test_assembly_risks_add_app_only_without_unrelated_domains(self):
        risks = {
            "rust": ["src-tauri/Cargo.lock", "src-tauri/Cargo.toml", "src-tauri/src/lib.rs", "src-tauri/src/dock_icon.m",
                     "src-tauri/capabilities/default.json", "src-tauri/icons/icon.icns",
                     "src-tauri/icons/README.md", "src-tauri/new-resource/config.json"],
            "frontend": ["vite.config.ts", "index.html", "tsconfig.app.json"],
            "full": ["package-lock.json", "scripts/prepare-bundled-pi-cli.sh", "public/help.md",
                     "src-tauri/harness-skills/.agents/skills/task/SKILL.md", "src-tauri/tauri.conf.json", "src-tauri/build.rs",
                     "src-tauri/bundled-pi-cli/package.json", "src-tauri/bundled-pi-cli/package-lock.json",
                     "src-tauri/workspace-scaffold/scaffold-ownership.json", "build-prod.sh", "scripts/new-build.sh",
                     "scripts/package-unified-installer-pkg.sh"],
        }
        for profile, paths in risks.items():
            for path in paths:
                for extra in ([], ["docs/guide.md"]):
                    with self.subTest(path=path, extra=extra):
                        result = local_ci.evaluate([path, *extra])
                        self.assertEqual(result.profile, profile)
                        self.assertTrue(result.required)
                        final = result.to_payload("final")
                        self.assertTrue(final["app_build_required"])
                        self.assertEqual(final["stages"].count("Tauri app build (no raw DMG)"), 1)
                        self.assertEqual(final["stages"].count("npm dependencies"), 1)
                        if profile == "rust":
                            self.assertNotIn("Portable harness tests", final["stages"])
                            self.assertNotIn("Frontend tests (uninstrumented)", final["stages"])
                        self.assertFalse(result.to_payload("fast")["app_build_required"])
                        self.assertNotIn("Tauri app build (no raw DMG)", result.stages_for("fast"))

    def test_domain_only_and_neutral_work_stays_cheap(self):
        for path in ["src/App.tsx", "src/__tests__/App.test.tsx", "eslint.config.js",
                     "vitest.config.ts", "src-tauri/crates/pivan-domain/src/lib.rs",
                     "src-tauri/tests/domain.rs", "scripts/check-rust-backend-guardrails.py",
                     "tools/pivan-harness/runtime/task/state.py",
                     "src-tauri/workspace-scaffold/AGENTS.md", "docs/guide.md"]:
            with self.subTest(path=path):
                result = local_ci.evaluate([path])
                self.assertFalse(result.to_payload("final")["app_build_required"])
                self.assertNotIn("Tauri app build (no raw DMG)", result.stages_for("final"))
        self.assertTrue(local_ci.fail_closed("discovery error").to_payload("final")["app_build_required"])
        self.assertFalse(local_ci.evaluate([]).to_payload("final")["app_build_required"])

    def test_git_delta_includes_committed_staged_unstaged_and_untracked_inputs(self):
        outputs = {
            ("git", "diff", "--no-renames", "--name-only", "origin/main...HEAD"): "src/App.tsx\n",
            ("git", "diff", "--no-renames", "--name-only", "--cached"): "src-tauri/src/lib.rs\n",
            ("git", "diff", "--no-renames", "--name-only"): "tools/pivan-harness/cli.py\n",
            ("git", "ls-files", "--others", "--exclude-standard"): "release-notes/unreleased/T0719.md\n",
        }

        def fake_run(command, **_kwargs):
            return mock.Mock(returncode=0, stdout=outputs[tuple(command)], stderr="")

        with mock.patch("scripts.local_full_ci_applicability.subprocess.run", side_effect=fake_run):
            paths, error = local_ci.changed_paths_from_git("origin/main", "HEAD")

        self.assertIsNone(error)
        self.assertEqual(
            paths,
            [
                "release-notes/unreleased/T0719.md",
                "src-tauri/src/lib.rs",
                "src/App.tsx",
                "tools/pivan-harness/cli.py",
            ],
        )

    def test_each_git_discovery_failure_preserves_diagnostics(self):
        for failure_index in range(4):
            with self.subTest(failure_index=failure_index):
                results = [mock.Mock(returncode=0, stdout="", stderr="") for _ in range(failure_index)]
                results.append(mock.Mock(returncode=1, stdout="", stderr="discovery failed"))
                with mock.patch("scripts.local_full_ci_applicability.subprocess.run", side_effect=results):
                    paths, error = local_ci.changed_paths_from_git("origin/main", "HEAD")
                self.assertEqual(paths, [])
                self.assertEqual(error, "discovery failed")
                self.assertEqual(local_ci.fail_closed(error).profile, "full")

    def test_git_delta_error_fails_closed(self):
        result = local_ci.fail_closed("git diff failed")
        self.assertTrue(result.required)
        self.assertEqual(result.profile, "full")
        self.assertTrue(result.classification_failed)


class TestLocalCiBytecodeIntegration(unittest.TestCase):

    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="local CI bytecode ")
        self.addCleanup(temporary.cleanup)
        self.tmp = Path(temporary.name)
        self.root = self.tmp / "repo with spaces"
        self.root.mkdir()
        self.env = {
            key: value for key, value in os.environ.items()
            if key not in {
                "PYTHONDONTWRITEBYTECODE", "PYTHONPYCACHEPREFIX", "PYTHONPATH",
                "BASH_ENV", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE",
            }
        }
        self.env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1", TMPDIR=str(self.tmp))
        source = Path(__file__).resolve().parents[2]
        for name in (
            ".gitignore", "scripts/local-full-ci.sh",
            "scripts/local_full_ci_applicability.py", "scripts/ci_path_classifier.py", "scripts/doc_test_inputs.py",
            "scripts/check_workspace_scaffold_drift.py",
            "scripts/cargo_worktree.py", "scripts/cargo_worktree.sh",
        ):
            target = self.root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source / name, target)
        (self.root / 'src-tauri').mkdir()
        self.write("cache_probe.py", "VALUE = 42\n")
        self.write("scripts/collect_release_note_fragments.py", "import cache_probe\n")
        self.write("scripts/check_python_dead_code.py", "import cache_probe\n")
        self.write("scripts/check_python_lint.py", "import cache_probe\n")
        self.write("scripts/check_no_comments.py", "import cache_probe\n")
        self.write("scripts/check_adr_code_locations.py", "import cache_probe\n")
        self.write("scripts/doc-test-inputs.json", '{"schemaVersion": 1, "inputs": []}')
        checks = ("harness_layers", "production_file_sizes", "doc_budgets", "markdown_links", "doc_test_inputs")
        for check in checks:
            self.write(f"scripts/check_{check}.py", "import cache_probe\n")
        for module in (*[f"test_check_{check}" for check in checks], "test_python_test_separation", "test_documentation_routes"):
            self.write(f"scripts/tests/{module}.py", """\
import unittest
import cache_probe

class TestProbe(unittest.TestCase):
    def test_import(self):
        self.assertEqual(cache_probe.VALUE, 42)
""")
        self.git("init", "-q")
        self.git("config", "user.name", "Fixture")
        self.git("config", "user.email", "fixture@example.invalid")
        self.git("add", ".")
        self.git("commit", "-qm", "fixture base")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")

    def write(self, name, content="fixture\n"):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        return path

    def run_command(self, *args):
        result = subprocess.run(
            args, cwd=self.root, env=self.env, text=True, capture_output=True,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return result.stdout

    def git(self, *args):
        return self.run_command("git", *args)

    def inspect(self, *args):
        return json.loads(self.run_command(
            sys.executable, "scripts/local_full_ci_applicability.py", "--json", *args,
        ))

    def bytecode(self):
        return sorted(
            str(path.relative_to(self.root)) for path in self.root.rglob("*")
            if path.is_file() and path.suffix in {".pyc", ".pyo"}
        )

    def test_repeated_standalone_import_does_not_write_bytecode(self):
        for _ in range(2):
            result = self.inspect()
            self.assertEqual(result["profile"], "none", result)
            self.assertEqual(result["files"], [])
            self.assertEqual(self.bytecode(), [])

    def test_existing_untracked_bytecode_is_neutral_and_preserved(self):
        caches = [
            "scripts/__pycache__/ci_path_classifier.cpython-314.pyc",
            "tools/pivan-harness/__pycache__/cli.cpython-314.pyc",
            "scripts/legacy.pyo",
        ]
        for path in caches:
            self.write(path, "existing cache\n")
        scenarios = [
            ([], "none"),
            (["docs/guide with spaces.md"], "exempt"),
            (["src/App.tsx"], "frontend"),
            (["src-tauri/src/lib.rs"], "rust"),
            (["tools/pivan-harness/cli.py"], "harness"),
            (["docs/guide.md", "src/App.tsx"], "frontend"),
            (["src/App.tsx", "tools/pivan-harness/cli.py"], "full"),
        ]
        for paths, profile in scenarios:
            with self.subTest(paths=paths):
                for path in paths:
                    self.write(path)
                for _ in range(2):
                    result = self.inspect()
                    self.assertEqual(result["profile"], profile, result)
                    self.assertEqual(result["files"], sorted(paths))
                    self.assertEqual(self.bytecode(), sorted(caches))
                    for cache in caches:
                        self.assertEqual((self.root / cache).read_text(), "existing cache\n")
                for path in paths:
                    (self.root / path).unlink()

    def test_tracked_bytecode_remains_visible_in_every_git_delta(self):
        for suffix in ("pyc", "pyo"):
            path = f"scripts/tracked.{suffix}"
            self.write(path, "base\n")
            self.git("add", "-f", path)
            self.assertEqual(self.inspect()["files"], [path])
            self.assertEqual(self.inspect()["profile"], "full")
            self.git("commit", "-qm", "track bytecode")
            self.git("update-ref", "refs/remotes/origin/main", "HEAD")
            for provenance in ("unstaged", "staged", "committed"):
                with self.subTest(suffix=suffix, provenance=provenance):
                    self.write(path, provenance + "\n")
                    if provenance != "unstaged":
                        self.git("add", path)
                    if provenance == "committed":
                        self.git("commit", "-qm", "change tracked bytecode")
                    result = self.inspect()
                    self.assertEqual(result["files"], [path])
                    self.assertEqual(result["profile"], "full")
            self.git("update-ref", "refs/remotes/origin/main", "HEAD")

    def test_resource_deletion_and_rename_out_of_risk_prefix_keep_assembly(self):
        for operation in ("delete", "rename"):
            with self.subTest(operation=operation):
                path = "src-tauri/icons/resource.md"
                self.write(path, "resource bytes\n")
                self.git("add", ".")
                self.git("commit", "-qm", "resource base")
                self.git("update-ref", "refs/remotes/origin/main", "HEAD")
                if operation == "rename":
                    (self.root / "docs").mkdir(exist_ok=True)
                    self.git("mv", path, "docs/retired-resource.md")
                else:
                    (self.root / path).unlink()
                for provenance in ("local", "committed"):
                    if provenance == "committed":
                        self.git("add", "-A")
                        self.git("commit", "-qm", operation)
                    result = self.inspect()
                    self.assertIn(path, result["files"])
                    self.assertTrue(result["app_build_required"])
                    self.assertIn("Tauri app build (no raw DMG)", result["stages"])
                self.git("update-ref", "refs/remotes/origin/main", "HEAD")

    def test_real_git_unions_meaningful_change_provenance(self):
        self.write("src/unstaged.ts", "base\n")
        self.git("add", ".")
        self.git("commit", "-qm", "tracked source base")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        self.write("src/committed.ts")
        self.git("add", ".")
        self.git("commit", "-qm", "branch change")
        self.write("src/staged.ts")
        self.git("add", ".")
        self.write("src/unstaged.ts", "changed\n")
        self.write("src/untracked.ts")
        self.write("scripts/__pycache__/old.pyc")
        result = self.inspect()
        self.assertEqual(result["profile"], "frontend")
        self.assertEqual(result["files"], [
            "src/committed.ts", "src/staged.ts", "src/unstaged.ts", "src/untracked.ts",
        ])

    def test_real_git_guidance_provenance_keeps_frontend_narrow(self):
        self.write("src-tauri/workspace-scaffold/AGENTS.md", "base guidance\n")
        self.write("src-tauri/workspace-scaffold/OLD.md", "old guidance\n")
        self.git("add", ".")
        self.git("commit", "-qm", "guidance base")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        self.write("src/App.tsx")
        self.git("add", ".")
        self.git("commit", "-qm", "frontend branch")
        for operation in ("unstaged", "staged", "committed", "untracked", "rename", "delete"):
            with self.subTest(operation=operation):
                if operation in ("unstaged", "staged", "committed"):
                    self.write("src-tauri/workspace-scaffold/AGENTS.md", operation)
                    if operation != "unstaged":
                        self.git("add", ".")
                    if operation == "committed":
                        self.git("commit", "-qm", "guidance branch")
                elif operation == "untracked":
                    self.write("src-tauri/workspace-scaffold/NEW.md")
                elif operation == "rename":
                    self.git("mv", "src-tauri/workspace-scaffold/OLD.md", "src-tauri/workspace-scaffold/MOVED.md")
                else:
                    (self.root / "src-tauri/workspace-scaffold/AGENTS.md").unlink()
                result = self.inspect()
                self.assertEqual(result["profile"], "frontend", result)
                self.assertTrue(result["scaffold_changed"])
                self.assertIn("Scaffold ownership", result["stages"])
                self.assertNotIn("Rust build", result["stages"])
                self.assertNotIn("Tauri app build (no raw DMG)", result["stages"])

    def test_shell_ownership_stage_blocks_invalid_markdown_enrollment(self):
        self.install_command_probes()
        self.write("scripts/cache_probe.py", "VALUE = 42\n")
        self.write("src-tauri/workspace-scaffold/AGENTS.md", "base guidance\n")
        self.write("src-tauri/workspace-scaffold/scaffold-ownership.json", json.dumps({
            "schemaVersion": 1, "files": [{"path": "AGENTS.md", "ownership": "scaffold-owned"}],
        }))
        self.git("add", ".")
        self.git("commit", "-qm", "enrolled scaffold base")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        self.write("src-tauri/workspace-scaffold/AGENTS.md", "## Benign rewording\n")
        log = self.tmp / "commands.log"
        scaffold_check = "python3 scripts/check_workspace_scaffold_drift.py --check-manifest"
        for tier in ("fast", "final"):
            with self.subTest(tier=tier):
                log.unlink(missing_ok=True)
                output = self.run_command("/bin/bash", "scripts/local-full-ci.sh", "--" + tier)
                self.assertIn("Profile: exempt", output)
                calls = log.read_text().splitlines()
                self.assertEqual(calls.count(scaffold_check), 1)
                self.assertFalse(any(call.startswith(("npm ", "cargo ", "rustup ")) for call in calls))
        self.write("src/App.tsx")
        log.unlink()
        output = self.run_command("/bin/bash", "scripts/local-full-ci.sh", "--final")
        self.assertIn("Profile: frontend", output)
        calls = log.read_text().splitlines()
        self.assertLess(calls.index(scaffold_check), calls.index("npm test"))
        self.assertFalse(any(call.startswith(("cargo ", "rustup ")) for call in calls))
        self.write("src-tauri/workspace-scaffold/NEW.md")
        log.unlink()
        invalid = subprocess.run(["/bin/bash", "scripts/local-full-ci.sh", "--final"],
                                 cwd=self.root, env=self.env, text=True, capture_output=True)
        self.assertNotEqual(invalid.returncode, 0)
        self.assertIn("missing ownership records", invalid.stderr)
        calls = log.read_text().splitlines()
        self.assertEqual(calls[-1], scaffold_check)
        self.assertNotIn("npm test", calls)

    def test_unknown_and_near_miss_paths_still_fail_closed(self):
        for path in (
            "scripts/new_helper.py", "scripts/__pycache__/config.json",
            "scripts/cache.pyc.txt", "scripts/cache.pyo.backup", "scripts/cache.pyc/config.json",
            "scripts/cache.pyo/config.json", "scripts/cache.pyd", "unknown.config",
        ):
            with self.subTest(path=path):
                self.write(path)
                result = self.inspect()
                self.assertEqual(result["files"], [path])
                self.assertEqual(result["profile"], "full")
                (self.root / path).unlink()

    def test_explicit_bytecode_paths_are_not_classifier_exemptions(self):
        result = self.inspect("scripts/cache.pyc", "src/App.tsx")
        self.assertEqual(result["profile"], "full")
        self.assertIn("scripts/cache.pyc", result["files"])

    def test_real_git_error_keeps_diagnostics_and_full_stages(self):
        result = self.inspect("--base", "missing-base")
        self.assertTrue(result["classification_failed"])
        self.assertEqual(result["profile"], "full")
        self.assertIn("missing-base", result["reason"])
        self.assertIn("Tauri app build (no raw DMG)", result["stages"])

    def install_command_probes(self):
        bin_dir = self.tmp / "bin with spaces"
        bin_dir.mkdir()
        self.env.update(
            PATH=str(bin_dir) + os.pathsep + self.env["PATH"],
            BYTECODE_TEST_PYTHON=sys.executable,
            BYTECODE_TEST_LOG=str(self.tmp / "commands.log"),
            PIVAN_WORKSPACE_ROOT="sentinel", PIVAN_WORKTREE_ROOT="sentinel",
            PIVAN_REPOSITORIES_ROOT="sentinel",
        )
        python_probe = bin_dir / "python3"
        python_probe.write_text(
            '#!/bin/bash\nset -e\n'
            'test "$PYTHONDONTWRITEBYTECODE" = 1\n'
            'test -z "${PIVAN_WORKSPACE_ROOT+x}${PIVAN_WORKTREE_ROOT+x}${PIVAN_REPOSITORIES_ROOT+x}${BASH_ENV+x}"\n'
            'printf "python3 %s\\n" "$*" >> "$BYTECODE_TEST_LOG"\n'
            '"$BYTECODE_TEST_PYTHON" -c "import cache_probe"\n'
            'exec "$BYTECODE_TEST_PYTHON" "$@"\n'
        )
        python_probe.chmod(0o755)
        self.env["PIVAN_HARNESS_PYTHON"] = str(python_probe)
        for name in ("npm", "npx", "cargo", "rustup"):
            probe = bin_dir / name
            probe.write_text(
                '#!/bin/bash\nset -e\n'
                'printf "%s %s\\n" "${0##*/}" "$*" >> "$BYTECODE_TEST_LOG"\n'
                'case "${0##*/}" in cargo|rustup) exit 99;; esac\n'
                'python3 -c "import cache_probe"\n'
            )
            probe.chmod(0o755)

    def test_fast_and_final_shell_entry_points_suppress_all_python_children(self):
        self.install_command_probes()
        self.write("scripts/cache_probe.py", "VALUE = 42\n")
        self.git("add", ".")
        self.git("commit", "-qm", "child probe")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        log = self.tmp / "commands.log"
        commands = []
        for profile, paths in (("none", []), ("exempt", ["docs/guide.md"]), ("frontend", ["src/App.tsx"])):
            for path in paths:
                self.write(path)
            for tier in ("fast", "final"):
                with self.subTest(profile=profile, tier=tier):
                    output = self.run_command("/bin/bash", "scripts/local-full-ci.sh", "--" + tier)
                    self.assertIn(f"Profile: {profile}", output)
                    self.assertIn("Classification failed: no", output)
                    calls = log.read_text().splitlines()[len(commands):]
                    commands.extend(calls)
                    self.assertIn(f"python3 scripts/local_full_ci_applicability.py --base origin/main --head HEAD --tier {tier} --json", calls)
                    self.assertEqual(self.bytecode(), [])
                    for script in ("check_doc_budgets.py", "check_markdown_links.py", "check_doc_test_inputs.py"):
                        self.assertEqual(calls.count(f"python3 scripts/{script}"), int(profile != "none"))
                    self.assertEqual(calls.count("npm run -s build"), int(profile == "frontend"))
                    self.assertEqual(calls.count("npm test"), int(profile == "frontend" and tier == "final"))
                    self.assertNotIn("python3 scripts/check_rust_lint.py", calls)
            for path in paths:
                (self.root / path).unlink()
        self.assertIn("python3 scripts/check_adr_code_locations.py", commands)
        self.assertIn("python3 scripts/check_harness_layers.py", commands)
        self.assertIn("python3 -m unittest scripts.tests.test_check_harness_layers "
                      "scripts.tests.test_python_test_separation", commands)
        self.assertIn("python3 scripts/check_production_file_sizes.py", commands)
        self.assertIn("python3 -m unittest scripts.tests.test_check_production_file_sizes", commands)
        self.assertIn("python3 scripts/check_doc_budgets.py", commands)
        self.assertIn("python3 -m unittest scripts.tests.test_check_doc_budgets", commands)
        self.assertIn("python3 scripts/check_markdown_links.py", commands)
        self.assertIn("python3 -m unittest scripts.tests.test_check_markdown_links", commands)
        self.assertIn("python3 scripts/check_doc_test_inputs.py", commands)
        self.assertIn("python3 -m unittest scripts.tests.test_check_doc_test_inputs scripts.tests.test_documentation_routes", commands)
        self.assertIn("python3 scripts/collect_release_note_fragments.py --check", commands)
        self.assertIn("npm test", commands)
        self.assertIn("npx knip --production", commands)


if __name__ == "__main__":
    unittest.main()
