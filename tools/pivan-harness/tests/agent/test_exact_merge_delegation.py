import remote_ci_receipt_compat as rules
import remote_ci_receipt_compat as records
import remote_ci_registration as registration
import json
import subprocess
from types import SimpleNamespace
from pathlib import Path
from unittest.mock import patch

import pytest

from remote_ci_fixture import canonical
from test_attributed_task_completion import completion_task, public_finalize
import branch_health
from branch_health_provider import Provider
from kanban_classification import classification_issue
from merge_delegation import validate as validate_merge_delegation
from kanban_schema import validate
from branch_health_store import Store
import remote_ci_observation as observation


@pytest.fixture
def queued(tmp_path, monkeypatch):
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    task = tmp_path / "epics/E0005-fixture/T1230-fixture"
    task.mkdir(parents=True)
    path = task / "kanban.json"
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    request = records.build_request(kanban_path=path, owner="example", name="fixture", repo_label="fixture",
        kind="feature", workflow={"name": "CI", "path": None, "id": None}, required_checks=[],
        target_branch="feature", target_ref="refs/heads/feature", required_sha="a" * 40,
        pull_request={"number": 42, "url": "https://github.com/example/fixture/pull/42"},
        registered_at="2026-10-07T00:00:00Z", state="merge-pending")
    data = canonical()
    data["remoteCi"] = {"activeRequests": [request], "runHistory": []}
    path.write_text(json.dumps(data, indent=2) + "\n")
    pr = {"number": 42, "url": request["pullRequest"]["url"], "state": "OPEN", "headRefName": "feature",
          "headRefOid": request["requiredSha"], "baseRefName": "main", "isDraft": False, "statusCheckRollup": []}
    monkeypatch.setattr(observation, "_gh_json", lambda *_: pytest.fail("unexpected unmocked provider query"))
    return path, request, pr


def observe_inert_records(root, repository="example/fixture"):
    def query(endpoint):
        if endpoint == f"repos/{repository}":
            return {"id": 1, "full_name": repository}
        if endpoint.startswith(f"repos/{repository}/branches?"):
            return []
        if endpoint.startswith(f"repos/{repository}/actions/workflows?"):
            return {"total_count": 0, "workflows": []}
        raise AssertionError("unexpected provider query: " + endpoint)
    provider = Provider(query)
    with patch.object(branch_health, "Provider", return_value=provider):
        return registration.observe_workspace_result(root)


def stored(queued):
    return json.loads(queued[0].read_text())


def seed(queued, version=1, state="granted", marker=False):
    fixture = Path(__file__).parents[1] / f"fixtures/exact-merge-control-v{version}.json"
    wire = json.loads(fixture.read_text())
    wire.update(headSha=queued[1]["requiredSha"], baseBranch="main")
    if state == "revoked":
        wire["generation"] += 1
        wire["history"].append(dict(generation=wire["generation"], action="revoke", origin="ui", messageId=None, at="2026-11-05T00:00:00Z"))
    wire["state"] = state
    if marker: wire["executionStartedAt"] = "2026-11-05T00:00:00Z"
    wire["opaque"] = {"original": [None, True, "history"]}
    data = stored(queued)
    data["remoteCi"]["activeRequests"][0]["mergeDelegation"] = wire
    queued[0].write_text(json.dumps(data, indent=2) + "\n")
    return wire


@pytest.mark.parametrize("version", [1, 2])
def test_shared_control_wire_and_unsupported_shape(queued, version):
    import merge_delegation
    wire = seed(queued, version)
    merge_delegation.validate(wire)
    for mutation in [{"version": 3}, {"generation": 999}, {"state": "invalid"}, {"executionStartedAt": "invalid"}]:
        with pytest.raises(ValueError): merge_delegation.validate({**wire, **mutation})
    observation = {"runId": 9, "runUrl": None, "branch": "main", "headSha": "a" * 40,
                   "status": "merge-refused", "conclusion": None, "observedAt": "2026-11-05T00:00:00Z",
                   "error": "original provider refusal", "checks": []}
    history = rules.history_from_observation({**queued[1], "mergeDelegation": wire}, observation)
    assert history["mergeDelegation"] == wire and history["mergeError"] == observation["error"]
    data = stored(queued)
    data["remoteCi"]["runHistory"] = [history]
    validate(data, profile="active", classify=classification_issue, validate_merge_delegation=validate_merge_delegation)


