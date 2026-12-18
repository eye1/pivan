import importlib
import importlib.util
import json
import os
import re
import subprocess
import sys
import textwrap
import unittest
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
WORKFLOW = ROOT / ".github" / "workflows" / "ci.yaml"
NIGHTLY_WORKFLOW = ROOT / ".github" / "workflows" / "nightly-macos-validation.yaml"
LOCAL_FULL_CI = ROOT / "scripts" / "local-full-ci.sh"
LOCAL_APPLICABILITY = ROOT / "scripts" / "local_full_ci_applicability.py"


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


def test_scaffold_integrity_enrollment_is_independent_of_heavyweight_domains():
    text = WORKFLOW.read_text()
    classification = text.split("  classify-changes:", 1)[1].split("  node-checks:", 1)[0]
    for step, flag, command in (
        ("Validate embedded scaffold enrollment", "scaffold_changed", "python3 scripts/check_workspace_scaffold_drift.py --check-manifest"),
        ("Validate release-note fragments", "release_notes_changed", "python3 scripts/collect_release_note_fragments.py --check"),
    ):
        block = classification.split(f"      - name: {step}", 1)[1].split("      - ", 1)[0]
        assert f"steps.classify.outputs.{flag} == 'true'" in block
        assert command in block
        assert "continue-on-error" not in block
        assert classification.index("id: classify") < classification.index(step)
    for module in ("test_ci_path_classifier", "test_scaffold_ownership"):
        assert f"scripts.tests.{module}" in classification
    script = LOCAL_FULL_CI.read_text()
    integrity = script.index('step "Scaffold ownership"')
    assert integrity < script.index('if [ "$applicable" != "true" ]')


def test_python_analysis_gates_enroll_once_at_authoritative_failure_boundary():
    text = WORKFLOW.read_text()
    classify = text.split("  classify-changes:", 1)[1].split("  node-checks:", 1)[0]
    install_step = "Install pinned Python analysis tools"
    for step in (install_step, "Python production dead code", "Python correctness lint"):
        block = classify.split(f"      - name: {step}\n", 1)[1].split("      - ", 1)[0]
        assert "steps.classify.outputs.full_ci == 'true'" in block
        assert "continue-on-error" not in block
    install = classify.split(f"      - name: {install_step}\n", 1)[1].split("      - ", 1)[0]
    assert "run: |\n          python3 -m pip " in install
    assert "--only-binary=:all: --no-deps" in install
    for pin in ("python-dead-code-requirements.txt", "python-lint-requirements.txt"):
        assert f"-r scripts/{pin}" in install
    assert classify.index("id: classify") < classify.index("actions/setup-python@") < classify.index(install_step)
    assert "python-version: \"3.12\"" in classify
    local = LOCAL_FULL_CI.read_text()
    section = local.split('if [ "$TIER" = "final" ]; then', 1)[1].split("fi", 1)[0]
    for step, script in (("Python production dead code", "check_python_dead_code.py"),
                         ("Python correctness lint", "check_python_lint.py")):
        command = f"python3 scripts/{script}"
        block = classify.split(f"      - name: {step}\n", 1)[1].split("      - ", 1)[0]
        assert f"run: {command}" in block
        assert text.count(f"run: {command}") == 1
        assert classify.index(install_step) < classify.index(step)
        assert local.count(command) == 1
        assert command in section
    required = (ROOT / "scripts/required_ci.py").read_text()
    assert '"classify-changes"' in required
    from scripts.ci_path_classifier import classify_paths
    for path in ("scripts/check-rust-backend-guardrails.py", "src-tauri/new.py",
                 "tools/pivan-harness/cli.py", "scripts/python-dead-code.json",
                 "scripts/python-dead-code-requirements.txt", "ruff.toml", "unknown/new.py"):
        assert classify_paths([path]).full_ci
    assert not classify_paths(["docs/guide.md"]).full_ci
    assert not classify_paths(["release-notes/unreleased/example.md"]).full_ci
    for batch in (1, 2):
        job = text.split(f"  harness-batch-{batch}:", 1)[1].split("\n  harness-", 1)[0]
        assert "-r scripts/python-dead-code-requirements.txt" in job
    assert "-r scripts/python-dead-code-requirements.txt" in NIGHTLY_WORKFLOW.read_text()


