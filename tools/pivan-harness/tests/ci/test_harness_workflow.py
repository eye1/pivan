import importlib.util
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
WORKFLOW = ROOT / ".github" / "workflows" / "ci.yaml"
NIGHTLY_WORKFLOW = ROOT / ".github" / "workflows" / "nightly-macos-validation.yaml"
PYTHON_NIGHTLY = ROOT / ".github" / "workflows" / "nightly-python-qualification.yaml"
LOCAL_FULL_CI = ROOT / "scripts" / "local-full-ci.sh"
LOCAL_APPLICABILITY = ROOT / "scripts" / "local_full_ci_applicability.py"
SCAN_SCRIPT = HARNESS_ROOT / "runtime" / "ci" / "scan-open-kanban.sh"
OVERVIEW_DOC = ROOT / "docs" / "pivan-overview.md"
AGENT_WORKFLOW_DOC = ROOT / "docs" / "agent-task-workflow.md"


def load_applicability_module():
    spec = importlib.util.spec_from_file_location("local_full_ci_applicability", LOCAL_APPLICABILITY)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def local_full_steps() -> dict[str, int]:
    script = LOCAL_FULL_CI.read_text()
    steps: dict[str, int] = {}
    for match in re.finditer(r'^step "(.+)"', script, re.MULTILINE):
        steps[match.group(1)] = match.start()
    return steps


def assert_before(steps: dict[str, int], earlier: str, later: str):
    assert earlier in steps, f"missing local full step: {earlier}"
    assert later in steps, f"missing local full step: {later}"
    assert steps[earlier] < steps[later], f"{earlier} should run before {later}"


def test_pivan_ci_owns_portable_harness_tests():
    text = WORKFLOW.read_text()

    assert "harness-tooling:" in text
    assert "Harness tooling (Linux)" in text
    assert "python3 -m pytest tools/pivan-harness/tests" in text
    assert "find tools/pivan-harness/runtime" in text
    assert "scripts/ci/run-script-tests.sh" not in text


def test_push_ci_keeps_branch_push_trigger_and_safe_concurrency():
    text = WORKFLOW.read_text()

    assert "# Triggered on branch pushes only; release tag pushes are intentionally excluded." in text
    assert re.search(r'^on:\n  push:\n    branches:\n      - "\*\*"\n', text, re.MULTILINE)
    assert "pull_request:" not in text
    assert re.search(r"(?m)^    tags:", text) is None
    assert "concurrency:" in text
    assert "group: ${{ github.workflow }}-${{ github.ref }}" in text
    assert "cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}" in text


def test_workflows_preserve_npm_dependency_cache_contract():
    ci_text = WORKFLOW.read_text()
    nightly_text = NIGHTLY_WORKFLOW.read_text()

    for text in (ci_text, nightly_text):
        assert "uses: actions/setup-node@v6" in text
        assert 'node-version: "22"' in text
        assert 'cache: "npm"' in text
        assert "cache-dependency-path: package-lock.json" in text
        assert "node_modules" not in text


def test_push_rust_ci_declares_matrix_safe_rust_cache_contract():
    text = WORKFLOW.read_text()
    rust_job = text.split("  rust-checks:", 1)[1]

    assert "uses: actions-rust-lang/setup-rust-toolchain@v1" in rust_job
    assert "rust-src-dir: src-tauri" in rust_job
    assert 'cache: "true"' in rust_job
    assert "cache-workspaces: src-tauri" in rust_job
    assert "cache-key: routine-rust-${{ matrix.id }}" in rust_job
    assert 'cache-targets: "true"' in rust_job
    assert "Swatinem/rust-cache" not in text
    assert "actions/cache" not in text


def test_push_rust_ci_provisions_node_before_native_pi_stories():
    rust_job = WORKFLOW.read_text().split("  rust-checks:", 1)[1]
    steps = rust_job.split("    steps:", 1)[1]
    node_setup = '      - uses: actions/setup-node@v6\n        with:\n          node-version: "22"\n'

    assert node_setup in steps, "Rust native Pi stories require their own external Node runtime"
    assert steps.index("actions/checkout@v6") < steps.index(node_setup)
    assert steps.index(node_setup) < steps.index("      - name: Run Rust check")
    assert "cargo test --workspace" in rust_job


