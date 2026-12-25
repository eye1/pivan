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
RUST_TOOLCHAIN_ACTION = "actions-rust-lang/setup-rust-toolchain@"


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


def push_jobs():
    parts = re.split(r"^  ([\w-]+):\n", WORKFLOW.read_text().split("jobs:\n", 1)[1], flags=re.M)
    return dict(zip(parts[1::2], parts[2::2]))


def test_scaffold_integrity_enrollment_is_independent_of_heavyweight_domains():
    jobs = push_jobs()
    scoped_checks = jobs["scoped-repository-checks"]
    for step, flag, command in (
        ("Validate embedded scaffold enrollment", "scaffold_changed", "python3 scripts/check_workspace_scaffold_drift.py --check-manifest"),
        ("Validate release-note fragments", "release_notes_changed", "python3 scripts/collect_release_note_fragments.py --check"),
    ):
        block = scoped_checks.split(f"      - name: {step}", 1)[1].split("      - ", 1)[0]
        assert f"needs.classify-changes.outputs.{flag} == 'true'" in block
        assert command in block
        assert "continue-on-error" not in block
    for module in ("test_ci_path_classifier", "test_scaffold_ownership"):
        assert f"scripts.tests.{module}" in jobs["repository-checks"]
    script = LOCAL_FULL_CI.read_text()
    integrity = script.index('step "Scaffold ownership"')
    assert integrity < script.index('if [ "$applicable" != "true" ]')


def test_python_analysis_gates_enroll_once_at_authoritative_failure_boundary():
    text = WORKFLOW.read_text()
    checks = push_jobs()["scoped-repository-checks"]
    install_step = "Install pinned Python analysis tools"
    for step in (install_step, "Python production dead code", "Python correctness lint"):
        block = checks.split(f"      - name: {step}\n", 1)[1].split("      - ", 1)[0]
        assert "needs.classify-changes.outputs.full_ci == 'true'" in block
        assert "continue-on-error" not in block
    install = checks.split(f"      - name: {install_step}\n", 1)[1].split("      - ", 1)[0]
    assert "run: |\n          python3 -m pip " in install
    assert "--only-binary=:all: --no-deps" in install
    for pin in ("python-dead-code-requirements.txt", "python-lint-requirements.txt"):
        assert f"-r scripts/{pin}" in install
    assert checks.index("actions/setup-python@") < checks.index(install_step)
    assert "python-version: \"3.12\"" in checks
    local = LOCAL_FULL_CI.read_text()
    section = local.split('if [ "$TIER" = "final" ]; then', 1)[1].split("fi", 1)[0]
    for step, script in (("Python production dead code", "check_python_dead_code.py"),
                         ("Python correctness lint", "check_python_lint.py")):
        command = f"python3 scripts/{script}"
        block = checks.split(f"      - name: {step}\n", 1)[1].split("      - ", 1)[0]
        assert f"run: {command}" in block
        assert text.count(f"run: {command}") == 1
        assert checks.index(install_step) < checks.index(step)
        assert local.count(command) == 1
        assert command in section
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

    for batch in (1, 2):
        job = text.split(f"  harness-batch-{batch}:", 1)[1].split("\n  #", 1)[0].split("\n  harness-", 1)[0]
        assert f"name: Harness tests (Linux {batch}/2)" in job
        assert "runs-on: ubuntu-latest" in job
        assert "needs: classify-changes" in job
        assert "needs.classify-changes.outputs.harness_ci == 'true'" in job
        assert "installer/pivan-python-requirements.txt" in job
        assert "scripts/prepare-ci-git.sh" in job
        assert "run: nproc" in job
        extra = " @scripts/script-tests.txt" if batch == 1 else ""
        assert ("        run: python3 -m pytest -p scripts.harness_test_batches tools/pivan-harness/tests "
                f"-q -n 4 --dist=worksteal --harness-batch={batch}{extra}\n") in job
        assert "continue-on-error" not in job
    assert text.count("run: python3 -m pytest ") == 2
    assert "find tools/pivan-harness/runtime" in text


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
    classify = push_jobs()["classify-changes"]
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
    jobs = push_jobs()
    classify = jobs["classify-changes"]
    assert "scripts.tests.test_ci_feature_reuse" in jobs["repository-checks"]
    assert "      feature_reuse: ${{ steps.classify.outputs.feature_reuse }}\n" in classify
    feature_proof = classify.split(f"      - name: {RECEIPT_PREFIX}", 1)[1]
    assert feature_proof.rstrip().splitlines() == [
        "${{ steps.classify.outputs.branch_merge_base }} ${{ steps.classify.outputs.checkout_tree }}",
        "        if: ${{ github.ref != 'refs/heads/main' && steps.classify.outputs.checkout_tree != '' }}",
        "        run: ':'",
    ]
    for job, domain in (("node-checks", "node"), ("rust-checks", "rust"),
                        ("harness-batch-1", "harness"), ("harness-batch-2", "harness")):
        header = jobs[job].split("    steps:\n", 1)[0]
        assert re.findall(r"^    needs: (.+)$", header, re.M) == ["classify-changes"]
        assert f"    if: ${{{{ needs.classify-changes.outputs.{domain}_ci == 'true' }}}}" in header
    assert "BRANCH_MERGE_BASE: ${{ needs.classify-changes.outputs.branch_merge_base }}" in text


