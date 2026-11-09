"""Retired effects: real persistence/locks/readers with only provider I/O replaced."""
import copy
import json
import io
import subprocess
from contextlib import redirect_stdout
from types import SimpleNamespace
from pathlib import Path
from unittest.mock import patch

import pytest

from test_rh_kanban_remote_ci import canonical, mod
from test_attributed_task_completion import completion_task, public_finalize
import branch_health
from branch_health_provider import Provider
from branch_health_store import Store


@pytest.fixture
def queued(tmp_path, monkeypatch):
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    task = tmp_path / "epics/E0005-fixture/T1230-fixture"
    task.mkdir(parents=True)
    path = task / "kanban.json"
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    request = mod.build_request(kanban_path=path, owner="example", name="fixture", repo_label="fixture",
        kind="feature", workflow={"name": "CI", "path": None, "id": None}, required_checks=[],
        target_branch="feature", target_ref="refs/heads/feature", required_sha="a" * 40,
        pull_request={"number": 42, "url": "https://github.com/example/fixture/pull/42"},
        registered_at="2026-10-07T00:00:00Z", state="merge-pending")
    data = canonical()
    data["remoteCi"] = {"activeRequests": [request], "runHistory": []}
    path.write_text(json.dumps(data, indent=2) + "\n")
    pr = {"number": 42, "url": request["pullRequest"]["url"], "state": "OPEN", "headRefName": "feature",
          "headRefOid": request["requiredSha"], "baseRefName": "main", "isDraft": False, "statusCheckRollup": []}
    monkeypatch.setattr(mod, "_gh_json", lambda *_: pytest.fail("unexpected unmocked provider query"))
    return path, request, pr


def control(queued, action="grant", generation=0, **kwargs):
    path, request, _ = queued
    return mod.merge_control(path, request["requestId"], action, request["requiredSha"], "main", generation,
                             kwargs.get("origin", "ui"), kwargs.get("message_id"))


def execute(queued, generation=1):
    return mod.observe_workspace_result(queued[0].parents[3], allow_merge=True)


def observe_inert_records(root):
    def query(endpoint):
        if endpoint == "repos/example/fixture":
            return {"id": 1, "full_name": "example/fixture"}
        if endpoint.startswith("repos/example/fixture/branches?"):
            return []  # Explicitly no protected branches; not a passing CI result.
        if endpoint.startswith("repos/example/fixture/actions/workflows?"):
            return {"total_count": 0, "workflows": []}
        raise AssertionError("unexpected provider query: " + endpoint)
    provider = Provider(query)
    with patch.object(branch_health, "Provider", return_value=provider):
        return mod.observe_workspace_result(root)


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
    history = mod.history_from_observation({**queued[1], "mergeDelegation": wire}, observation)
    assert history["mergeDelegation"] == wire and history["mergeError"] == observation["error"]
    data = stored(queued)
    data["remoteCi"]["runHistory"] = [history]
    mod.load_validator().validate(data, profile="active")


@pytest.mark.parametrize("version", [None, 1, 2])
@pytest.mark.parametrize("state,marker", [("granted", False), ("revoked", False), ("executing", True), ("merged", True)])
def test_every_old_record_inert_after_restart_or_direct_execution(queued, version, state, marker):
    if version: seed(queued, version, state, marker)
    before = queued[0].read_bytes()
    assert not hasattr(mod, "gh_command")
    for _ in range(2):
        with pytest.raises(RuntimeError, match="retired"): execute(queued)
        report = observe_inert_records(queued[0].parents[3])
        assert "delegations" not in report and report["schemaVersion"] == 2
        assert report["summary"]["attention"] == report["summary"]["branches"] == 0
    assert queued[0].read_bytes() == before


@pytest.mark.parametrize("origin,message", [(None, None), ("tool", None), ("ui", None), ("chat", "c" * 64)])
def test_new_grants_always_refuse_before_provider_or_persistence(queued, origin, message):
    before = queued[0].read_bytes()
    with patch.object(mod, "pr_view_for_request") as provider, pytest.raises(RuntimeError, match="retired"):
        control(queued, origin=origin, message_id=message)
    provider.assert_not_called()
    assert queued[0].read_bytes() == before


@pytest.mark.parametrize("version", [1, 2])
@pytest.mark.parametrize("marker", [False, True])
def test_legacy_inspection_and_authorized_revocation_preserve_history_and_uncertainty(queued, version, marker):
    wire = seed(queued, version, "executing" if marker else "granted", marker)
    with patch.object(mod, "pr_view_for_request", return_value=queued[2]):
        inspected = control(queued, "inspect")
        assert inspected["control"] == wire and inspected["inFlight"] == marker
        with pytest.raises(RuntimeError): control(queued, "revoke", wire["generation"] - 1)
        with pytest.raises(RuntimeError): control(queued, "revoke", wire["generation"], origin=None)
        result = control(queued, "revoke", wire["generation"], origin="chat", message_id="c" * 64)
    assert result["state"] == "revoked" and result["inFlight"] == marker
    assert result["control"]["version"] == version
    assert result["control"]["history"][:-1] == wire["history"]
    assert result["control"]["opaque"] == wire["opaque"]
    assert result["control"]["executionStartedAt"] == wire["executionStartedAt"]


@pytest.mark.parametrize("version", [1, 2])
def test_explicit_merged_enrollment_preserves_old_uncertain_control_without_replay(queued, version):
    wire = seed(queued, version, "executing", True)
    before = queued[0].read_bytes()
    merged = {**queued[2], "state": "MERGED", "mergedAt": "2026-11-05T00:00:00Z", "mergeCommit": {"oid": "b" * 40}}
    pr = queued[0].parents[3] / "merged.json"
    pr.write_text(json.dumps(merged))
    args = SimpleNamespace(task=queued[0].parent, repo_path=None, repo_label=None, kind="base", pr_json=pr,
                           registered_at="2026-11-05T00:00:00Z", state="pending")
    with redirect_stdout(io.StringIO()):
        assert mod.register_pr_json(args) == 0
    assert queued[0].read_bytes() == before and not hasattr(mod, "gh_command")
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"] == wire
    contexts = list(Store(queued[0].parents[3]).load()["tasks"].values())
    assert len(contexts) == 1 and contexts[0]["revision"] == "b" * 40 and contexts[0]["result"] is None


@pytest.mark.parametrize("granted", [False, True])
@pytest.mark.parametrize("worker", ["failed", "succeeded"])
def test_public_completion_and_observation_preserve_history_not_effect_authority(completion_task, granted, worker):
    workspace, task = completion_task
    path = task / "kanban.json"
    request = mod.build_request(kanban_path=path, owner="example", name="fixture", repo_label="fixture",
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
    assert not hasattr(mod, "gh_command")
    assert stored(queue) == completed
