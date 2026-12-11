from remote_ci_receipt_compat import RecordRefusal
import remote_ci_receipt_compat as compat
import remote_ci_registration as registration
from fixtures.retained_ci_contract import retained_contract_passed
import copy
import json
import tempfile
import argparse
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

import pytest
from kanban_classification import classification_issue
from merge_delegation import validate as validate_merge_delegation
from kanban_schema import validate
import remote_ci_fixture as fixtures
import remote_ci_observation as observation
from remote_ci_observation import history_from_observation



def legacy_task(root):
    return fixtures.make_task(root, hosted_gate=True)


def base(task, checks=None):
    return fixtures.make_base_request(task, required_checks=checks or ["Node"])


def test_explicit_coverage_registration_restart_and_additive_check_inventory():
    with tempfile.TemporaryDirectory() as tmp:
        task = legacy_task(Path(tmp))
        path = task / "kanban.json"
        args = [sys.executable, str(fixtures.SCRIPT), "register", "--task", str(task), "--kind", "base",
                "--repository", "example-org/repohub-gui", "--workflow-name", "CI", "--workflow-path", ".github/workflows/ci.yaml",
                "--target-branch", "main", "--target-ref", "refs/heads/main", "--required-sha", "abc123",
                "--registered-at", "2026-07-22T11:00:00Z", "--required-check", "Node"]
        first = json.loads(subprocess.check_output(args, text=True))
        second = json.loads(subprocess.check_output(args + ["--required-check", "Harness tooling (Linux)"], text=True))
        assert first["requestId"] == second["requestId"]
        before = path.read_bytes()
        third = json.loads(subprocess.check_output(args, text=True))
        assert not third["changed"]
        assert path.read_bytes() == before
        saved = json.loads(before)["remoteCi"]["activeRequests"]
        assert len(saved) == 1
        assert saved[0]["requiredChecks"] == ["Harness tooling (Linux)", "Node"]


def test_legacy_check_order_and_duplicates_are_not_normalized_on_noop():
    with tempfile.TemporaryDirectory() as tmp:
        task = fixtures.make_task(Path(tmp))
        path = task / "kanban.json"
        original = base(task)
        original["requiredChecks"] = ["Zulu", "Alpha", "Zulu"]
        original["requestId"] = compat.deterministic_request_id(original)
        registration.upsert_request(path, original)
        normalized = copy.deepcopy(original)
        normalized["requiredChecks"] = ["Alpha", "Zulu"]
        normalized["requestId"] = compat.deterministic_request_id(normalized)
        before = path.read_bytes()
        assert not registration.upsert_request(path, normalized)["changed"]
        assert path.read_bytes() == before


def test_replayed_registration_snapshot_never_replaces_newer_observation():
    with tempfile.TemporaryDirectory() as tmp:
        task = fixtures.make_task(Path(tmp))
        path = task / "kanban.json"
        request = base(task)
        request["lastObservation"] = {"runId": 1, "runUrl": None, "branch": "main", "headSha": "abc123",
            "status": "completed", "conclusion": "failure", "observedAt": "2026-07-22T12:00:00Z", "error": "older failure", "checks": []}
        registration.upsert_request(path, request)
        current = json.loads(path.read_text())
        current["remoteCi"]["activeRequests"][0]["lastObservation"]["error"] = "newer unavailable evidence"
        path.write_text(json.dumps(current, indent=2) + "\n")
        before = path.read_bytes()
        assert not registration.upsert_request(path, request)["changed"]
        assert path.read_bytes() == before


def test_exact_legacy_replay_preserves_old_path_provenance_without_following_it():
    with tempfile.TemporaryDirectory() as tmp:
        task = fixtures.make_task(Path(tmp))
        path = task / "kanban.json"
        original = base(task)
        original.update(epicPath="/nonexistent/legacy/E0007", taskPath="/nonexistent/legacy/E0007/T0679")
        registration.upsert_request(path, original)
        current_request = base(task)
        before = path.read_bytes()
        assert original["requestId"] == current_request["requestId"]
        assert not registration.upsert_request(path, current_request)["changed"]
        assert path.read_bytes() == before
        current_request["repository"]["label"] = None
        current_request["requestId"] = compat.deterministic_request_id(current_request)
        assert current_request["requestId"] != original["requestId"]
        assert not registration.upsert_request(path, current_request)["changed"]
        assert current_request["taskPath"] == str(task)
        assert path.read_bytes() == before