def test_nightly_macos_validation_declares_os_scoped_rust_cache_contract():
    text = NIGHTLY_WORKFLOW.read_text()
    macos_job = text.split("  macos-validation:", 1)[1]

    assert text.count("runs-on: macos-15") == 1
    assert "uses: actions-rust-lang/setup-rust-toolchain@v1" in macos_job
    assert "rust-src-dir: src-tauri" in macos_job
    assert 'cache: "true"' in macos_job
    assert "cache-workspaces: src-tauri" in macos_job
    assert "cache-key: nightly-macos-validation" in macos_job
    assert 'cache-targets: "true"' in macos_job
    assert "Swatinem/rust-cache" not in text
    assert "actions/cache" not in text


def test_push_ci_uses_linux_only_non_coverage_guardrails():
    text = WORKFLOW.read_text()

    assert "macos-" not in text
    assert "frontend-coverage-shards" not in text
    assert "frontend-coverage-merge" not in text
    assert "rust-coverage:" not in text
    assert "cargo llvm-cov" not in text
    assert "vitest run --coverage" not in text
    assert "Frontend Tests (Vitest 1/2)" in text
    assert "Frontend Tests (Vitest 2/2)" in text
    assert "npm test -- --shard=1/2" in text
    assert "npm test -- --shard=2/2" in text
    assert "rust-lint-build-test:" not in text
    assert "Rust (Format / Clippy / Build / Test)" not in text
    assert "rust-checks:" in text
    assert "Rust Format / Backend Guardrails" in text
    assert "Rust Clippy" in text
    assert "Rust Build" in text
    assert "Rust Tests" in text
    assert "runs-on: ubuntu-latest" in text
    assert "libwebkit2gtk-4.1-dev" in text
    assert "libasound2-dev" in text
    assert "npm run -s format:rust" in text
    assert "python3 scripts/check-rust-backend-guardrails.py" in text
    assert "cargo clippy --workspace --all-targets" in text
    assert "cargo build" in text
    assert "GH_TOKEN: ${{ github.token }}" in text
    assert "cargo test --workspace --manifest-path src-tauri/Cargo.toml -- --test-threads=1" in text


