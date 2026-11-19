"""Supported input binding and complete conservative domain proofs (T1238)."""
import hashlib
import importlib.util
from pathlib import Path

import pytest
import test_rh_kanban_remote_ci as remote

AGENT = remote.HARNESS_ROOT / "runtime/agent"
spec = importlib.util.spec_from_file_location("incremental_inputs_tests", AGENT / "incremental_ci_coverage.py")
coverage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(coverage)
REPO = {"owner": "example-org", "name": "repohub-gui"}


def tree(files):
    return {"truncated": False, "tree": [{"path": path, "sha": sha, "type": "blob"}
            for path, sha in {**coverage.SUPPORTED_INPUTS, **files}.items()]}


def test_packaged_classifier_and_supported_inputs_match_canonical_source():
    assert (AGENT / "ci_path_classifier.py").read_bytes() == (remote.ROOT / "scripts/ci_path_classifier.py").read_bytes()
    for path, expected in coverage.SUPPORTED_INPUTS.items():
        content = (remote.ROOT / path).read_bytes()
        assert hashlib.sha1(b"blob " + str(len(content)).encode() + b"\0" + content).hexdigest() == expected


@pytest.mark.parametrize("version", coverage.SUPPORTED_INPUT_VERSIONS)
def test_exact_reviewed_workflow_versions_preserve_complete_tree_binding(version):
    raw = {"truncated": False, "tree": [
        {"path": path, "sha": sha, "type": "blob"} for path, sha in version.items()
    ]}
    assert coverage.complete_tree(lambda args: raw, REPO, "captured") == version


def test_harness_check_names_follow_exact_current_and_historical_topologies():
    assert coverage.harness_checks(coverage.SUPPORTED_INPUTS) == coverage.SPLIT_HARNESS_CHECKS
    for version in coverage.SUPPORTED_INPUT_VERSIONS[1:]:
        workflow = version[".github/workflows/ci.yaml"]
        expected = (coverage.SINGLE_RUNNER_HARNESS_CHECKS if workflow in {
            "022343b5bed498d011ab00843159a7ebcc031056",
            "e7fe6b5c230b5bb169efb3add89c0d428c11ae5a",
        } else coverage.SPLIT_HARNESS_CHECKS)
        assert coverage.harness_checks(version) == expected
    current = tree(coverage.SUPPORTED_INPUTS)
    single = tree(next(version for version in coverage.SUPPORTED_INPUT_VERSIONS
                       if version[".github/workflows/ci.yaml"] == "022343b5bed498d011ab00843159a7ebcc031056"))
    for name in coverage.SPLIT_HARNESS_CHECKS:
        assert coverage.unchanged_inputs(lambda args: current, REPO, "before", "after", name)
        assert not coverage.unchanged_inputs(lambda args: single, REPO, "before", "after", name)
    for name in coverage.SINGLE_RUNNER_HARNESS_CHECKS:
        assert not coverage.unchanged_inputs(lambda args: current, REPO, "before", "after", name)
        assert coverage.unchanged_inputs(lambda args: single, REPO, "before", "after", name)


def test_restored_split_topology_never_inherits_single_runner_history():
    old = tree(next(version for version in coverage.SUPPORTED_INPUT_VERSIONS
                    if version[".github/workflows/ci.yaml"] == "022343b5bed498d011ab00843159a7ebcc031056"))
    new = tree(coverage.SUPPORTED_INPUTS)
    def query(args):
        return old if "/before?" in args[1] else new
    for name in coverage.HARNESS_CHECKS:
        assert not coverage.unchanged_inputs(query, REPO, "before", "after", name)


def test_t1725_and_t1726_workflow_histories_retain_their_distinct_topologies():
    versions = {version[".github/workflows/ci.yaml"]: version
                for version in coverage.SUPPORTED_INPUT_VERSIONS}
    restored = versions["70162f1278d21f39cc4f4be80d272986f97e8b38"]
    assert restored is not coverage.SUPPORTED_INPUTS
    assert restored["scripts/harness_test_batches.py"] == "6773195f88336053662ccabd060d8c51d1840f03"
    for one_runner in ("022343b5bed498d011ab00843159a7ebcc031056", "e7fe6b5c230b5bb169efb3add89c0d428c11ae5a"):
        assert "scripts/harness_test_batches.py" not in versions[one_runner]
        assert coverage.frontend_checks(versions[one_runner]) == coverage.FRONTEND
        assert coverage.harness_checks(versions[one_runner]) == coverage.SINGLE_RUNNER_HARNESS_CHECKS
    assert coverage.frontend_checks(restored) == coverage.FRONTEND
    assert coverage.harness_checks(restored) == coverage.SPLIT_HARNESS_CHECKS