def test_pivan_ci_owns_portable_harness_tests():
    text = WORKFLOW.read_text()

    assert "harness-tooling:" in text
    assert "Harness tooling (Linux)" in text
    for batch in (1, 2):
        job = text.split(f"  harness-batch-{batch}:", 1)[1].split("\n  #", 1)[0].split("\n  harness-", 1)[0]
        assert f"name: Harness tests (Linux {batch}/2)" in job
        assert "runs-on: ubuntu-latest" in job
        assert "needs: classify-changes" in job
        assert "needs.classify-changes.outputs.harness_ci == 'true'" in job
        assert "installer/pivan-python-requirements.txt" in job
        assert "scripts/prepare-ci-git.sh" in job
        assert "run: nproc" in job
        assert ("python3 -m pytest -p scripts.harness_test_batches tools/pivan-harness/tests "
                f"-q -n 4 --dist=worksteal --harness-batch={batch}") in job
        assert "continue-on-error" not in job
    assert text.count("run: python3 -m pytest ") == 2
    gate = text.split("  harness-tooling:", 1)[1].split("  rust-checks:", 1)[0]
    assert "needs: [classify-changes, harness-batch-1, harness-batch-2]" in gate
    assert "always() && needs.classify-changes.outputs.harness_ci == 'true'" in gate
    assert "python3" not in gate
    assert "find tools/pivan-harness/runtime" in text
    assert "scripts/ci/run-script-tests.sh" not in text


@pytest.mark.parametrize("batch1,batch2", [
    ("success", "success"),
    *[(bad, "success") for bad in ("failure", "cancelled", "skipped", "")],
    *[("success", bad) for bad in ("failure", "cancelled", "skipped", "")],
])
def test_harness_logical_gate_requires_both_actual_successes(batch1, batch2):
    gate = WORKFLOW.read_text().split("  harness-tooling:", 1)[1].split("  rust-checks:", 1)[0]
    script = textwrap.dedent(gate.split("        run: |\n", 1)[1])
    result = subprocess.run(["/bin/bash", "-e", "-c", script], capture_output=True, text=True,
                            env={**os.environ, "BATCH_1": batch1, "BATCH_2": batch2})
    assert (result.returncode == 0) == (batch1 == batch2 == "success"), result.stdout + result.stderr


def branch_push_patterns():
    text = WORKFLOW.read_text()
    events = re.search(r"^on:\n((?:[ \t].*\n|\n)*)", text, re.MULTILINE)
    assert events, "missing workflow events"
    assert re.fullmatch(r'  push:\n    branches:\n      - "\*\*"\n\n*', events.group(1))
    return ["**"]


def test_push_ci_keeps_branch_only_trigger_and_safe_concurrency():
    text = WORKFLOW.read_text()

    assert branch_push_patterns() == ["**"]
    assert "pull_request:" not in text
    concurrency = re.search(r"^concurrency:\n((?:  .*\n)+)", text, re.MULTILINE)
    assert concurrency, "missing workflow concurrency"
    assert concurrency.group(1) == (
        "  group: ${{ github.workflow }}-${{ github.ref }}\n"
        "  cancel-in-progress: true\n"
    )
    assert text.count("concurrency:") == 1


def test_main_classification_reads_last_green_runs_with_read_only_token():
    text = WORKFLOW.read_text()
    classify = text.split("  classify-changes:", 1)[1].split("  node-checks:", 1)[0]
    permissions = classify.split("    permissions:\n", 1)[1].split("    outputs:", 1)[0]
    assert permissions == "      contents: read\n      actions: read\n      checks: read\n      pull-requests: read\n"
    step = classify.split("      - id: classify\n", 1)[1].split("      - name:", 1)[0]
    assert "GH_TOKEN: ${{ github.token }}" in step
    assert "AFTER: ${{ github.sha }}" in step
    assert "REF: ${{ github.ref }}" in step
    assert "github.event.before" not in text
    assert "continue-on-error" not in step


