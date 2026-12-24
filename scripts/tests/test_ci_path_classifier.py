import itertools
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from scripts import ci_path_classifier as classifier, doc_test_inputs
from scripts.ci_path_classifier import classify_paths, classify_trees, fail_closed
from scripts.local_full_ci_applicability import evaluate
from scripts.tests.test_release_metadata import metadata

ROOT = Path(__file__).resolve().parents[2]
PROVIDER_PREFIX = "https://api.github.com/repos/example/repo/"
PROVIDER_RUNNER = """import http.client, io, json, os, runpy
from urllib import request
responses = json.loads(os.environ["FIXTURE_PROVIDER"])
log = open(os.environ["FIXTURE_LOG"], "a")
def response(req, timeout):
    assert 0 < timeout <= 10 and req.get_header("Authorization") == "Bearer fixture-only"
    if req.full_url == "https://api.github.com/graphql":
        assert req.get_method() == "POST"
        payload = json.loads(req.data)
        assert "wasSignedByGitHub" in payload["query"] and payload["variables"]["sha"] == os.environ["AFTER"]
        path = "graphql"
    else:
        assert req.get_method() == "GET" and req.data is None
        assert req.full_url.startswith(os.environ["FIXTURE_PREFIX"]), req.full_url
        path = req.full_url[len(os.environ["FIXTURE_PREFIX"]):]
    log.write(path + "\\n")
    log.flush()
    body = responses[path]
    if body == "provider-error":
        raise OSError("fixture provider unavailable")
    if body == "incomplete-read":
        raise http.client.IncompleteRead(b"")
    return io.BytesIO(body.encode() if isinstance(body, str) else json.dumps(body).encode())
request.urlopen = response
runpy.run_path(os.environ["SCRIPT"], run_name="__main__")
"""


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

    def test_removed_mermaid_fence_in_pr_1734_selects_node(self):
        incident = ['README.md', 'docs/components-overview.md', 'docs/doc-budgets.json',
                    'docs/pivan-overview.md', 'docs/product-overview.md']
        for paths in (incident, ['docs/product-overview.md']):
            with self.subTest(paths=paths):
                self.assert_jobs(paths, full=True, docs=False, node=True)
        self.assert_jobs(['docs/product-overview.md', 'src-tauri/src/lib.rs'], full=True,
                         docs=False, node=True, rust=True, harness=True)

    def test_native_launch_split_in_pr_1740_selects_packaging_vitest_without_dropping_rust_or_harness(self):
        incident = ['src-tauri/src/pi_rpc_ops.rs', 'src-tauri/src/pi_rpc_ops/session_launch.rs', 'docs/backend-architecture.md']
        self.assert_jobs(incident, full=True, docs=False, node=True, rust=True, harness=True)
        self.assert_jobs(['src/piExtensions/pivanSessionCatalog.ts'], full=True, docs=False, node=True, rust=True)
        self.assert_jobs(['src-tauri/src/lib.rs'], full=True, docs=False, rust=True, harness=True)

    def test_registry_does_not_make_an_unknown_path_narrow(self):
        path = 'scripts/unowned.py'
        registry = (doc_test_inputs.DocTestInput(path, False, frozenset({'node'}), 'src/__tests__/reader.repo.test.ts'),)
        with patch.object(doc_test_inputs, 'load_doc_test_inputs', return_value=registry):
            self.assert_jobs([path], full=True, docs=False, node=True, rust=True, harness=True)
            self.assertEqual(evaluate([path]).profile, 'full')

    def test_missing_registry_selects_all_domains_and_keeps_release_note_flag(self):
        with patch.object(doc_test_inputs, 'REGISTRY', Path(__file__).with_suffix('.nonexistent.json')):
            decision = self.assert_jobs(['docs/guide.md', 'release-notes/note.md'], full=True, docs=False,
                                        release_notes=True, node=True, rust=True, harness=True)
        self.assertTrue(decision.routing_unavailable)
        self.assertTrue(decision.release_notes_changed)

    def test_docs_only_skips_heavyweight_jobs(self):
        result = self.assert_jobs(
            ["docs/dev-bridge.md", "README.md"],
            full=False,
            docs=True,
        )
        self.assertEqual(result.files, ['README.md', 'docs/dev-bridge.md'])

    def test_unsafe_invariant_record_selects_rust_but_other_adrs_stay_docs(self):
        self.assert_jobs(["docs/adr/0005-unsafe-ffi-invariants.md"], full=True, docs=False, rust=True)
        for path in ("docs/adr/0004-file-watching-ownership.md", "docs/adr/README.md",
                     "docs/adr/0005-unsafe-ffi-invariants.md.bak", "other/docs/adr/0005-unsafe-ffi-invariants.md"):
            with self.subTest(path=path):
                result = classify_paths([path])
                self.assertFalse(result.rust_ci, result)

    def test_locking_inventory_and_shared_helper_select_both_owners_not_node(self):
        for path in ('scripts/locking-contract-exceptions.json', 'scripts/locking_contract.py'):
            with self.subTest(path=path):
                self.assert_jobs([path, 'docs/git-workflows.md'], full=True, docs=False, rust=True, harness=True)
        for path, rust in (
            ('scripts/rust_atomic_writes.py', True),
            ('scripts/rust_locking.py', True), ('scripts/rust_source_syntax.py', True),
            ('scripts/tests/test_rust_backend_guardrails.py', True), ('scripts/python_locking.py', False),
            ('scripts/tests/test_check_harness_layers.py', False),
        ):
            with self.subTest(path=path):
                self.assert_jobs([path], full=True, docs=False, rust=rust, harness=not rust)
        self.assert_jobs(['scripts/locking-contract-exceptions-copy.json'], full=True, docs=False,
                         node=True, rust=True, harness=True)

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

    def test_frontend_manifests_select_node_only(self):
        for manifest in ('frontend-tooling/frontend-decisions.json', 'frontend-tooling/frontend-test-types.json'):
            for companions in ([], ['src/App.tsx'], ['docs/dev-bridge.md'], ['release-notes/unreleased/note.md']):
                with self.subTest(manifest=manifest, companions=companions):
                    self.assert_jobs([manifest, *companions], full=True, docs=False, node=True,
                                     release_notes=companions == ['release-notes/unreleased/note.md'])

    def test_frontend_manifests_do_not_narrow_ambiguous_mixes(self):
        for manifest in ('frontend-tooling/frontend-decisions.json', 'frontend-tooling/frontend-test-types.json'):
            for companion in ('frontend-tooling/frontend-test-types.mjs', 'scripts/check_frontend_decisions.mjs',
                              '.github/workflows/ci.yaml', 'frontend-tooling/frontend-ownership.json',
                              manifest + '.bak'):
                with self.subTest(manifest=manifest, companion=companion):
                    self.assert_jobs([manifest, companion], full=True, docs=False,
                                     node=True, rust=True, harness=True)

    def test_launcher_inputs_keep_harness_coverage_without_the_frontend_wrapper(self):
        launcher_inputs = (
            "launch-dev.sh", "scripts/launch_dev_smoke.sh", "scripts/dev_smoke_launch.py",
            "scripts/dev_bridge.sh", "scripts/python_runtime.sh", "scripts/cargo_worktree.py",
            "scripts/cargo_worktree.sh", "scripts/tests/test_dev_smoke_launch.py",
            "tools/pivan-harness/tests/test_cargo_smoke.py", "tools/pivan-harness/cli.py",
            "tools/pivan-harness/runtime/agent/task_scratch.py",
            "tools/pivan-harness/runtime/agent/task_scratch_categories.py",
            "tools/pivan-harness/runtime/agent/task_retention_identity.py",
            "tools/pivan-harness/runtime/agent/task_resource_fence.py",
            "tools/pivan-harness/runtime/agent/task_worktree_owner.py",
            "tools/pivan-harness/runtime/agent/task_retention_progress.py",
            "package.json", "package-lock.json",
        )
        original, edited = ("100644", "original"), ("100644", "edited")
        frontend = "src/App.tsx"
        for path in launcher_inputs:
            scenarios = {
                "add": ({}, {path: original}),
                "edit": ({path: original}, {path: edited}),
                "delete": ({path: original}, {}),
                "rename out": ({path: original}, {frontend: original}),
                "rename in": ({frontend: original}, {path: original}),
                "mixed": ({path: original}, {path: edited, frontend: original, "unknown.cfg": original}),
            }
            for scenario, (before, after) in scenarios.items():
                with self.subTest(path=path, scenario=scenario):
                    hosted = classify_trees(before, after, self.fail)
                    self.assertTrue(hosted.harness_ci, hosted)
                    self.assertIn(evaluate(hosted.files).profile, {"full", "harness"})

    def test_local_ci_bytecode_inputs_keep_required_harness_coverage(self):
        inputs = (
            ".gitignore", "scripts/local-full-ci.sh", "scripts/local_full_ci_applicability.py",
            "scripts/ci_path_classifier.py", "scripts/check_workspace_scaffold_drift.py",
            "scripts/cargo_worktree.py", "scripts/cargo_worktree.sh",
            "scripts/tests/test_local_full_ci_applicability.py",
            "tools/pivan-harness/tests/ci/test_local_ci_regressions.py",
            "scripts/harness_test_batches.py", "unknown.cfg",
        )
        original, edited = ("100644", "original"), ("100644", "edited")
        for path in inputs:
            initial = {path: original}
            for change, before, after in (
                ("edit", initial, {path: edited}),
                ("delete", initial, {}),
                ("rename with frontend edit", {**initial, "src/App.tsx": original},
                 {"docs/renamed.md": original, "src/App.tsx": edited}),
            ):
                with self.subTest(path=path, change=change):
                    hosted = classify_trees(before, after, self.fail)
                    self.assertIn(path, hosted.files)
                    self.assertTrue(hosted.harness_ci, hosted)

    def test_rust_source_runs_rust_and_harness_jobs_not_node(self):
        for path in ("src-tauri/src/lib.rs", "src-tauri/crates/pivan-domain/src/task/identity.rs"):
            with self.subTest(path=path):
                result = self.assert_jobs([path], full=True, docs=False, rust=True, harness=True)
                self.assertEqual(result.files, [path])

    def test_rust_config_outside_source_keeps_rust_jobs_only(self):
        self.assert_jobs(
            ["src-tauri/Cargo.toml", "src-tauri/Cargo.lock"],
            full=True,
            docs=False,
            rust=True,
        )
        self.assert_jobs(["src-tauri/tauri.conf.json"], full=True, docs=False, node=True, rust=True)

    def test_rust_lint_inputs_select_rust_only(self):
        for path in ("scripts/check_rust_lint.py", "scripts/rust-lint.json", "scripts/tests/test_check_rust_lint.py",
                     "src-tauri/clippy.toml"):
            with self.subTest(path=path):
                self.assert_jobs([path, "docs/guide.md"], full=True, docs=False, rust=True)
        self.assert_jobs(["rust-toolchain.toml"], full=True, docs=False, rust=True, harness=True)

    def test_harness_only_runs_harness_job_not_node_or_rust(self):
        self.assert_jobs(
            ["tools/pivan-harness/cli.py", "tools/pivan-harness/tests/test_cli.py"],
            full=True,
            docs=False,
            harness=True,
        )

    def test_harness_owned_exact_paths_select_harness_only(self):
        for path in ("scripts/check_harness_layers.py", "scripts/tests/test_check_harness_layers.py",
                     "scripts/python_ast_paths.py", "scripts/python_test_separation.py",
                     "scripts/tests/test_python_test_separation.py",
                     "tools/pivan-harness/harness-layers.json", "scripts/python-dead-code.json",
                     "scripts/check_production_file_sizes.py", "scripts/production-file-sizes.json",
                     "scripts/tests/test_check_production_file_sizes.py",
                     "ruff.toml", "scripts/check_python_lint.py", "scripts/python-lint-requirements.txt",
                     "scripts/python-lint.json", "scripts/tests/test_check_python_lint.py",
                     "scripts/check_doc_budgets.py", "scripts/tests/test_check_doc_budgets.py",
                     "scripts/check_markdown_links.py", "scripts/tests/test_check_markdown_links.py"):
            with self.subTest(path=path):
                self.assert_jobs([path, "docs/guide.md"], full=True, docs=False, harness=True)
        for unknown in ("scripts/check_harness_layers_extra.py", "scripts/tests/test_check_harness_layers_extra.py",
                        "scripts/check_python_dead_code.py", "scripts/python-dead-code-requirements.txt",
                        "scripts/production-file-sizes-extra.json", "scripts/python-lint-extra.json"):
            with self.subTest(path=unknown):
                result = self.assert_jobs([unknown], full=True, docs=False, node=True, rust=True, harness=True)
                self.assertEqual(result.files, [unknown])

    def test_doc_budget_manifest_update_with_guide_stays_docs_only(self):
        self.assert_jobs(["docs/guide.md", "docs/doc-budgets.json"], full=False, docs=True)

    def test_frontend_and_rust_mixed_runs_both_relevant_job_sets(self):
        self.assert_jobs(
            ["src/App.tsx", "src-tauri/src/lib.rs"],
            full=True,
            docs=False,
            node=True,
            rust=True,
            harness=True,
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
        self.assertEqual(result.files, ['.github/workflows/ci.yaml', 'scripts/ci_path_classifier.py'])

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
            "scripts/rust_layers.py": ("rust", "src-tauri/src/lib.rs"),
            "scripts/tests/test_rust_layers.py": ("rust", "src-tauri/src/lib.rs"),
            "src-tauri/rust-layers.json": ("rust", "src-tauri/src/lib.rs"),
            "docs/adr/0005-unsafe-ffi-invariants.md": ("rust", "src-tauri/src/lib.rs"),
            "vitest.config.ts": ("node", "src/App.tsx"),
        }
        for path, (domain, source) in ownership.items():
            for spelling in (path, "./" + path, path.replace("/", "\\")):
                for extra in ([], [source], ["docs/guide.md", ".github/pr-assets/T1009/smoke.png", "release-notes/unreleased/T1009.md"]):
                    with self.subTest(path=spelling, extra=extra):
                        result = self.assert_jobs(
                            [spelling, *extra], full=True, docs=False,
                            release_notes=any(p.startswith("release-notes/") for p in extra),
                            harness=source in extra and source.startswith("src-tauri/src/"),
                            **{domain: True},
                        )
                        self.assertIn(path, result.files)
        for a, b in itertools.combinations(ownership, 2):
            with self.subTest(pair=(a, b)):
                self.assert_jobs([a, b], full=True, docs=False,
                                 **{ownership[p][0]: True for p in (a, b)})

    def test_owned_scripts_do_not_exempt_ambiguous_neighbors(self):
        for unknown in (
            "vitest.config.ts.bak", "vitest.config.py",
            "scripts/check-rust-backend-guardrails-extra.py",
            "scripts/tests/test_rust_backend_guardrails_extra.py",
            "other/vitest.config.ts", "scripts/new-rust-helper.py",
            "scripts/ci_path_classifier.py", "scripts/local_full_ci_applicability.py",
            "scripts/local-full-ci.sh", "package.json", "package-lock.json",
            ".github/workflows/ci.yaml", "unknown.config",
        ):
            with self.subTest(path=unknown):
                result = self.assert_jobs(
                    ["vitest.config.ts", unknown], full=True, docs=False,
                    node=True, rust=True, harness=True,
                )
                self.assertIn(unknown, result.files)

    def test_neutral_guidance_does_not_add_jobs_in_mixed_sets(self):
        guidance = ["src/README.md", "tools/pivan-harness/README.md"]
        self.assert_jobs(guidance, full=False, docs=True)
        for source, domain in [("src/App.tsx", "node"), ("src-tauri/src/lib.rs", "rust"),
                               ("tools/pivan-harness/cli.py", "harness")]:
            with self.subTest(source=source):
                jobs = {domain: True, "harness": domain in ("harness", "rust")}
                self.assert_jobs([*guidance, source], full=True, docs=False, **jobs)
        self.assert_jobs([*guidance, "src/App.tsx", "src-tauri/src/lib.rs"],
                         full=True, docs=False, node=True, rust=True, harness=True)

    def test_non_markdown_scaffold_inputs_remain_native(self):
        for path in ["scaffold-ownership.json", ".githooks/pre-commit", "config.json", "unknown.seed"]:
            with self.subTest(path=path):
                result = self.assert_jobs(["src-tauri/workspace-scaffold/" + path,
                                           "src-tauri/workspace-scaffold/AGENTS.md"],
                                          full=True, docs=False, rust=True, harness=True,
                                          node=path == "scaffold-ownership.json")
                self.assertEqual(result.as_github_outputs()["scaffold_changed"], "true")
        self.assert_jobs(["src-tauri/build.rs"], full=True, docs=False, rust=True, node=True)
        self.assert_jobs(["src-tauri/src/workspace_ops/lifecycle.rs"], full=True, docs=False, rust=True, harness=True)

    def test_scaffold_integrity_is_selected_even_for_pure_markdown(self):
        for path in ["AGENTS.md", "NEW.md", ".agents/skills/renamed/SKILL.md"]:
            result = self.assert_jobs(["src-tauri/workspace-scaffold/" + path], full=True, docs=False, harness=True)
            self.assertEqual(result.as_github_outputs()["scaffold_changed"], "true")
        self.assertEqual(classify_paths(["docs/guide.md"]).as_github_outputs()["scaffold_changed"], "false")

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


