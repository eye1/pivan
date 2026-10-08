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


def test_reviewed_version_change_never_carries_forward_domain_coverage():
    old = tree({**coverage.SUPPORTED_INPUT_VERSIONS[1], "src/App.tsx": "same"})
    new = tree({"src/App.tsx": "same"})
    def query(args):
        return old if "/before?" in args[1] else new
    for name in [*coverage.DOMAINS, "Scaffold ownership", "Release-note fragments"]:
        assert not coverage.unchanged_inputs(query, REPO, "before", "after", name)


def test_reviewed_version_requires_the_available_packaged_classifier(monkeypatch):
    raw = tree({})
    monkeypatch.setattr(coverage, "_blob", "unavailable-classifier")
    with pytest.raises(RuntimeError, match="unsupported workflow/classifier"):
        coverage.complete_tree(lambda args: raw, REPO, "captured")


@pytest.mark.parametrize("changed", ["src-tauri/src/measurement_storage.rs", "release-notes/unreleased/T1238.md"])
def test_complete_unchanged_frontend_inputs_can_carry_forward(changed):
    old = tree({changed: "old", "src/App.tsx": "same"})
    new = tree({changed: "new", "src/App.tsx": "same"})
    calls = []
    def query(args):
        calls.append(args)
        return old if "/before?" in args[1] else new
    assert coverage.unchanged_inputs(query, REPO, "before", "after", "Frontend Tests (Vitest 1/2)")
    assert len(calls) == 2


@pytest.mark.parametrize("changed", ["src/App.tsx", "package-lock.json", "vite.config.ts", "unknown/input", "scripts/ci_path_classifier.py", ".github/workflows/ci.yaml"])
def test_frontend_shared_and_supported_version_changes_refuse(changed):
    old = tree({"src/App.tsx": "same"})
    new = tree({"src/App.tsx": "same", changed: "new"})
    def query(args):
        return old if "/before?" in args[1] else new
    if changed in coverage.SUPPORTED_INPUTS:
        with pytest.raises(RuntimeError, match="unsupported workflow/classifier"):
            coverage.unchanged_inputs(query, REPO, "before", "after", "Frontend Tests (Vitest 1/2)")
    else:
        assert not coverage.unchanged_inputs(query, REPO, "before", "after", "Frontend Tests (Vitest 1/2)")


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


def test_unknown_names_and_missing_revision_refuse_without_queries():
    def unexpected(args):
        pytest.fail("unknown mapping must not query")
    assert not coverage.unchanged_inputs(unexpected, REPO, "before", "after", "Renamed frontend")
    assert not coverage.unchanged_inputs(unexpected, REPO, None, "after", "Rust Build")