def test_push_ci_records_feature_proof_without_replacing_feature_jobs():
    from scripts.ci_feature_reuse import RECEIPT_PREFIX

    text = WORKFLOW.read_text()
    classify = text.split("  classify-changes:\n", 1)[1].split("  node-checks:\n", 1)[0]
    assert "scripts.tests.test_ci_feature_reuse" in classify
    assert "      feature_reuse: ${{ steps.classify.outputs.feature_reuse }}\n" in classify
    feature_proof = classify.split(f"      - name: {RECEIPT_PREFIX}", 1)[1]
    assert feature_proof.rstrip().splitlines() == [
        "${{ steps.classify.outputs.branch_merge_base }} ${{ steps.classify.outputs.checkout_tree }}",
        "        if: ${{ github.ref != 'refs/heads/main' && steps.classify.outputs.checkout_tree != '' }}",
        "        run: ':'",
    ]
    for job, domain in (("node-checks", "node"), ("rust-checks", "rust"),
                        ("harness-batch-1", "harness"), ("harness-batch-2", "harness")):
        body = text.split(f"  {job}:\n", 1)[1].split("    steps:\n", 1)[0]
        assert f"    if: ${{{{ needs.classify-changes.outputs.{domain}_ci == 'true' }}}}" in body
    assert "BRANCH_MERGE_BASE: ${{ needs.classify-changes.outputs.branch_merge_base }}" in text


@pytest.mark.parametrize("ref,expected", [
    ("refs/heads/main", True),
    ("refs/heads/t1146-skip-redundant-release-tag-ci", True),
    ("refs/heads/feature/nested/ci", True),
    ("refs/tags/v0.1.52", False),
    ("refs/tags/arbitrary-tag", False),
])
def test_push_ci_branch_and_tag_examples(ref, expected):
    patterns = branch_push_patterns()
    eligible = patterns == ["**"] and ref.startswith("refs/heads/")
    assert eligible is expected


def test_workflows_preserve_npm_dependency_cache_contract():
    ci_text = WORKFLOW.read_text()
    nightly_text = NIGHTLY_WORKFLOW.read_text()

    for text in (ci_text, nightly_text):
        assert "uses: actions/setup-node@v6" in text
        assert 'node-version: "22"' in text
        assert 'cache: "npm"' in text
        assert "cache-dependency-path: package-lock.json" in text
        assert "node_modules" not in text


def test_consolidated_node_member_retains_all_checks_before_build():
    node = WORKFLOW.read_text().split("  node-checks:", 1)[1].split("  harness-batch-1:", 1)[0]
    checks = node.split("          - id: lint-format-ts\n", 1)[1].split("          - id: frontend-tests-1\n", 1)[0]
    commands = ("npm run -s version:check", "npm run -s format:js", "npm run -s lint",
                "npx knip --production", "npm run -s build")
    assert all(command in checks for command in commands)
    assert [checks.index(command) for command in commands] == sorted(checks.index(command) for command in commands)
    assert node.count("npx knip --production") == 1
    assert '"build": "tsc && vite build"' in (ROOT / "package.json").read_text()


def rust_matrix_entries(rust_job):
    matrix = rust_job.split("        include:\n", 1)[1].split("    steps:", 1)[0]
    return dict(block.split("\n", 1) for block in matrix.split("          - id: ")[1:])


def test_push_rust_ci_declares_matrix_safe_rust_cache_contract():
    text = WORKFLOW.read_text()
    rust_job = text.split("  rust-checks:", 1)[1]

    entries = rust_matrix_entries(rust_job)
    assert "rustflags: -D warnings\n" in entries["rust-checks"]
    for member in ("rust-tests-git-ops", "rust-tests"):
        assert "rustflags: -D warnings -W unreachable-pub\n" in entries[member]
    assert "RUSTFLAGS" not in rust_job
    assert "uses: actions-rust-lang/setup-rust-toolchain@v2" in rust_job
    assert 'build-warnings: ""' in rust_job
    assert "rustflags: ${{ matrix.rustflags }}" in rust_job
    assert rust_job.index("rustflags: ${{ matrix.rustflags }}") < rust_job.index("      - name: Run Rust check")
    assert 'cache: "true"' in rust_job
    assert "cache-workspaces: src-tauri" in rust_job
    assert "cache-key: routine-rust-cargo-v2-${{ matrix.id }}\n" in rust_job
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
    assert "uses: actions-rust-lang/setup-rust-toolchain@v2" in macos_job
    assert "rustflags: -D warnings\n" in macos_job
    assert 'build-warnings: ""' in macos_job
    assert 'cache: "true"' in macos_job
    assert "cache-workspaces: src-tauri" in macos_job
    assert "cache-key: nightly-macos-validation-cargo-v2\n" in macos_job
    assert 'cache-targets: "true"' in macos_job
    assert "Swatinem/rust-cache" not in text
    assert "actions/cache" not in text