@pytest.mark.parametrize('discover_from_pr', [True, False])
def test_explicit_hosted_pr_registrar_reuses_coverage_without_erasing_observation(discover_from_pr):
    with tempfile.TemporaryDirectory() as tmp:
        task = legacy_task(Path(tmp))
        path = task / "kanban.json"
        request = base(task)
        request["lastObservation"] = {"runId": 99, "runUrl": "https://github.com/example-org/repohub-gui/actions/runs/99",
            "branch": "main", "headSha": "abc123", "status": "completed", "conclusion": "failure",
            "observedAt": "2026-07-22T12:00:00Z", "error": "retained failure sentinel", "checks": []}
        registration.upsert_request(path, request)
        pr = {"number": 739, "url": request["pullRequest"]["url"], "baseRefName": "main", "mergeCommit": {"oid": "abc123"},
              "statusCheckRollup": [{"workflowName": "CI", "name": "Node"}, {"workflowName": "CI", "name": "Harness"}]
              if discover_from_pr else []}
        pr_path = task.parent / "pr.json"
        pr_path.write_text(json.dumps(pr))
        args = argparse.Namespace(task=task, repo_path=None, repo_label=None, kind="base", pr_json=pr_path,
                                  registered_at="2026-07-22T13:00:00Z", state="pending")
        provider = {"total_count": 1, "workflows": [{"id": 7, "name": "CI", "path": ".github/workflows/ci.yaml"}]}
        with patch.object(observation, "gh_json", return_value=provider):
            registration.register_pr_json(**vars(args))
        saved = json.loads(path.read_text())
        assert len(saved["remoteCi"]["activeRequests"]) == 1
        assert saved["remoteCi"]["activeRequests"][0]["lastObservation"] == request["lastObservation"]
        with patch.object(observation, "gh_json", return_value=provider):
            replay = registration.upsert_request(path, request)
        assert replay["requestId"] == request["requestId"] and not replay["changed"]
        assert json.loads(path.read_text())["remoteCi"]["activeRequests"][0]["lastObservation"] == request["lastObservation"]


def test_distinct_scopes_and_conflicting_provenance_do_not_coalesce():
    changes = [{"kind": "feature"}, {"requiredSha": "other"}, {"targetRef": "refs/heads/other"},
               {"taskPath": "/other"}, {"taskId": "T0001"}, {"epicId": "E0008"},
               {"targetBranch": "other"}, {"pullRequest": None},
               {"workflow": {"name": "CI", "path": ".github/workflows/other.yaml", "id": None}},
               {"repository": {"label": None, "owner": "elsewhere", "name": "repohub-gui"}},
               {"opaque": {"differentControl": True}}]
    with tempfile.TemporaryDirectory() as tmp:
        task = fixtures.make_task(Path(tmp))
        for delta in changes:
            original = base(task)
            candidate = {**copy.deepcopy(original), **delta}
            candidate["requestId"] = compat.deterministic_request_id(candidate)
            active = [original]
            registration.enroll_base_request(active, candidate)
            assert len(active) == 2, delta


def test_registration_keeps_strict_control_cas():
    with tempfile.TemporaryDirectory() as tmp:
        task = fixtures.make_task(Path(tmp))
        path = task / "kanban.json"
        registration.upsert_request(path, base(task))
        original_write = registration.atomic_write_if_changed
        def race(path, original, metadata, **kwargs):
            current = json.loads(path.read_text())
            current["scheduler"] = {"opaqueStop": True}
            path.write_text(json.dumps(current))
            return original_write(path, original, metadata, **kwargs)
        with patch.object(registration, "atomic_write_if_changed", side_effect=race):
            try:
                registration.upsert_request(path, base(task, ["Node", "Harness"]))
            except RecordRefusal as error:
                assert "concurrently changed" in str(error)
            else:
                assert False, "CAS accepted unrelated control mutation"
        assert json.loads(path.read_text())["scheduler"] == {"opaqueStop": True}


def test_registration_refuses_identical_bytes_in_replaced_directory():
    with tempfile.TemporaryDirectory() as tmp:
        task = fixtures.make_task(Path(tmp))
        path = task / "kanban.json"
        registration.upsert_request(path, base(task))
        original_write = registration.atomic_write_if_changed
        def replace(path, original, metadata, **kwargs):
            retained = task.with_name(task.name + "-retained")
            task.rename(retained)
            task.mkdir()
            path.write_text(original)
            return original_write(path, original, metadata, **kwargs)
        with patch.object(registration, "atomic_write_if_changed", side_effect=replace):
            try:
                registration.upsert_request(path, base(task, ["Node", "Harness"]))
            except (RecordRefusal, ValueError) as error:
                assert "Task directory changed" in str(error)
            else:
                assert False, "replacement directory accepted old enrollment"
        assert json.loads(path.read_text())["remoteCi"]["activeRequests"][0]["requiredChecks"] == ["Node"]