def test_consolidated_and_previous_topologies_are_exact_and_distinct():
    current = coverage.matrix_groups(coverage.SUPPORTED_INPUTS)
    previous = coverage.matrix_groups(coverage.SUPPORTED_INPUT_VERSIONS[1])
    aligned_predecessor = coverage.SUPPORTED_INPUT_VERSIONS[-1]
    assert coverage.matrix_groups(aligned_predecessor) == current
    assert coverage.frontend_checks(aligned_predecessor) == coverage.FRONTEND
    assert coverage.harness_checks(aligned_predecessor) == coverage.SPLIT_HARNESS_CHECKS
    assert current == {"node_ci": {"Node checks / Build / Knip", *coverage.FRONTEND},
                       "rust_ci": {"Rust checks", "Rust Tests"}}
    assert previous == {"node_ci": {"Lint / Format / TS Build", "Dead Code Check (knip)", *coverage.FRONTEND},
                        "rust_ci": {"Rust Format / Backend Guardrails", "Rust Clippy", "Rust Build", "Rust Tests"}}
    old = tree(coverage.SUPPORTED_INPUT_VERSIONS[1])
    new = tree(coverage.SUPPORTED_INPUTS)
    def query(args):
        return old if "/before?" in args[1] else new
    for name in set().union(*current.values(), *previous.values(), {"Scaffold ownership", "Release-note fragments"}):
        assert not coverage.unchanged_inputs(query, REPO, "before", "after", name)
    old = tree(aligned_predecessor)
    for name in set().union(*current.values(), {"Scaffold ownership", "Release-note fragments"}):
        assert not coverage.unchanged_inputs(query, REPO, "before", "after", name)


def test_cache_repair_keeps_prior_topology_without_carrying_forward_coverage():
    previous = next(version for version in coverage.SUPPORTED_INPUT_VERSIONS
                    if version['.github/workflows/ci.yaml'] == '2f525fca06a45b1f917bfff26f495806fc745090')
    assert coverage.matrix_groups(previous) == coverage.matrix_groups(coverage.SUPPORTED_INPUTS)
    assert coverage.harness_checks(previous) == coverage.SPLIT_HARNESS_CHECKS
    old = tree({**previous, 'src/App.tsx': 'same'})
    new = tree({'src/App.tsx': 'same'})
    def query(args):
        return old if '/before?' in args[1] else new
    for name in coverage.DOMAINS:
        assert not coverage.unchanged_inputs(query, REPO, 'before', 'after', name)


@pytest.mark.parametrize("workflow", [
    "446ac8b28d45455ff4a66b6790479b73d3475886",
    "e69f0af16f248a2d8d772a2386db17863243c60c",
])
def test_hosted_worker_changes_keep_prior_topology_without_carrying_forward_coverage(workflow):
    previous = next(version for version in coverage.SUPPORTED_INPUT_VERSIONS
                    if version[".github/workflows/ci.yaml"] == workflow)
    assert coverage.matrix_groups(previous) == coverage.matrix_groups(coverage.SUPPORTED_INPUTS)
    assert coverage.frontend_checks(previous) == coverage.FRONTEND
    assert coverage.harness_checks(previous) == coverage.SPLIT_HARNESS_CHECKS
    old = tree({**previous, 'src/App.tsx': 'same'})
    new = tree({'src/App.tsx': 'same'})
    def query(args):
        return old if '/before?' in args[1] else new
    for name in coverage.DOMAINS:
        assert not coverage.unchanged_inputs(query, REPO, 'before', 'after', name)


def test_reviewed_version_change_never_carries_forward_domain_coverage():
    old = tree({**coverage.SUPPORTED_INPUT_VERSIONS[1], "src/App.tsx": "same"})
    new = tree({"src/App.tsx": "same"})
    def query(args):
        return old if "/before?" in args[1] else new
    for name in [*coverage.DOMAINS, "Scaffold ownership", "Release-note fragments"]:
        assert not coverage.unchanged_inputs(query, REPO, "before", "after", name)


@pytest.mark.parametrize("version,names", [
    (coverage.SUPPORTED_INPUTS, coverage.LEGACY_FRONTEND),
    (coverage.SUPPORTED_INPUT_VERSIONS[5], coverage.FRONTEND),
])
def test_absent_topology_names_never_inherit_even_identical_inputs(version, names):
    raw = tree(version)
    for name in names:
        assert not coverage.unchanged_inputs(lambda args: raw, REPO, "before", "after", name)