def test_rust_workflows_install_the_repository_toolchain():
    for workflow in (WORKFLOW, NIGHTLY_WORKFLOW):
        step = workflow.read_text().split("uses: actions-rust-lang/setup-rust-toolchain@v2\n", 1)[1]
        step = step.split("\n      - ", 1)[0]
        assert not re.search(r"^\s+(toolchain|components|rust-src-dir):", step, re.M)
        assert "cache-workspaces: src-tauri" in step
    assert (ROOT / "rust-toolchain.toml").is_file()


def test_push_ci_uses_linux_only_non_coverage_guardrails():
    text = WORKFLOW.read_text()

    assert "macos-" not in text
    assert "frontend-coverage-shards" not in text
    assert "frontend-coverage-merge" not in text
    assert "rust-coverage:" not in text
    assert "cargo llvm-cov" not in text
    assert "vitest run --coverage" not in text
    for index in (1, 2):
        assert text.count(f"name: Frontend Tests (Vitest {index}/2)") == 1
        assert text.count(f"command: npm test -- --shard={index}/2") == 1
    assert text.count("command: npm test -- --shard=") == 2
    for index in (1, 2, 3):
        assert f"Frontend Tests (Vitest {index}/3)" not in text
    assert "rust-lint-build-test:" not in text
    assert "Rust (Format / Clippy / Build / Test)" not in text
    assert "rust-checks:" in text
    assert "name: Rust checks" in text
    assert "name: Rust Tests\n" not in text
    assert text.count("name: Rust Tests (1/2)\n") == 1
    assert text.count("name: Rust Tests (2/2)\n") == 1
    assert "name: Rust Build" not in text
    assert "runs-on: ubuntu-latest" in text
    helper = (ROOT / "scripts/prepare_ci_linux_deps.py").read_text()
    provisioner = (ROOT / "scripts/prepare-ci-linux-deps.sh").read_text()
    assert "--preserve-env=CI,GITHUB_ACTIONS,RUNNER_TRACKING_ID" in provisioner
    assert "python3 scripts/rust_ci_setup.py start" in text
    assert "bash scripts/prepare-ci-linux-deps.sh" not in text
    assert "libwebkit2gtk-4.1-dev" in helper
    assert "libasound2-dev" in helper
    assert "npm run -s format:rust" in text
    assert "python3 scripts/check-rust-backend-guardrails.py" in text
    assert "scripts.tests.test_check_rust_lint" in text
    assert "cargo build" in text


def test_each_rust_test_member_builds_and_times_its_serial_partition():
    rust = WORKFLOW.read_text().split('  rust-checks:', 1)[1].split('  required-ci:', 1)[0]
    members = rust_matrix_entries(rust)
    manifest = '--manifest-path src-tauri/Cargo.toml'
    timing = 'python3 scripts/rust_test_timing.py'
    build = f'cargo build -p pivan --bin Pivan {manifest}'
    positive = f'{timing} -- cargo test -p pivan --lib {manifest} git_ops:: -- --test-threads=1'
    complement = (f'{timing} --filtered-only-in pivan_lib -- cargo test --workspace '
                  f'{manifest} -- --test-threads=1 --skip git_ops::')
    for member, command in (('rust-tests-git-ops', positive), ('rust-tests', complement)):
        script = members[member].split('            command: |\n', 1)[1]
        assert textwrap.dedent(script).splitlines() == [build, command]
    assert rust.count(timing) == 2
    git_setup = rust.split('      - name: Compatible Git for isolated fixtures\n', 1)[1].split('      - name:', 1)[0]
    assert "if: ${{ matrix.id == 'rust-tests-git-ops' || matrix.id == 'rust-tests' }}" in git_setup
    assert 'bash scripts/prepare-ci-git.sh "$RUNNER_TEMP/pivan-test-git" "$GITHUB_PATH"' in git_setup
    assert 'GH_TOKEN: ${{ github.token }}\n        run: ${{ matrix.command }}' in rust