def test_local_full_ci_profile_matches_routine_push_ci_without_local_coverage():
    package = json.loads((ROOT / "package.json").read_text())
    script = LOCAL_FULL_CI.read_text()
    build_prod = (ROOT / "build-prod.sh").read_text()
    install_prod = (ROOT / "install-prod.sh").read_text()

    assert package["scripts"]["ci:local-fast"] == "bash scripts/local-full-ci.sh --fast"
    assert package["scripts"]["ci:local-full"] == "bash scripts/local-full-ci.sh --final"
    assert package["scripts"]["format:js"] == "prettier --check src/ --log-level warn"
    assert "--cache" not in package["scripts"]["format:js"]

    required_commands = [
        "python3 scripts/local_full_ci_applicability.py --base origin/main --head HEAD --tier \"$TIER\" --json",
        "Fast local CI is iteration feedback only; it is not final pre-PR validation evidence.",
        "npm ci --no-audit --no-fund",
        "npm run -s version:check",
        "npm run -s format:js",
        "npm run -s lint",
        "npm run -s build",
        "run_isolated_pivan_root_tests npm test",
        "npx knip --production",
        "python3 scripts/collect_release_note_fragments.py --check",
        "require_python_module pytest",
        "run_isolated_pivan_root_tests python3 -m pytest tools/pivan-harness/tests -q",
        "/bin/bash --version",
        "xargs -0 /bin/bash -n",
        "python3 tools/pivan-harness/cli.py --version",
        "npm run -s format:rust",
        "python3 scripts/check-rust-backend-guardrails.py",
        "python3 -m unittest scripts.tests.test_rust_backend_guardrails",
        "cargo clippy --workspace --all-targets",
        "cargo build --workspace",
        "run_isolated_pivan_root_tests cargo test --workspace --manifest-path src-tauri/Cargo.toml -- --test-threads=1",
        "run_udeps_toolchain udeps --workspace --manifest-path src-tauri/Cargo.toml --all-targets",
        "./build-prod.sh --bundles app",
    ]
    for command in required_commands:
        assert command in script

    forbidden_local_coverage_commands = [
        "run_isolated_pivan_root_tests npm run -s test:coverage",
        "run_isolated_pivan_root_tests cargo llvm-cov",
        "cargo llvm-cov --manifest-path src-tauri/Cargo.toml",
        "step \"Frontend coverage\"",
        "step \"Rust coverage\"",
    ]
    for command in forbidden_local_coverage_commands:
        assert command not in script

    assert "case \"$profile:$TIER\"" in script
    assert "frontend:final" in script
    assert "rust:final" in script
    assert "harness:final" in script
    assert "full:final" in script
    assert "full:fast" in script
    assert "Missing or unusable Python module: $1" in script
    assert "run_isolated_pivan_root_tests()" in script
    assert "clear_pivan_session_context()" in script
    assert 'for key in "${!PIVAN_SOURCE_@}"' in script
    assert "python3 -m pip install $1" in script
    assert "Tauri app build (no raw DMG)" in script
    assert 'if [ "${#TAURI_BUILD_ARGS[@]}" -gt 0 ]; then' in build_prod
    assert "npx tauri build \"${TAURI_BUILD_ARGS[@]}\"" in build_prod
    assert "PATH=\"$PATH:/Users/eyeone/.cargo/bin\" npx tauri build\n" in build_prod
    assert "--app-bundle-only" in build_prod
    assert "Raw Tauri DMG: skipped" in build_prod
    assert "./build-prod.sh\n" in install_prod
    assert "./build-prod.sh --bundles app" not in install_prod


def test_owned_script_tests_stay_enrolled_in_selected_domains():
    local = LOCAL_FULL_CI.read_text()
    hosted = WORKFLOW.read_text()
    rust_fast = local.split("run_rust_fast_checks() {", 1)[1].split("\n}", 1)[0]
    rust_final_only = local.split("run_rust_final_only_checks() {", 1)[1].split("\n}", 1)[0]
    hosted_rust = hosted.split("  rust-checks:", 1)[1]
    for command in (
        "python3 scripts/check-rust-backend-guardrails.py",
        "python3 -m unittest scripts.tests.test_rust_backend_guardrails",
    ):
        assert command in rust_fast
        assert command in hosted_rust
    assert "run_rust_fast_checks" not in rust_final_only
    dispatch = local.rsplit('case "$profile:$TIER" in', 1)[1]
    for profile in ("rust", "full"):
        final = dispatch.split(f"  {profile}:final)", 1)[1].split("    ;;", 1)[0]
        assert final.count("run_rust_fast_checks") == 1
        assert final.count("run_rust_final_only_checks") == 1
        assert final.index("run_rust_fast_checks") < final.index("run_rust_final_only_checks")

    harness_final = local.split("run_harness_final_checks() {", 1)[1].split("\n}", 1)[0]
    assert "python3 -m pytest tools/pivan-harness/tests -q" in harness_final
    assert "python3 -m pytest tools/pivan-harness/tests -q" in hosted.split("  harness-tooling:", 1)[1].split("  rust-checks:", 1)[0]
    # Prove real pytest discovery includes every portable wrapper safety case.
    collected = subprocess.run(
        [sys.executable, "-m", "pytest", "tools/pivan-harness/tests/test_task_worktree_wrapper.py", "--collect-only", "-q"],
        cwd=ROOT, capture_output=True, text=True,
    )
    assert collected.returncode == 0, collected.stdout + collected.stderr
    for name in (
        "test_dry_run_absolute_spaced_path_and_default_branch_prefix",
        "test_allocation_creates_markers_before_worktree_content",
        "test_explicit_root_overrides_environment", "test_dirty_primary_is_refused_without_allocating",
        "test_list_leftovers_preserves_everything", "test_delete_only_eligible_leftovers",
        "test_ambiguous_child_refuses_all_deletion", "test_wrapper_helper_boundary_and_argument_forwarding",
    ):
        assert name in collected.stdout

    assert 'include: ["src/__tests__/**/*.test.ts", "src/__tests__/**/*.test.tsx"]' in (ROOT / "vitest.config.ts").read_text()
    assert (ROOT / "src/__tests__/coverageScript.test.ts").is_file()
    frontend_final = local.split("run_frontend_final_checks() {", 1)[1].split("\n}", 1)[0]
    assert "run_isolated_pivan_root_tests npm test" in frontend_final
    assert "npm test -- --shard=1/2" in hosted and "npm test -- --shard=2/2" in hosted
    package = json.loads((ROOT / "package.json").read_text())
    assert package["scripts"]["test"] == "vitest run"
    assert "scripts/coverage.sh" not in local and "scripts/coverage.sh" not in hosted