def test_retired_noop_receipt_also_refuses_replaced_directory():
    with tempfile.TemporaryDirectory() as tmp:
        task = fixtures.make_task(Path(tmp))
        path = task / "kanban.json"
        request = base(task)
        def replacement(*_):
            original = path.read_bytes()
            task.rename(task.with_name(task.name + "-retained"))
            task.mkdir()
            path.write_bytes(original)
            return request["requestId"]
        with patch.object(registration, "retired_request_id", side_effect=replacement):
            try:
                registration.upsert_request(path, request)
            except RecordRefusal as error:
                assert "task directory changed" in str(error)
            else:
                assert False, "retired receipt escaped canonical target identity"


def test_local_workflow_discovery_never_pairs_a_name_with_first_unrelated_path():
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp)
        workflows = repo / ".github/workflows"
        workflows.mkdir(parents=True)
        (workflows / "a.yaml").write_text("name: Nightly\n")
        (workflows / "ci.yaml").write_text("name: CI\n")
        assert registration.workflow_from_pr({"checks": [{"workflowName": "CI"}]}, repo)["path"] == ".github/workflows/ci.yaml"
        assert registration.workflow_from_repo(repo)["path"] is None
        (workflows / "other.yaml").write_text("name: CI\n")
        assert registration.workflow_from_pr({"checks": [{"workflowName": "CI"}]}, repo)["path"] is None


def test_identity_schema_rejects_scope_shrink_and_feature_enrichment():
    with tempfile.TemporaryDirectory() as tmp:
        task = fixtures.make_task(Path(tmp))
        original = base(task)
        enriched = {**copy.deepcopy(original), "requiredChecks": ["Node", "Harness"], "enrollmentIdentity": {
            "version": 1, **{key: copy.deepcopy(original[key]) for key in ("repository", "workflow", "requiredChecks")}}}
        metadata = fixtures.canonical()
        metadata["remoteCi"] = {"activeRequests": [enriched], "runHistory": []}
        validate(metadata, profile="active", classify=classification_issue, validate_merge_delegation=validate_merge_delegation)
        for delta in ({"requiredChecks": []}, {"kind": "feature"}, {"enrollmentIdentity": None}):
            bad = copy.deepcopy(metadata)
            bad["remoteCi"]["activeRequests"][0].update(delta)
            try:
                validate(bad, profile="active", classify=classification_issue, validate_merge_delegation=validate_merge_delegation)
            except ValueError:
                pass
            else:
                assert False, delta


def test_additive_base_inventory_preserves_legacy_identity_and_adverse_facts():
    with tempfile.TemporaryDirectory() as tmp:
        task = fixtures.make_task(Path(tmp))
        path = task / "kanban.json"
        original = fixtures.make_base_request(task, required_checks=["Node"])
        original["opaque"] = {"retained": True}
        registration.upsert_request(path, original)
        rich = copy.deepcopy(original)
        rich.pop("opaque")
        rich["requiredChecks"] = ["Harness tooling (Linux)", "Node"]
        rich["requestId"] = compat.deterministic_request_id(rich)
        rich["state"] = "pending"
        result = registration.upsert_request(path, rich)
        saved = json.loads(path.read_text())["remoteCi"]["activeRequests"]
        assert len(saved) == 1
        assert result["requestId"] == original["requestId"]
        assert saved[0]["requiredChecks"] == rich["requiredChecks"]
        assert saved[0]["state"] == "failed"
        assert saved[0]["opaque"] == original["opaque"]
        assert compat.deterministic_request_id(saved[0]) == original["requestId"]
        before = path.read_bytes()
        assert not registration.upsert_request(path, original)["changed"]
        assert not registration.upsert_request(path, rich)["changed"]
        assert path.read_bytes() == before