def test_push_ci_bounds_every_job_and_preserves_rust_setup():
    text = WORKFLOW.read_text()
    jobs = re.split(r"^  ([\w-]+):\n", text.split("jobs:\n", 1)[1], flags=re.M)
    expected = {"classify-changes": 5, "node-checks": 20,
                "harness-batch-1": 20, "harness-batch-2": 20,
                "harness-tooling": 5, "rust-checks": "${{ matrix.timeout }}", "required-ci": 5}
    actual = {}
    for name, body in zip(jobs[1::2], jobs[2::2]):
        matches = re.findall(r"^    timeout-minutes: (.+)$", body, re.M)
        assert len(matches) == 1, name
        actual[name] = matches[0]
    assert actual == {key: str(value) for key, value in expected.items()}
    rust = text.split("  rust-checks:", 1)[1]
    entries = rust_matrix_entries(rust)
    assert set(entries) == {"rust-checks", "rust-tests-git-ops", "rust-tests"}
    for entry in entries.values():
        assert "            timeout: 30\n" in entry
        assert "            native-deps: true\n" in entry
    launch = rust.split("      - name: Start Linux Rust/Tauri system dependency setup\n", 1)[1].split("      - uses:", 1)[0]
    assert "if: ${{ matrix.native-deps }}" in launch
    assert "timeout-minutes: 1" in launch
    assert "run: python3 scripts/rust_ci_setup.py start" in launch
    join = rust.split("      - name: Join Linux Rust/Tauri system dependency setup\n", 1)[1].split("      - name:", 1)[0]
    assert "if: ${{ success() && matrix.native-deps }}" in join
    assert "timeout-minutes: 7" in join
    assert "run: python3 scripts/rust_ci_setup.py join" in join
    settle = rust.split("      - name: Settle Linux Rust/Tauri system dependency setup\n", 1)[1].split("      - name:", 1)[0]
    assert "if: ${{ always() && matrix.native-deps }}" in settle
    assert "timeout-minutes: 1" in settle
    assert "run: python3 scripts/rust_ci_setup.py settle" in settle
    assert rust.index("run: python3 scripts/rust_ci_setup.py start") < rust.index("actions-rust-lang/setup-rust-toolchain@v2")
    assert rust.index("actions-rust-lang/setup-rust-toolchain@v2") < rust.index("run: python3 scripts/rust_ci_setup.py join")
    assert rust.index("Rust format and backend guardrails") < rust.index("run: python3 scripts/rust_ci_setup.py join")
    assert rust.index("run: python3 scripts/rust_ci_setup.py join") < rust.index("      - name: Run Rust check")
    assert entries["rust-checks"].split("command:", 1)[1].strip() == "python3 scripts/check_rust_lint.py"
    assert "cargo clippy" not in rust
    assert "uses: actions-rust-lang/setup-rust-toolchain@v2\n        timeout-minutes: 5\n" in rust
    assert "sudo apt-get" not in text
    assert "continue-on-error" not in text
    assert text.count("-n 4 --dist=worksteal --harness-batch=") == 2
    assert "python3 -m unittest scripts.tests.test_prepare_ci_linux_deps" not in text
    enrollment = ROOT / "tools/pivan-harness/tests/ci/test_ci_linux_dependencies.py"
    assert "from scripts.tests.test_prepare_ci_linux_deps import DependencySetupTests, SourceCopyTests" in enrollment.read_text()