def test_local_full_ci_root_isolation_helper_drops_sentinel_pivan_roots(tmp_path):
    script = LOCAL_FULL_CI.read_text()
    match = re.search(
        r"^run_isolated_pivan_root_tests\(\) \{\n.*?^\}",
        script,
        re.MULTILINE | re.DOTALL,
    )
    assert match, "missing run_isolated_pivan_root_tests function"
    cleanup = re.search(
        r"^clear_pivan_session_context\(\) \{\n.*?^\}", script, re.MULTILINE | re.DOTALL,
    )
    assert cleanup, "missing clear_pivan_session_context function"

    sentinel_workspace = tmp_path / "sentinel-workspace"
    sentinel_repositories = tmp_path / "sentinel-repositories"
    sentinel_worktrees = tmp_path / "sentinel-worktrees"
    for path in (sentinel_workspace, sentinel_repositories, sentinel_worktrees):
        path.mkdir()

    probe = tmp_path / "probe-root-isolation.sh"
    probe.write_text(
        f"""#!/bin/bash
set -e
{cleanup.group(0)}
{match.group(0)}
run_isolated_pivan_root_tests /bin/bash <<'CHILD'
set -e
if [ "${{PIVAN_WORKSPACE_ROOT+x}}" = x ]; then
  echo "PIVAN_WORKSPACE_ROOT leaked into isolated local-full child" >&2
  exit 11
fi
if [ "${{PIVAN_REPOSITORIES_ROOT+x}}" = x ]; then
  echo "PIVAN_REPOSITORIES_ROOT leaked into isolated local-full child" >&2
  exit 12
fi
if [ "${{PIVAN_WORKTREE_ROOT+x}}" = x ]; then
  echo "PIVAN_WORKTREE_ROOT leaked into isolated local-full child" >&2
  exit 13
fi
CHILD
"""
    )

    env = {
        **os.environ,
        "PIVAN_WORKSPACE_ROOT": str(sentinel_workspace),
        "PIVAN_REPOSITORIES_ROOT": str(sentinel_repositories),
        "PIVAN_WORKTREE_ROOT": str(sentinel_worktrees),
    }
    subprocess.run(["/bin/bash", str(probe)], check=True, env=env)


LOCAL_CI_MODULES = (
    "test_local_full_ci_applicability", "test_local_ci_targeted",
    "test_local_ci_toolchain", "test_local_ci_environment", "test_local_ci_focused",
    "test_smoke_task_completion", "test_installer_python", "test_local_ci_scratch",
    "test_local_ci_inputs", "test_local_ci_runtime_inputs", "test_local_ci_stage_evidence",
    "test_local_ci_evidence_entrypoint", "test_ci_path_classifier",
    "test_ci_workflow_trigger", "test_kanban_session_transition",
    "test_smoke_task_evidence", "test_smoke_task_phase_separation",
)