def runs_path(page):
    return (f"actions/workflows/ci.yaml/runs?branch=main&event=push&status=success"
            f"&per_page={classifier.GREEN_RUNS_PER_PAGE}&page={page}")


def jobs_path(run_id):
    return f"actions/runs/{run_id}/jobs?filter=latest&per_page=100"


def green_run(run_id, sha, **overrides):
    return {"id": run_id, "head_sha": sha, "head_branch": "main", "event": "push",
            "path": ".github/workflows/ci.yaml", "status": "completed", "conclusion": "success",
            "run_attempt": 1, **overrides}


def jobs(run_id, sha, verdict="success", attempt=1):
    rows = [{"name": "Change scope / Repository checks", "status": "completed", "conclusion": "success"}]
    if verdict is not None:
        rows.append({"name": "Required CI", "status": "completed", "conclusion": verdict})
    for row in rows:
        row.update(run_id=run_id, run_attempt=attempt, head_sha=sha)
    return {"total_count": len(rows), "jobs": rows}


class GitFixture:
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.temp.name)
        cls.git("init", "-q", "-b", "main")
        cls.git("config", "user.name", "Fixture")
        cls.git("config", "user.email", "fixture@example.test")
        cls.green = cls.commit({**metadata("0.3.2"), "docs/guide.md": "guide", "release-notes/unreleased/T1.md": "note",
                                "src-tauri/workspace-scaffold/AGENTS.md": "scaffold", "src/App.tsx": "app",
                                "src-tauri/src/lib.rs": "lib", "tools/pivan-harness/cli.py": "cli"})
        cls.git("remote", "add", "origin", str(cls.root))

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    @classmethod
    def git(cls, *args):
        return subprocess.run(["git", *args], cwd=cls.root, capture_output=True, text=True, check=True).stdout.strip()

    @classmethod
    def commit(cls, files):
        for path, text in files.items():
            target = cls.root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text)
        cls.git("add", ".")
        cls.git("commit", "-qm", "fixture")
        return cls.git("rev-parse", "HEAD")

    @classmethod
    def branch(cls, name, *changes):
        cls.git("checkout", "-q", "-b", name, cls.green)
        return [cls.commit(files) for files in changes]