def test_dependency_helper_paths_remain_conservatively_classified():
    from scripts.ci_path_classifier import classify_paths
    module = load_applicability_module()
    for path in ("scripts/prepare-ci-linux-deps.sh", "scripts/prepare_ci_linux_deps.py",
                 "scripts/rust_ci_setup.py", "scripts/tests/test_rust_ci_setup.py",
                 "scripts/tests/test_prepare_ci_linux_deps.py"):
        hosted = classify_paths([path])
        assert hosted.node_ci and hosted.rust_ci and hosted.harness_ci
        assert module.evaluate([path]).profile == "full"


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
        "require_pytest_xdist",
        "run_isolated_pivan_root_tests python3 -m pytest tools/pivan-harness/tests -q -n 8 --dist=worksteal",
        "/bin/bash --version",
        "xargs -0 /bin/bash -n",
        "python3 tools/pivan-harness/cli.py --version",
        "npm run -s format:rust",
        "python3 scripts/check-rust-backend-guardrails.py",
        "python3 -m unittest scripts.tests.test_rust_backend_guardrails",
        "python3 scripts/check_rust_lint.py",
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
        "python3 -m unittest scripts.tests.test_rust_layers",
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
    assert "python3 -m pytest tools/pivan-harness/tests -q -n 8 --dist=worksteal" in harness_final
    assert hosted.count("-p scripts.harness_test_batches tools/pivan-harness/tests -q -n 4 --dist=worksteal --harness-batch=") == 2
    nightly = (ROOT / ".github/workflows/nightly-macos-validation.yaml").read_text()
    assert "python3 -m pytest tools/pivan-harness/tests" not in nightly
    assert "scripts/nightly_macos_selection.py python" in nightly
    collected = subprocess.run(
        [sys.executable, "-m", "pytest", "tools/pivan-harness/tests/test_task_worktree_wrapper.py", "--collect-only", "-q"],
        cwd=ROOT, capture_output=True, text=True,
    )
    assert collected.returncode == 0, collected.stdout + collected.stderr
    for name in (
        "test_dry_run_absolute_spaced_path_and_default_branch_prefix",
        "test_allocation_writes_no_spotlight_marker",
        "test_explicit_root_overrides_environment",
        "test_unrelated_untracked_primary_is_preserved_and_not_inherited",
        "test_tracked_primary_is_refused_without_allocating",
        "test_list_leftovers_preserves_everything", "test_delete_leftovers_option_is_removed",
    ):
        assert name in collected.stdout

    assert 'include: ["src/__tests__/**/*.test.ts", "src/__tests__/**/*.test.tsx"]' in (ROOT / "vitest.config.ts").read_text()
    frontend_final = local.split("run_frontend_final_checks() {", 1)[1].split("\n}", 1)[0]
    assert "run_isolated_pivan_root_tests npm test" in frontend_final
    for index in (1, 2):
        assert f"npm test -- --shard={index}/2" in hosted
    package = json.loads((ROOT / "package.json").read_text())
    assert package["scripts"]["test"] == "vitest run"
    assert package["scripts"]["test:coverage"] == "vitest run --coverage"
    assert "npm run test:coverage" not in local and "npm run test:coverage" not in hosted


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
    "scripts.tests.test_local_full_ci_applicability",
    "scripts.tests.test_local_ci_toolchain",
    "scripts.tests.test_local_ci_environment",
    "scripts.tests.test_local_ci_focused",
    "scripts.tests.test_installer_python",
    "scripts.tests.test_local_ci_scratch",
    "scripts.tests.test_ci_path_classifier",
    "scripts.tests.test_release_metadata",
    "scripts.tests.test_rust_test_timing",
)
LOCAL_CI_ENROLLMENT = "tools/pivan-harness/tests/ci/test_local_ci_regressions.py"


def test_push_routing_runs_only_fast_local_ci_applicability_cases():
    step = WORKFLOW.read_text().split("      - name: Lightweight routing and ownership contracts\n", 1)[1]
    command = step.splitlines()[0].removeprefix("        run: ")
    module = "scripts.tests.test_local_full_ci_applicability"
    assert [target for target in command.split() if target.startswith(module)] == [
        f"{module}.TestLocalFullCiApplicability",
    ]
    assert command.split().count("scripts.tests.test_check_python_lint") == 1


def test_production_file_size_guard_and_fixtures_run_in_repository_checks():
    classify = WORKFLOW.read_text().split("  classify-changes:", 1)[1].split("      - id: classify", 1)[0]
    routing = classify.split("      - name: Lightweight routing and ownership contracts\n", 1)[1].splitlines()[0]
    assert "scripts.tests.test_check_production_file_sizes" in routing.split()
    assert "      - name: Production file sizes\n        run: python3 scripts/check_production_file_sizes.py\n" in classify

    local = (ROOT / "scripts/local-full-ci.sh").read_text()
    repository_checks = local.split('if [ "$profile" != "none" ]; then\n', 1)[1].split("\nfi", 1)[0]
    assert "  python3 scripts/check_production_file_sizes.py\n" in repository_checks
    assert "  python3 -m unittest scripts.tests.test_check_production_file_sizes" in repository_checks.splitlines()