def test_enriched_retirement_survives_public_process_restart_without_reactivation():
    with tempfile.TemporaryDirectory() as tmp:
        task = legacy_task(Path(tmp))
        path = task / "kanban.json"
        original = base(task)
        original["pullRequest"] = None
        original["requestId"] = compat.deterministic_request_id(original)
        registration.upsert_request(path, original)
        richer = copy.deepcopy(original)
        richer["requiredChecks"] = ["Harness", "Node"]
        richer["requestId"] = compat.deterministic_request_id(richer)
        registration.upsert_request(path, richer)
        metadata = json.loads(path.read_text())
        enriched = metadata["remoteCi"]["activeRequests"][0]
        observation = {"runId": 100, "runUrl": "https://github.com/example-org/repohub-gui/actions/runs/100", "branch": "main",
            "headSha": "abc123", "status": "completed", "conclusion": "success", "observedAt": "2026-07-22T12:00:00Z", "error": None,
            "checks": [{"name": check, "status": "completed", "conclusion": "success", "detailsUrl": None} for check in ("Node", "Harness")]}
        receipt = history_from_observation(enriched, observation, run={"databaseId": 100, "attempt": 1, "createdAt": "2026-07-22T11:59:00Z"})
        assert receipt["enrollmentIdentity"] == enriched["enrollmentIdentity"]
        metadata["remoteCi"] = {"activeRequests": [], "runHistory": [receipt]}
        path.write_text(json.dumps(metadata))
        before = path.read_bytes()
        args = [sys.executable, str(fixtures.SCRIPT), "register", "--task", str(task), "--kind", "base",
                "--repo-label", "repohub-gui", "--repository", "example-org/repohub-gui", "--workflow-name", "CI",
                "--workflow-path", ".github/workflows/ci.yaml", "--target-branch", "main", "--target-ref", "refs/heads/main",
                "--required-sha", "abc123", "--registered-at", "2026-07-22T13:00:00Z",
                "--required-check", "Node", "--required-check", "Harness"]
        result = json.loads(subprocess.check_output(args, text=True))
        assert result["resolved"] and not result["changed"]
        assert result["requestId"] == original["requestId"]
        assert path.read_bytes() == before
        expanded = json.loads(subprocess.check_output(args + ["--required-check", "New obligation"], text=True))
        assert expanded["changed"] and not expanded.get("resolved")
        current = json.loads(path.read_text())["remoteCi"]
        assert current["runHistory"] == [receipt]
        assert current["activeRequests"][0]["requiredChecks"] == ["Harness", "New obligation", "Node"]
        legacy = copy.deepcopy(receipt)
        legacy.pop("enrollmentIdentity")
        before_legacy = copy.deepcopy(legacy)
        retained_contract_passed({"remoteCi": {"activeRequests": [], "runHistory": [legacy]}}, enriched)
        assert legacy == before_legacy and "enrollmentIdentity" not in legacy
        assert not hasattr(registration, "dedupe_history")


def test_sparse_workflow_requires_unique_provider_binding():
    for provider, expected in [
        ({"total_count": 1, "workflows": [{"id": 7, "name": "CI", "path": ".github/workflows/ci.yaml"}]}, 1),
        ({"total_count": 2, "workflows": [{"id": 7, "name": "CI", "path": ".github/workflows/ci.yaml"}, {"id": 8, "name": "CI", "path": ".github/workflows/other.yaml"}]}, 2),
        ({"total_count": 3, "workflows": []}, 2),
        ({"total_count": 1, "workflows": [{"id": True, "name": "CI", "path": ".github/workflows/ci.yaml"}]}, 2),
        ({"total_count": 2, "workflows": [{"id": 7, "name": "CI", "path": ".github/workflows/ci.yaml"}, {}]}, 2),
    ]:
        for reverse in (False, True):
            with tempfile.TemporaryDirectory() as tmp:
                task = fixtures.make_task(Path(tmp))
                path = task / "kanban.json"
                rich = fixtures.make_base_request(task, required_checks=["Node", "Harness"])
                sparse = copy.deepcopy(rich)
                sparse["repository"]["label"] = None
                sparse["workflow"]["path"] = None
                sparse["requiredChecks"] = ["Node"]
                sparse["requestId"] = compat.deterministic_request_id(sparse)
                with patch.object(observation, "gh_json", return_value=provider):
                    for request in ([sparse, rich] if reverse else [rich, sparse]):
                        registration.upsert_request(path, request)
                saved = json.loads(path.read_text())["remoteCi"]["activeRequests"]
                assert len(saved) == expected
                assert {check for req in saved for check in req["requiredChecks"]} == {"Node", "Harness"}