def test_push_repository_checks_do_not_serialise_unconditional_contracts_behind_classification():
    jobs = push_jobs()
    classify = jobs["classify-changes"].split("    steps:\n", 1)[1]
    assert re.findall(r"^      - (.+)$", classify, re.M) == [
        "uses: actions/checkout@v6", "id: classify",
        "name: Feature CI proof v1 ${{ steps.classify.outputs.branch_merge_base }} ${{ steps.classify.outputs.checkout_tree }}",
    ]
    for name, needs in (("repository-checks", []), ("scoped-repository-checks", ["classify-changes"])):
        header = jobs[name].split("    steps:\n", 1)[0]
        assert re.findall(r"^    needs: (.+)$", header, re.M) == needs
        assert not re.search(r"^    if:", header, re.M), name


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
    scripts = json.loads((ROOT / "package.json").read_text())["scripts"]
    assert scripts["build"] == "tsc && vite build"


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
    assert f"uses: {RUST_TOOLCHAIN_ACTION}" in rust_job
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
    app_job, rust_job = text.split("  macos-validation:", 1)[1].split("\n  macos-rust:", 1)

    for job, key in ((app_job, "nightly-macos-validation-cargo-v2"), (rust_job, "nightly-macos-rust-cargo-v2")):
        assert f"uses: {RUST_TOOLCHAIN_ACTION}" in job
        assert "rustflags: -D warnings\n" in job
        assert 'build-warnings: ""' in job
        assert 'cache: "true"' in job
        assert "cache-workspaces: src-tauri" in job
        assert f"cache-key: {key}\n" in job
        assert 'cache-targets: "true"' in job
    assert "Swatinem/rust-cache" not in text
    assert "actions/cache" not in text


def test_rust_workflows_install_the_repository_toolchain_with_the_same_pinned_action():
    pins = set()
    for workflow in (WORKFLOW, NIGHTLY_WORKFLOW):
        text = workflow.read_text()
        marker = f"      - uses: {RUST_TOOLCHAIN_ACTION}"
        steps = text.split(marker)[1:]
        assert len(steps) == (1 if workflow == WORKFLOW else 2), workflow.name
        for contents in steps:
            ref, step = contents.split("\n", 1)
            pin = re.fullmatch(r"([a-f0-9]{40}) # (v\d+\.\d+\.\d+)", ref)
            assert pin, f"{workflow.name}: pin the action to a full commit and label its version"
            pins.add(pin.groups())
            step = step.split("\n      - ", 1)[0]
            assert not re.search(r"^\s+(toolchain|components|rust-src-dir):", step, re.M)
            assert "cache-workspaces: src-tauri" in step
    assert len(pins) == 1
    assert (ROOT / "rust-toolchain.toml").is_file()