def test_local_ci_enrollment_matches_every_standalone_unittest_case():
    def cases(suite):
        for test in suite:
            if isinstance(test, unittest.TestSuite):
                yield from cases(test)
            else:
                yield test

    expected = [
        LOCAL_CI_ENROLLMENT + "::" + test.id().removeprefix(module + ".").replace(".", "::")
        for module in LOCAL_CI_MODULES
        for test in cases(unittest.defaultTestLoader.loadTestsFromModule(importlib.import_module(module)))
    ]
    assert expected, "standalone local-CI suite unexpectedly empty"
    collected = subprocess.run(
        [sys.executable, "-B", "-m", "pytest", LOCAL_CI_ENROLLMENT,
         "--collect-only", "-q", "-p", "no:cacheprovider"],
        cwd=ROOT, text=True, capture_output=True,
    )
    assert collected.returncode == 0, collected.stdout + collected.stderr
    actual = [line for line in collected.stdout.splitlines() if line.startswith(LOCAL_CI_ENROLLMENT + "::")]
    assert sorted(actual) == sorted(expected), collected.stdout + collected.stderr


@pytest.mark.parametrize("failing", [False, True])
def test_imported_unittest_cases_preserve_subtest_failure_and_cleanup(tmp_path, failing):
    owner = tmp_path / "probe_owner.py"
    owner.write_text(
        "import pathlib, tempfile, unittest\n"
        f"ROOT = pathlib.Path({str(tmp_path)!r})\n"
        "class LocalCiProbe(unittest.TestCase):\n"
        "    def setUp(self):\n"
        "        self.temporary = tempfile.TemporaryDirectory(dir=ROOT, prefix='case-')\n"
        "        self.addCleanup(self.temporary.cleanup)\n"
        "        self.root = pathlib.Path(self.temporary.name)\n"
        "        self.assertEqual(list(self.root.iterdir()), [])\n"
        "        with (ROOT / 'events').open('a') as log:\n"
        "            log.write(self.root.name + '\\n')\n"
        "        (self.root / 'mutable').touch()\n"
        "    def test_first(self):\n"
        "        for value in (0, 1):\n"
        "            with self.subTest(value=value):\n"
        f"                self.assertFalse({failing!r} and value == 1, 'intentional subtest failure')\n"
        "    def test_second(self):\n"
        "        self.assertTrue((self.root / 'mutable').exists())\n"
    )
    (tmp_path / "test_enrollment.py").write_text("from probe_owner import LocalCiProbe as TestLocalCiProbe\n")
    result = subprocess.run(
        [sys.executable, "-B", "-m", "pytest", str(tmp_path / "test_enrollment.py"),
         "-q", "--tb=short", "-p", "no:cacheprovider"],
        cwd=ROOT, text=True, capture_output=True,
    )
    assert result.returncode == (1 if failing else 0), result.stdout + result.stderr
    if failing:
        assert "intentional subtest failure" in result.stdout + result.stderr
    roots = (tmp_path / "events").read_text().splitlines()
    assert len(roots) == len(set(roots)) == 2
    assert not list(tmp_path.glob("case-*")), "unittest addCleanup must run even after subtest failure"


def test_local_full_ci_applicability_rule():
    module = load_applicability_module()

    exempt = module.evaluate([
        "docs/development-testing.md",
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
    assert "run: python3 scripts/nightly_macos_gate.py" in text
    assert "fetch-depth: 0" in text
    assert text.count("runs-on: macos-15") == 1
    assert "needs: change-gate" in text
    assert "if: ${{ needs.change-gate.outputs.should_run == 'true' }}" in text
    assert "run: ./build-prod.sh --bundles app\n" in text
    assert "run: ./build-prod.sh\n" not in text
    assert text.count("Unsigned production app assembly (no raw DMG)") == 2
    assert "name: macOS Tauri / Native evidence" in text
    assert "scripts/nightly_macos_selection.py rust" in text
    assert "Full unsigned Tauri build" not in text
    assert "package-release-dmg.sh" not in text
    for forbidden in ("coverage", "llvm-cov", "llvm-tools", "pytest tools/pivan-harness/tests", "cargo test --workspace"):
        assert forbidden not in text.lower().replace("coverage summary", ""), forbidden
    assert "actions/upload-artifact" not in text

    macos_job = text.split("  macos-validation:", 1)[1]
    assert "steps.gate.outputs.should_run" not in macos_job
    assert "id: gate" not in macos_job
    assert "gh run list" not in macos_job
