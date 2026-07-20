import importlib.util
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
WORKFLOW = ROOT / ".github" / "workflows" / "ci.yaml"
NIGHTLY_WORKFLOW = ROOT / ".github" / "workflows" / "nightly-macos-validation.yaml"
LOCAL_FULL_CI = ROOT / "scripts" / "local-full-ci.sh"
LOCAL_APPLICABILITY = ROOT / "scripts" / "local_full_ci_applicability.py"
SCAN_SCRIPT = HARNESS_ROOT / "runtime" / "ci" / "scan-open-kanban.sh"


def load_applicability_module():
    spec = importlib.util.spec_from_file_location("local_full_ci_applicability", LOCAL_APPLICABILITY)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def test_pivan_ci_owns_portable_harness_tests():
    text = WORKFLOW.read_text()

    assert "harness-tooling:" in text
    assert "Harness tooling (Linux)" in text
    assert "python3 -m pytest tools/pivan-harness/tests" in text
    assert "find tools/pivan-harness/runtime" in text
    assert "scripts/ci/run-script-tests.sh" not in text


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
    assert "cargo clippy --all-targets" in text
    assert "cargo build" in text
    assert "GH_TOKEN: ${{ github.token }}" in text
    assert "cargo test --manifest-path src-tauri/Cargo.toml -- --test-threads=1" in text


def test_local_full_ci_profile_contains_required_moved_checks():
    package = (ROOT / "package.json").read_text()
    script = LOCAL_FULL_CI.read_text()
    build_prod = (ROOT / "build-prod.sh").read_text()
    install_prod = (ROOT / "install-prod.sh").read_text()

    assert '"ci:local-full": "bash scripts/local-full-ci.sh"' in package
    assert "/bin/bash --version" in script
    assert "xargs -0 /bin/bash -n" in script
    assert "cargo clippy --all-targets" in script
    assert "cargo build" in script
    assert "cargo test --manifest-path src-tauri/Cargo.toml -- --test-threads=1" in script
    assert "cargo +\"$UDEPS_TOOLCHAIN\" udeps" in script
    assert "npm run -s test:coverage" in script
    assert "cargo llvm-cov" in script
    assert "./build-prod.sh --bundles app" in script
    assert "Tauri app build (no raw DMG)" in script
    assert 'if [ "${#TAURI_BUILD_ARGS[@]}" -gt 0 ]; then' in build_prod
    assert "npx tauri build \"${TAURI_BUILD_ARGS[@]}\"" in build_prod
    assert "PATH=\"$PATH:/Users/eyeone/.cargo/bin\" npx tauri build\n" in build_prod
    assert "--app-bundle-only" in build_prod
    assert "Raw Tauri DMG: skipped" in build_prod
    assert "./build-prod.sh\n" in install_prod
    assert "./build-prod.sh --bundles app" not in install_prod


def test_local_full_ci_applicability_rule():
    module = load_applicability_module()

    exempt = module.evaluate([
        "docs/agent-task-workflow.md",
        "release-notes/unreleased/T608-example.md",
        ".github/pr-assets/T608/smoke.png",
    ])
    assert exempt.required is False

    source = module.evaluate(["src/App.tsx"])
    assert source.required is True

    workflow = module.evaluate([".github/workflows/ci.yaml"])
    assert workflow.required is True

    mixed = module.evaluate(["docs/pivan-overview.md", "package.json"])
    assert mixed.required is True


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


def test_open_kanban_scan_script_declares_manual_operational_role():
    text = SCAN_SCRIPT.read_text()

    assert "Manual/report operational-health scanner" in text
    assert "Required Harness Guardrails intentionally does not invoke this helper" in text
    assert "rh-kanban-terminal-state.py" in text
    assert "--scan-open" in text