@pytest.mark.parametrize("version,names", [
    (coverage.SUPPORTED_INPUTS, coverage.FRONTEND),
    (coverage.SUPPORTED_INPUT_VERSIONS[5], coverage.LEGACY_FRONTEND),
])
@pytest.mark.parametrize("fault", [None, "missing", "failed", "duplicate", "wrong-topology"])
def test_matrix_children_follow_exact_reviewed_frontend_topology(version, names, fault):
    expected = set().union(*coverage.matrix_groups(version).values())
    checks = [dict(name=name, status="completed", conclusion="success") for name in sorted(expected)]
    third_or_second = next(job for job in checks if job["name"] == names[-1])
    if fault == "missing": checks.remove(third_or_second)
    elif fault == "failed": third_or_second["conclusion"] = "failure"
    elif fault == "duplicate": checks.append(dict(third_or_second))
    elif fault == "wrong-topology":
        third_or_second["name"] = (coverage.LEGACY_FRONTEND if names == coverage.FRONTEND else coverage.FRONTEND)[0]
    success = {"headSha": "head"}
    query = lambda args: tree(version)
    request = {"repository": REPO}
    if fault:
        with pytest.raises(RuntimeError, match="matrix children|workflow topology"):
            coverage.matrix_obligation_checks(query, request, success, checks, False)
    else:
        assert coverage.matrix_obligation_checks(query, request, success, checks, False) == expected


def test_pre_python_gate_three_shard_history_is_not_reinterpreted():
    previous = next(version for version in coverage.SUPPORTED_INPUT_VERSIONS
                    if version['.github/workflows/ci.yaml'] == '644bc925d9a3c6de2a73d10441ce163efa4ea508')
    assert coverage.frontend_checks(previous) == coverage.FRONTEND
    old = tree({**previous, 'src/App.tsx': 'same'})
    new = tree({'src/App.tsx': 'same'})
    def query(args):
        return old if '/before?' in args[1] else new
    # Adding the classification gate never inherits an earlier run's green.
    for name in (*coverage.FRONTEND, *coverage.HARNESS_CHECKS, 'Required CI'):
        assert not coverage.unchanged_inputs(query, REPO, 'before', 'after', name)


def test_pre_attribution_three_shard_history_keeps_its_identity_without_pass_transfer():
    previous = next(version for version in coverage.SUPPORTED_INPUT_VERSIONS
                    if version['.github/workflows/ci.yaml'] == '036341a57ee3af4afdb64748f6667287289ec1db')
    assert coverage.frontend_checks(previous) == coverage.FRONTEND
    old = tree({**previous, 'src/App.tsx': 'same'})
    new = tree({'src/App.tsx': 'same'})
    def query(args):
        return old if '/before?' in args[1] else new
    for name in coverage.DOMAINS:
        assert not coverage.unchanged_inputs(query, REPO, 'before', 'after', name)


def test_reviewed_version_requires_the_available_packaged_classifier(monkeypatch):
    raw = tree({})
    monkeypatch.setattr(coverage, "_blob", "unavailable-classifier")
    with pytest.raises(RuntimeError, match="unsupported workflow/classifier"):
        coverage.complete_tree(lambda args: raw, REPO, "captured")


@pytest.mark.parametrize("changed", ["src-tauri/src/measurement_storage.rs", "release-notes/unreleased/T1238.md"])
@pytest.mark.parametrize("version,names", [
    (coverage.SUPPORTED_INPUTS, coverage.FRONTEND),
    (coverage.SUPPORTED_INPUT_VERSIONS[5], coverage.LEGACY_FRONTEND),
])
def test_complete_unchanged_frontend_inputs_can_carry_forward(changed, version, names):
    old = tree({**version, changed: "old", "src/App.tsx": "same"})
    new = tree({**version, changed: "new", "src/App.tsx": "same"})
    calls = []
    def query(args):
        calls.append(args)
        return old if "/before?" in args[1] else new
    for name in names:
        assert coverage.unchanged_inputs(query, REPO, "before", "after", name)
    assert len(calls) == 2 * len(names)