class TestMainLastGreenSelection(GitFixture, unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.older, cls.unverified, cls.head = cls.branch(
            "history", {"tools/pivan-harness/cli.py": "older green"}, {"src/App.tsx": "unverified"},
            {"src-tauri/src/lib.rs": "head"})
        cls.rewritten, = cls.branch("rewritten", {"docs/guide.md": "rewritten history"})

    def select(self, provider, after=None):
        requests = []

        def query(path):
            requests.append(path)
            body = provider[path]
            if isinstance(body, Exception):
                raise body
            return body

        def is_ancestor(ancestor, descendant):
            return subprocess.run(["git", "merge-base", "--is-ancestor", ancestor, descendant],
                                  cwd=self.root, capture_output=True).returncode == 0

        return classifier.last_green_base(after or self.head, query, ".github/workflows/ci.yaml", is_ancestor), requests

    def provider(self, *runs, verdicts=None):
        verdicts = verdicts or {}
        responses = {runs_path(1): {"total_count": len(runs), "workflow_runs": list(runs)}}
        for run in runs:
            responses[jobs_path(run["id"])] = jobs(run["id"], run["head_sha"], verdicts.get(run["id"], "success"))
        return responses

    def assert_unavailable(self, provider, reason):
        with self.assertRaisesRegex(classifier.BaseUnavailable, reason):
            self.select(provider)

    def test_newest_required_ci_green_ancestor_wins(self):
        (base, run_id), requests = self.select(self.provider(green_run(201, self.unverified), green_run(102, self.older)))
        self.assertEqual((base, run_id), (self.unverified, 201))
        self.assertEqual(requests, [runs_path(1), jobs_path(201)])

    def test_rerun_of_head_and_non_green_verdicts_are_skipped(self):
        for verdict in ("cancelled", "skipped", "neutral", "failure", "in_progress", None):
            with self.subTest(verdict=verdict):
                provider = self.provider(green_run(300, self.head), green_run(201, self.unverified),
                                         green_run(102, self.older), verdicts={201: verdict})
                (base, run_id), requests = self.select(provider)
                self.assertEqual((base, run_id), (self.older, 102))
                self.assertNotIn(jobs_path(300), requests)

    def test_required_ci_identity_must_match_the_listed_run(self):
        for field, value in (("run_attempt", 2), ("head_sha", "f" * 40), ("run_id", 999), ("status", "queued")):
            with self.subTest(field=field):
                provider = self.provider(green_run(102, self.older))
                provider[jobs_path(102)]["jobs"][1][field] = value
                self.assert_unavailable(provider, "no earlier Required CI-green main run")
        provider = self.provider(green_run(102, self.older))
        provider[jobs_path(102)]["jobs"].append(dict(provider[jobs_path(102)]["jobs"][1]))
        provider[jobs_path(102)]["total_count"] = 3
        self.assert_unavailable(provider, "no earlier Required CI-green main run")

    def test_non_ancestor_green_commit_is_unavailable(self):
        self.assert_unavailable(self.provider(green_run(101, self.rewritten), green_run(100, self.green)),
                                "is not an ancestor of head")

    def test_pagination_bound_and_short_pages(self):
        size, pages = classifier.GREEN_RUNS_PER_PAGE, classifier.GREEN_RUN_PAGES
        provider = {}
        for page in range(1, pages + 1):
            runs = [green_run(page * 1000 + index, self.green) for index in range(size)]
            provider[runs_path(page)] = {"total_count": 99, "workflow_runs": runs}
            for run in runs:
                provider[jobs_path(run["id"])] = jobs(run["id"], self.green, None)
        with self.assertRaisesRegex(classifier.BaseUnavailable, f"newest {size * pages} successful runs"):
            self.select(provider)
        provider[jobs_path(pages * 1000 + size - 1)] = jobs(pages * 1000 + size - 1, self.green)
        (base, run_id), requests = self.select(provider)
        self.assertEqual((base, run_id), (self.green, pages * 1000 + size - 1))
        self.assertIn(runs_path(pages), requests)
        short = self.provider(green_run(101, self.green), verdicts={101: None})
        self.assert_unavailable(short, "no earlier Required CI-green main run")
        self.assertNotIn(runs_path(2), self.select(self.provider(green_run(101, self.green)))[1])

    def test_provider_and_malformed_responses_are_unavailable(self):
        good = self.provider(green_run(101, self.green))
        cases = {
            "provider": ({**good, runs_path(1): classifier.BaseUnavailable("provider request failed: OSError")},
                         "provider request failed"),
            "jobs-provider": ({**good, jobs_path(101): classifier.BaseUnavailable("provider request failed: X")},
                              "provider request failed"),
            "runs-shape": ({**good, runs_path(1): {"workflow_runs": "x"}}, "malformed workflow-run response"),
            "runs-list": ({**good, runs_path(1): []}, "malformed workflow-run response"),
            "oversized-page": ({**good, runs_path(1): {"workflow_runs": [green_run(101, self.green)] * 11}},
                               "malformed workflow-run response"),
            "jobs-count": ({**good, jobs_path(101): {**good[jobs_path(101)], "total_count": 9}}, "malformed job response"),
            "jobs-shape": ({**good, jobs_path(101): {"total_count": 1, "jobs": ["x"]}}, "malformed job response"),
        }
        for field, value in (("head_branch", "feature"), ("event", "workflow_dispatch"), ("conclusion", "cancelled"),
                             ("path", ".github/workflows/other.yaml"), ("head_sha", "short"), ("id", True),
                             ("status", "in_progress"), ("run_attempt", 0)):
            cases[field] = ({**good, runs_path(1): {"workflow_runs": [green_run(101, self.green, **{field: value})]}},
                            "malformed workflow-run response")
        for name, (provider, reason) in cases.items():
            with self.subTest(case=name):
                self.assert_unavailable(provider, reason)

    def test_provider_identity_inputs(self):
        self.assertEqual(classifier.workflow_path("o/r/.github/workflows/ci.yaml@refs/heads/main"),
                         ".github/workflows/ci.yaml")
        for value in ("", "o/r/ci.yaml@refs/heads/main", "o/r/.github/workflows/../ci.yaml@x",
                      "o/r/.github/workflows/ci.yaml"):
            with self.subTest(value=value), self.assertRaises(classifier.BaseUnavailable):
                classifier.workflow_path(value)
        ref = "example/repo/.github/workflows/ci.yaml@refs/heads/main"
        for env in ({"GITHUB_WORKFLOW_REF": ref, "GITHUB_REPOSITORY": "example/repo"},
                    {"GITHUB_WORKFLOW_REF": ref, "GH_TOKEN": "fixture-only", "GITHUB_REPOSITORY": "bad repo"},
                    {"GH_TOKEN": "fixture-only", "GITHUB_REPOSITORY": "example/repo"}):
            with self.subTest(env=sorted(env)), self.assertRaises(classifier.BaseUnavailable) as caught:
                classifier.main_base(self.head, env)
            self.assertNotIn("fixture-only", str(caught.exception))


class TestMainPushDispatch(GitFixture, unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        *_, cls.head = cls.branch("history", {"src-tauri/src/lib.rs": "cancelled rust change"},
                                  {"src/App.tsx": "cancelled frontend change"}, {"docs/guide.md": "docs head"})
        *_, cls.metadata_head = cls.branch("metadata", metadata("0.3.3"), {"release-notes/unreleased/T2.md": "note"})
        *_, cls.hidden_head = cls.branch("hidden", {"src/App.tsx": "hidden source"}, metadata("0.3.4"))
        *_, cls.docs_head = cls.branch("docs", {"docs/guide.md": "one"}, {"release-notes/unreleased/T3.md": "two"})
        broken = metadata("0.3.3")
        broken["package-lock.json"] = broken["package-lock.json"].replace('"version": "0.3.3"', '"version": "0.3.4"', 1)
        cls.broken_head, = cls.branch("broken", broken)
        cls.git("checkout", "-q", "main")
        *_, cls.feature_head = cls.branch("feature", {"src/App.tsx": "feature source"}, {"docs/guide.md": "feature"})
        cls.git("checkout", "-q", "main")
        cls.commit({"src-tauri/src/lib.rs": "main-only change"})

    def dispatch(self, after, provider, ref="refs/heads/main", token="fixture-only"):
        scratch = Path(tempfile.mkdtemp(dir=self.root.parent))
        self.addCleanup(lambda: [path.unlink() for path in scratch.iterdir()] and None or scratch.rmdir())
        output, summary, log = (scratch / name for name in ("outputs", "summary", "requests"))
        for path in (output, summary, log):
            path.write_text("")
        env = {key: value for key, value in os.environ.items()
               if not key.startswith("GITHUB_") and key not in {"GH_TOKEN", "BEFORE"}}
        env.update(SCRIPT=str(ROOT / "scripts/ci_path_classifier.py"), FIXTURE_PROVIDER=json.dumps(provider),
                   FIXTURE_LOG=str(log), FIXTURE_PREFIX=PROVIDER_PREFIX, AFTER=after, REF=ref,
                   GITHUB_REPOSITORY="example/repo",
                   GITHUB_WORKFLOW_REF="example/repo/.github/workflows/ci.yaml@refs/heads/main")
        if token:
            env["GH_TOKEN"] = token
        result = subprocess.run([sys.executable, "-c", PROVIDER_RUNNER, "--push", "--github-output", str(output),
                                 "--summary", str(summary)], cwd=self.root, env=env, capture_output=True,
                                text=True, timeout=60)
        self.assertNotIn("Traceback", result.stderr)
        self.assertNotIn("fixture-only", result.stdout + result.stderr + summary.read_text())
        outputs = dict(line.split("=", 1) for line in output.read_text().splitlines())
        return result, outputs, summary.read_text(), log.read_text().splitlines()

    def last_green(self, verdict="success"):
        return {runs_path(1): {"total_count": 1, "workflow_runs": [green_run(101, self.green)]},
                jobs_path(101): jobs(101, self.green, verdict)}

    def domains(self, outputs):
        return tuple(outputs[key] for key in ("full_ci", "docs_only", "node_ci", "rust_ci", "harness_ci",
                                               "release_metadata_only", "release_notes_changed", "scaffold_changed"))

    def test_cancelled_intermediate_pushes_are_validated_together_from_last_green(self):
        result, outputs, summary, requests = self.dispatch(self.head, self.last_green())
        base = self.green
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.domains(outputs), ("true", "false", "true", "true", "true", "false", "false", "false"))
        fields = dict(line[2:].split(": ", 1) for line in summary.splitlines()
                      if line.startswith(("- Comparison: ", "- Base source: ")))
        self.assertEqual(tuple(fields["Comparison"].strip("`").split("..")), (base, self.head))
        self.assertEqual(int(fields["Base source"].split()[-1]), 101)
        self.assertNotIn("branch_merge_base", outputs)
        self.assertEqual(requests, [runs_path(1), jobs_path(101)])

    def test_unavailable_base_runs_every_domain_and_conditional_check_successfully(self):
        bogus = {runs_path(1): {"total_count": 1, "workflow_runs": [green_run(101, "e" * 40)]},
                 jobs_path(101): jobs(101, "e" * 40)}
        for name, provider, token, reason in (
                ("no-token", {}, "", "GitHub repository or token unavailable"),
                ("provider-error", {runs_path(1): "provider-error"}, "fixture-only", "provider request failed: OSError"),
                ("not-json", {runs_path(1): "<html>"}, "fixture-only", "provider request failed: JSONDecodeError"),
                ("incomplete", {runs_path(1): "incomplete-read"}, "fixture-only", "provider request failed: IncompleteRead"),
                ("unknown-commit", bogus, "fixture-only", "ancestry check failed"),
                ("not-green", self.last_green(verdict="cancelled"), "fixture-only", "no earlier Required CI-green")):
            with self.subTest(case=name):
                result, outputs, summary, _ = self.dispatch(self.head, provider, token=token)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(self.domains(outputs), ("true", "false", "true", "true", "true", "false", "true", "true"))
                self.assertIn(f"CI comparison: {classifier.EMPTY_TREE}..{self.head}", result.stdout)
                self.assertIn("- Base source: fallback: " + reason, summary)
                self.assertIn("validate all domains", summary)

    def test_release_metadata_and_docs_are_judged_over_the_whole_range(self):
        for head, expected in ((self.metadata_head, ("false", "false", "false", "false", "false", "true", "true", "false")),
                               (self.hidden_head, ("true", "false", "true", "true", "true", "false", "false", "false")),
                               (self.docs_head, ("false", "true", "false", "false", "false", "false", "true", "false"))):
            with self.subTest(head=head):
                result, outputs, _, _ = self.dispatch(head, self.last_green())
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(self.domains(outputs), expected)

    def test_content_proof_failure_keeps_failing_closed(self):
        result, outputs, _, _ = self.dispatch(self.broken_head, self.last_green())
        self.assertEqual(result.returncode, 1)
        self.assertEqual((outputs["node_ci"], outputs["release_metadata_only"]), ("true", "false"))

    def test_branch_pushes_keep_merge_base_without_provider_lookup(self):
        result, outputs, summary, requests = self.dispatch(self.feature_head, {}, ref="refs/heads/feature")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(requests, [])
        self.assertEqual(outputs["branch_merge_base"], self.green)
        self.assertIn(f"- Comparison: `{outputs['branch_merge_base']}..{self.feature_head}`", summary.splitlines())
        self.assertEqual((outputs["node_ci"], outputs["rust_ci"]), ("true", "false"))

    def test_unresolvable_branch_base_fails_without_emitting_a_pin(self):
        result, outputs, summary, requests = self.dispatch("f" * 40, {}, ref="refs/heads/feature")
        self.assertEqual(result.returncode, 1)
        self.assertNotIn("branch_merge_base", outputs)
        self.assertIn("Cannot resolve branch merge-base with origin/main", summary)
        self.assertEqual(requests, [])

if __name__ == "__main__":
    unittest.main()