@pytest.mark.parametrize("module", LOCAL_CI_MODULES, ids=LOCAL_CI_MODULES)
def test_local_ci_applicability_regressions(module, pytestconfig, record_property):
    # One subprocess per module preserves unittest isolation and lets pytest's
    # single worker owner schedule the previously opaque aggregate. No child -n.
    result = subprocess.run(
        [sys.executable, "-B", "-m", "scripts.python_unittest_tier",
         "--tier", pytestconfig.getoption("--pivan-python-tier"), "--module", f"scripts.tests.{module}"],
        cwd=ROOT, text=True, capture_output=True,
    )
    for line in result.stdout.splitlines():
        if line.startswith("Python child outcome: "):
            record_property("python_child_summary", line.removeprefix("Python child outcome: "))
    assert result.returncode == 0, result.stdout + result.stderr


def test_local_ci_module_enrollment_is_complete_and_unique():
    expected = {
        "test_local_full_ci_applicability", "test_local_ci_targeted",
        "test_local_ci_toolchain", "test_local_ci_environment", "test_local_ci_focused",
        "test_smoke_task_completion", "test_installer_python", "test_local_ci_scratch",
        "test_local_ci_inputs", "test_local_ci_runtime_inputs", "test_local_ci_stage_evidence",
        "test_local_ci_evidence_entrypoint", "test_ci_path_classifier",
        "test_ci_workflow_trigger", "test_kanban_session_transition",
        "test_smoke_task_evidence", "test_smoke_task_phase_separation",
    }
    assert set(LOCAL_CI_MODULES) == expected
    assert len(LOCAL_CI_MODULES) == len(expected)
    assert all((ROOT / "scripts/tests" / f"{module}.py").is_file() for module in expected)