@pytest.mark.parametrize("changed", ["src/App.tsx", "package-lock.json", "vite.config.ts", "unknown/input", "scripts/ci_path_classifier.py", ".github/workflows/ci.yaml", "scripts/harness_test_batches.py"])
def test_frontend_shared_and_supported_version_changes_refuse(changed):
    old = tree({"src/App.tsx": "same"})
    new = tree({"src/App.tsx": "same", changed: "new"})
    def query(args):
        return old if "/before?" in args[1] else new
    if changed in coverage.SUPPORTED_INPUTS:
        with pytest.raises(RuntimeError, match="unsupported workflow/classifier"):
            coverage.unchanged_inputs(query, REPO, "before", "after", "Frontend Tests (Vitest 1/3)")
    else:
        assert not coverage.unchanged_inputs(query, REPO, "before", "after", "Frontend Tests (Vitest 1/3)")


@pytest.mark.parametrize("fault", ["truncated", "missing-completeness", "missing-tree", "malformed", "duplicate", "unsupported"])
def test_incomplete_or_unsupported_tree_never_means_unchanged(fault):
    raw = tree({})
    if fault == "truncated": raw["truncated"] = True
    elif fault == "missing-completeness": raw.pop("truncated")
    elif fault == "missing-tree": raw.pop("tree")
    elif fault == "malformed": raw["tree"].append({"path": "x"})
    elif fault == "duplicate": raw["tree"].append(raw["tree"][0])
    else: raw["tree"][0]["sha"] = "different"
    with pytest.raises(RuntimeError):
        coverage.unchanged_inputs(lambda args: raw, REPO, "before", "after", "Rust Build")


@pytest.mark.parametrize("name", coverage.HARNESS_CHECKS)
@pytest.mark.parametrize("selected", [False, True])
def test_all_harness_checks_follow_the_same_actual_classifier_domain(monkeypatch, name, selected):
    from types import SimpleNamespace
    monkeypatch.setattr(coverage, "push_classification", lambda *args: SimpleNamespace(harness_ci=selected))
    monkeypatch.setattr(coverage, "complete_tree", lambda *args: coverage.SUPPORTED_INPUTS)
    current_name = name in coverage.SPLIT_HARNESS_CHECKS
    assert coverage.push_job_not_applicable(None, REPO, "revision", name) is (current_name and not selected)


@pytest.mark.parametrize("name", coverage.HARNESS_CHECKS)
def test_batch_and_logical_skips_require_supported_tree_and_actual_provider_outputs(name):
    checks = [{"name": "Change scope / Repository checks", "status": "completed", "conclusion": "success"},
              *[{"name": label, "status": "completed", "conclusion": "skipped"}
                for label in coverage.HARNESS_CHECKS]]
    run = {"id": 77, "head_sha": "head", "head_branch": "feature/batches", "event": "push",
           "path": ".github/workflows/ci.yaml", "run_attempt": 1, "status": "completed",
           "name": "CI", "conclusion": "success", "repository": {"full_name": "example-org/repohub-gui"}}
    witness = {"runId": 77, "headSha": "head", "branch": "feature/batches"}
    def query(args):
        if args == ["api", "repos/example-org/repohub-gui/actions/runs/77"]:
            return run
        if args == ["api", "repos/example-org/repohub-gui/git/trees/head?recursive=1"]:
            return tree({})
        if args == ["run", "view", "77", "--repo", "example-org/repohub-gui", "--json", "jobs"]:
            return {"jobs": checks}
        pytest.fail(f"unexpected provider query: {args}")
    assert coverage.classified_skip_applies(query, REPO, witness, checks, name) is (name in coverage.SPLIT_HARNESS_CHECKS)
    # The same retained labels are insufficient if the provider no longer agrees.
    retained = [dict(job) for job in checks]
    next(job for job in checks if job["name"] == name)["conclusion"] = "cancelled"
    assert not coverage.classified_skip_applies(query, REPO, witness, retained, name)


def test_removed_repository_jobs_never_get_current_topology_na(monkeypatch):
    from types import SimpleNamespace
    monkeypatch.setattr(coverage, "push_classification", lambda *args: SimpleNamespace(
        release_notes_changed=False, files=[]))
    monkeypatch.setattr(coverage, "complete_tree", lambda *args: coverage.SUPPORTED_INPUTS)
    for name in ("Scaffold ownership", "Release-note fragments"):
        assert not coverage.push_job_not_applicable(None, REPO, "revision", name)


def test_unknown_names_and_missing_revision_refuse_without_queries():
    def unexpected(args):
        pytest.fail("unknown mapping must not query")
    assert not coverage.unchanged_inputs(unexpected, REPO, "before", "after", "Renamed frontend")
    # The new repository verdict has no inherited per-domain historical pass.
    assert not coverage.unchanged_inputs(unexpected, REPO, "before", "after", "Required CI")
    assert not coverage.unchanged_inputs(unexpected, REPO, None, "after", "Rust Build")