@pytest.mark.parametrize("version", [None, 1, 2])
@pytest.mark.parametrize("state,marker", [("granted", False), ("revoked", False), ("executing", True), ("merged", True)])
def test_every_old_record_stays_inert_during_repeated_observation(queued, version, state, marker):
    if version: seed(queued, version, state, marker)
    before = queued[0].read_bytes()
    assert not hasattr(registration, "gh_command")
    for _ in range(2):
        report = observe_inert_records(queued[0].parents[3])
        assert "delegations" not in report and report["schemaVersion"] == 2
        assert report["summary"]["attention"] == report["summary"]["branches"] == 0
    assert queued[0].read_bytes() == before


@pytest.mark.parametrize("version", [1, 2])
def test_explicit_merged_enrollment_preserves_old_uncertain_control_without_replay(queued, version):
    wire = seed(queued, version, "executing", True)
    before = queued[0].read_bytes()
    merged = {**queued[2], "state": "MERGED", "mergedAt": "2026-11-05T00:00:00Z", "mergeCommit": {"oid": "b" * 40}}
    pr = queued[0].parents[3] / "merged.json"
    pr.write_text(json.dumps(merged))
    args = SimpleNamespace(task=queued[0].parent, repo_path=None, repo_label=None, kind="base", pr_json=pr,
                           registered_at="2026-11-05T00:00:00Z", state="pending")
    result = registration.register_pr_json(**vars(args))
    assert result["monitoring"] == "protected-branches" and result["kanban"] == str(queued[0])
    assert queued[0].read_bytes() == before and not hasattr(registration, "gh_command")
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"] == wire
    contexts = list(Store(queued[0].parents[3]).load()["tasks"].values())
    assert len(contexts) == 1 and contexts[0]["revision"] == "b" * 40 and contexts[0]["result"] is None


@pytest.mark.parametrize("granted", [False, True])
@pytest.mark.parametrize("worker", ["failed", "succeeded"])
def test_public_completion_and_observation_preserve_history_not_effect_authority(completion_task, granted, worker):
    workspace, task = completion_task
    path = task / "kanban.json"
    request = records.build_request(kanban_path=path, owner="example", name="fixture", repo_label="fixture",
        kind="feature", workflow={"name": "CI", "path": None, "id": None}, required_checks=[],
        target_branch="feature", target_ref="refs/heads/feature", required_sha="a" * 40,
        pull_request={"number": 42, "url": "https://github.com/example/fixture/pull/42"},
        registered_at="2026-10-07T00:00:00Z", state="merge-pending")
    data = json.loads(path.read_text())
    data["scheduler"].update(runState=worker, lastOutcome="Original worker observation")
    data["remoteCi"] = {"activeRequests": [request], "runHistory": []}
    path.write_text(json.dumps(data))
    queue = path, request, {"number": 42, "url": request["pullRequest"]["url"], "state": "OPEN"}
    if granted: seed(queue)
    before = stored(queue)
    result = public_finalize(workspace, task, "--close-authorized", "--judgment", "Explicit fixture acceptance of unfinished delivery; old observations retained.")
    assert result.returncode == 0, result.stdout + result.stderr
    completed = stored(queue)
    assert completed["scheduler"] == before["scheduler"] and completed["remoteCi"] == before["remoteCi"]
    observed = observe_inert_records(workspace)
    assert "delegations" not in observed and observed["summary"]["attention"] == 0
    assert not hasattr(registration, "gh_command")
    assert stored(queue) == completed