def test_installer_git_contracts_are_enrolled_without_nested_workers():
    # This pytest module is not found by legacy unittest discovery.
    result = subprocess.run(
        [sys.executable, "-B", "-m", "pytest", "scripts/tests/test_installer_git_tools.py",
         "-q", "-p", "no:cacheprovider"], cwd=ROOT, text=True, capture_output=True,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_local_full_ci_applicability_rule():
    module = load_applicability_module()

    exempt = module.evaluate([
        "docs/agent-task-workflow.md",
        "release-notes/unreleased/T0608-example.md",
        ".github/pr-assets/T0608/smoke.png",
    ])
    assert exempt.required is False
    assert exempt.profile == "exempt"

    frontend = module.evaluate(["src/App.tsx"])
    assert frontend.required is True
    assert frontend.profile == "frontend"
    assert "Frontend tests (uninstrumented)" in frontend.stages_for("final")
    assert "Rust clippy" not in frontend.stages_for("final")
    assert "Frontend coverage" not in frontend.stages_for("final")

    rust = module.evaluate(["src-tauri/src/lib.rs"])
    assert rust.profile == "rust"
    assert "cargo-udeps" in rust.stages_for("final")
    assert "ESLint" not in rust.stages_for("final")
    assert "Rust coverage" not in rust.stages_for("final")

    harness = module.evaluate(["tools/pivan-harness/cli.py"])
    assert harness.profile == "harness"
    assert "Portable harness tests" in harness.stages_for("final")
    assert "TypeScript/Vite build" not in harness.stages_for("final")

    workflow = module.evaluate([".github/workflows/ci.yaml"])
    assert workflow.required is True
    assert workflow.profile == "full"
    assert "Tauri app build (no raw DMG)" in workflow.stages_for("final")
    assert "Frontend coverage" not in workflow.stages_for("final")

    mixed = module.evaluate(["src/App.tsx", "src-tauri/src/lib.rs"])
    assert mixed.required is True
    assert mixed.profile == "full"

    docs_plus_frontend = module.evaluate(["docs/pivan-overview.md", "src/App.tsx"])
    assert docs_plus_frontend.profile == "frontend"


def test_agent_docs_pin_single_publish_handoff_order_and_exception():
    overview = OVERVIEW_DOC.read_text()
    workflow = AGENT_WORKFLOW_DOC.read_text()

    assert "[single-publish handoff](agent-task-workflow.md#single-publish-pr-handoff)" in overview
    for rule in (
        "one complete feature and one complete post-merge `main` CI run",
        "## Single-publish PR handoff",
        "Fetch and merge current `origin/main`.",
        "Run final applicable smoke on synchronized source.",
        "Promote inspected visual assets with `scripts/pr_smoke_assets.sh` before push",
        "confirm none remains uncommitted, push the feature branch once and open/update its task-linked PR",
        "Post-push content changes require another feature CI run",
    ):
        assert rule in workflow


def test_nightly_macos_validation_contract():
    text = NIGHTLY_WORKFLOW.read_text()

    assert 'cron: "0 2 * * *"' in text
    assert "workflow_dispatch:" in text
    assert "change-gate:" in text
    assert "name: Linux change gate" in text
    assert "runs-on: ubuntu-latest" in text
    assert "should_run: ${{ steps.gate.outputs.should_run }}" in text
    assert "reason: ${{ steps.gate.outputs.reason }}" in text
    assert "GITHUB_REPOSITORY: ${{ github.repository }}" in text
    assert 'gh run list --repo "$GITHUB_REPOSITORY" --workflow "$WORKFLOW_FILE"' in text
    assert "--event schedule --status success --branch main" in text
    assert text.count("runs-on: macos-15") == 1
    assert "needs: change-gate" in text
    assert "if: ${{ needs.change-gate.outputs.should_run == 'true' }}" in text
    assert "manual dispatch always runs the full validation profile" in text
    assert "fail open to validation" in text
    assert "matches the latest successful scheduled validation" in text
    assert "./build-prod.sh" in text
    assert "npm run -s test:coverage" in text
    assert "cargo llvm-cov" in text
    assert "actions/upload-artifact" not in text

    macos_job = text.split("  macos-validation:", 1)[1]
    assert "steps.gate.outputs.should_run" not in macos_job
    assert "id: gate" not in macos_job
    assert "gh run list" not in macos_job


def test_python_qualification_is_independent_complete_and_six_worker():
    text = PYTHON_NIGHTLY.read_text()
    assert 'cron: "30 2 * * *"' in text and 'workflow_dispatch:' in text
    assert 'os: [ubuntu-latest, macos-15]' in text
    assert 'needs:' not in text and 'continue-on-error' not in text
    assert 'fail-fast: false' in text
    assert '--pivan-python-tier=exhaustive -n 6 --dist=load --max-worker-restart=0' in text
    assert 'PIVAN_INSTALLER_SMOKE_PYTHON: ${{ steps.python.outputs.python-path }}' in text
    for prerequisite in ('actions/setup-python@v6', 'actions/setup-node@v6',
                         'actions-rust-lang/setup-rust-toolchain@v1', 'prepare-ci-git.sh',
                         'pivan-python-requirements.txt'):
        assert prerequisite in text
    assert 'GITHUB_SHA' in text and 'os.cpu_count()' in text and 'hw.memsize' in text
    assert 'python-results.xml' in text and 'python-qualification.log' in text
    assert 'actions/upload-artifact@v7' in text and 'always()' in text
    for owner in ('test_web_inspector_cli', 'test_rust_backend_guardrails', 'test_dev_smoke_launch'):
        assert text.count(f'python3 -m unittest -v scripts.tests.{owner}') == 1
    assert 'python3 -m pytest tools/pivan-harness/tests' not in NIGHTLY_WORKFLOW.read_text()
    hosted = WORKFLOW.read_text().split('  harness-tooling:', 1)[1].split('  rust-checks:', 1)[0]
    assert '--pivan-python-tier=routine -n 6 --dist=load --max-worker-restart=0' in hosted


def test_open_kanban_scan_script_declares_manual_operational_role():
    text = SCAN_SCRIPT.read_text()

    assert "Manual/report operational-health scanner" in text
    assert "Required Harness Guardrails intentionally does not invoke this helper" in text
    assert "rh-kanban-terminal-state.py" in text
    assert "--scan-open" in text