def test_push_ci_uses_linux_only_non_coverage_guardrails():
    text = WORKFLOW.read_text()

    assert "macos-" not in text
    assert "cargo llvm-cov" not in text
    assert "vitest run --coverage" not in text
    for index in (1, 2):
        assert text.count(f"name: Frontend Tests (Vitest {index}/2)") == 1
        assert text.count(f"command: npm test -- --shard={index}/2") == 1
    assert text.count("command: npm test -- --shard=") == 2
    assert "rust-checks:" in text
    assert "name: Rust checks" in text
    assert text.count("name: Rust Tests (1/2)\n") == 1
    assert text.count("name: Rust Tests (2/2)\n") == 1
    assert "runs-on: ubuntu-latest" in text
    helper = (ROOT / "scripts/prepare_ci_linux_deps.py").read_text()
    provisioner = (ROOT / "scripts/prepare-ci-linux-deps.sh").read_text()
    assert "--preserve-env=CI,GITHUB_ACTIONS,RUNNER_TRACKING_ID" in provisioner
    assert "python3 scripts/rust_ci_setup.py start" in text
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
    expected = {"classify-changes": 5, "repository-checks": 5, "scoped-repository-checks": 5,
                "node-checks": 20, "harness-batch-1": 20, "harness-batch-2": 20,
                "rust-checks": "${{ matrix.timeout }}", "required-ci": 5}
    actual = {}
    for name, body in push_jobs().items():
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
    setup_marker = f"      - uses: {RUST_TOOLCHAIN_ACTION}"
    assert rust.index("run: python3 scripts/rust_ci_setup.py start") < rust.index(setup_marker)
    assert rust.index(setup_marker) < rust.index("run: python3 scripts/rust_ci_setup.py join")
    assert rust.index("Rust format and backend guardrails") < rust.index("run: python3 scripts/rust_ci_setup.py join")
    assert rust.index("run: python3 scripts/rust_ci_setup.py join") < rust.index("      - name: Run Rust check")
    assert entries["rust-checks"].split("command:", 1)[1].strip() == "python3 scripts/check_rust_lint.py"
    assert "cargo clippy" not in rust
    setup = rust.split(setup_marker, 1)[1].split("\n      - ", 1)[0]
    assert "\n        timeout-minutes: 5\n" in setup
    assert "sudo apt-get" not in text
    assert "continue-on-error" not in text
    assert text.count("-n 4 --dist=worksteal --harness-batch=") == 2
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

    assert package["scripts"]["ci:local-fast"] == "bash scripts/local-full-ci.sh --fast"
    assert package["scripts"]["ci:local-full"] == "bash scripts/local-full-ci.sh --final"
    assert package["scripts"]["format:js"] == 'prettier --check src/ "scripts/**/*.mjs" --log-level warn'
    assert "--cache" not in package["scripts"]["format:js"]

    required_commands = [
        "python3 scripts/local_full_ci_applicability.py --base origin/main --head HEAD --tier \"$TIER\" --json",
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
    assert "@scripts/script-tests.txt" in harness_final
    assert hosted.count("-p scripts.harness_test_batches tools/pivan-harness/tests -q -n 4 --dist=worksteal --harness-batch=") == 2
    nightly = (ROOT / ".github/workflows/nightly-macos-validation.yaml").read_text()
    assert "python3 -m pytest tools/pivan-harness/tests" not in nightly
    assert "scripts/nightly_macos_selection.py python" in nightly
    wrapper_tests = "tools/pivan-harness/tests/test_task_worktree_wrapper.py"
    collected = subprocess.run(
        [sys.executable, "-m", "pytest", wrapper_tests, "--collect-only", "-q"],
        cwd=ROOT, capture_output=True, text=True,
    )
    assert collected.returncode == 0, collected.stdout + collected.stderr
    prefix = wrapper_tests + "::"
    enrolled = {line.removeprefix(prefix).split("[", 1)[0] for line in collected.stdout.splitlines()
                if line.startswith(prefix)}
    assert {
        "test_allocation_writes_no_spotlight_marker",
        "test_canonical_tasks_with_same_number_allocate_distinct_exclusive_worktrees",
        "test_worktree_root_environment_and_collision_safe_names",
        "test_supported_cli_worktree_records_real_git_without_mutating_primary",
        "test_unrelated_untracked_primary_is_preserved_and_not_inherited",
        "test_tracked_primary_is_refused_without_allocating",
        "test_dirty_feature_reuse_preserves_content",
    } <= enrolled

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


@pytest.mark.parametrize(("stage", "name"), [
    ("Production file sizes", "production_file_sizes"),
    ("Markdown links", "markdown_links"),
    ("Doc test inputs", "doc_test_inputs"),
])
def test_guard_and_fixtures_run_in_repository_checks(stage, name):
    checks = push_jobs()["repository-checks"]
    routing = checks.split("      - name: Lightweight routing and ownership contracts\n", 1)[1].splitlines()[0]
    script = f"python3 scripts/check_{name}.py"
    module = f"scripts.tests.test_check_{name}"
    assert routing.split().count(module) == 1
    assert f"      - name: {stage}\n        run: {script}\n" in checks

    local = (ROOT / "scripts/local-full-ci.sh").read_text()
    repository_checks = local.split('if [ "$profile" != "none" ]; then\n', 1)[1].split("\nfi", 1)[0]
    assert f"  {script}\n" in repository_checks
    suite = module if name != "doc_test_inputs" else f"{module} scripts.tests.test_documentation_routes"
    assert f"  python3 -m unittest {suite}" in repository_checks.splitlines()
    if name == "doc_test_inputs":
        assert routing.split().count("scripts.tests.test_documentation_routes") == 1


def test_script_enrollment_guard_and_fixtures_run_in_repository_checks():
    checks = push_jobs()["repository-checks"]
    assert "        run: python3 scripts/check_script_test_enrollment.py\n" in checks
    routing = checks.split("      - name: Lightweight routing and ownership contracts\n", 1)[1].splitlines()[0]
    assert routing.split().count("scripts.tests.test_check_script_test_enrollment") == 1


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
        f"                if {failing!r} and value == 1:\n"
        "                    (ROOT / 'failed-subtest').write_text(str(value))\n"
        "                    self.fail('fixture failed subtest')\n"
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
    failed_subtest = tmp_path / "failed-subtest"
    assert failed_subtest.exists() == failing
    if failing:
        assert failed_subtest.read_text() == "1"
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
    assert "runs-on: ubuntu-latest" in text
    assert "should_run: ${{ steps.gate.outputs.should_run }}" in text
    assert "reason: ${{ steps.gate.outputs.reason }}" in text
    assert "GITHUB_REPOSITORY: ${{ github.repository }}" in text
    assert "run: python3 -m scripts.nightly_macos_gate" in text
    assert "fetch-depth: 0" in text
    assert text.count("runs-on: macos-15") == 2
    assert "needs: change-gate" in text
    assert "if: ${{ needs.change-gate.outputs.should_run == 'true' }}" in text
    assert text.count("run: ./build-prod.sh --bundles app\n") == 1
    assert "run: ./build-prod.sh\n" not in text
    macos_jobs = text.split("\n  macos-validation:\n", 1)[1]
    assert macos_jobs.count("scripts/nightly_macos_selection.py rust-build") == 1
    assert 'scripts/nightly_macos_selection.py rust "$RUST_TEST_BINARY"' in macos_jobs
    for forbidden in ("test:coverage", "llvm-cov", "llvm-tools", "pytest tools/pivan-harness/tests", "cargo test --workspace", "actions/upload-artifact"):
        assert forbidden not in macos_jobs.lower(), forbidden

    shards, merged = text.split("\n  frontend-coverage-shards:\n", 1)[1].split("\n  frontend-coverage:\n", 1)
    merged = merged.split("\n  dependency-audit:\n", 1)[0]
    assert "--shard=" in shards and "--coverage.thresholds" not in shards
    assert "if-no-files-found: error" in shards
    assert "needs: [change-gate, frontend-coverage-shards]" in merged
    assert "--merge-reports=coverage-blobs" in merged and merged.count("--coverage.thresholds.") == 4
