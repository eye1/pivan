"""Exact control regressions: real persistence and locks, only GitHub replaced."""
import copy
import json
from pathlib import Path
from threading import Event, Thread
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from test_rh_kanban_remote_ci import canonical, mod
from test_attributed_task_completion import completion_task, public_finalize
from terminal_gate_facts import owner


@pytest.fixture
def queued(tmp_path, monkeypatch):
    task = tmp_path / "epics/E0005-fixture/T1230-fixture"
    task.mkdir(parents=True)
    path = task / "kanban.json"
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
    # Control/race tests retain real merge eligibility with explicit disposable
    # provider requirements. No ambient GitHub reads or rollup-as-requirement logic.
    from hosted_check_fixtures import no_workflows
    evaluator = mod.required_hosted_checks.evaluate
    monkeypatch.setattr(mod.required_hosted_checks, "evaluate",
                        lambda query, repository, current: evaluator(no_workflows(current), repository, current))
    return path, request, pr


def control(queued, action="grant", generation=0, **kwargs):
    path, request, _ = queued
    return mod.merge_control(path, request["requestId"], action, request["requiredSha"], "main", generation,
                             kwargs.get("origin", "ui"), kwargs.get("message_id"))


def execute(queued, generation=1):
    path, request, _ = queued
    return mod.observe_kanban(path, allow_merge=True, request_id=request["requestId"],
                              expected_head=request["requiredSha"], expected_generation=generation)


def stored(queued):
    return json.loads(queued[0].read_text())


def test_shared_control_wire_and_unsupported_shape(queued):
    import merge_delegation
    wire = json.loads((Path(__file__).parents[1] / "fixtures/exact-merge-control-v1.json").read_text())
    merge_delegation.validate(wire)
    for mutation in [{"version": 2}, {"generation": 2}, {"state": "executing"}, {"executionStartedAt": "invalid"}]:
        with pytest.raises(ValueError):
            merge_delegation.validate({**wire, **mutation})
    request = {**queued[1], "mergeDelegation": wire}
    observation = {"runId": 9, "runUrl": None, "branch": "main", "headSha": "a" * 40,
                   "status": "merge-refused", "conclusion": None, "observedAt": "2026-10-07T00:00:00Z",
                   "error": "provider protection refusal", "checks": []}
    history = mod.history_from_observation(request, observation)
    assert history["mergeDelegation"] == wire and history["mergeError"] == observation["error"]
    data = stored(queued)
    data["remoteCi"]["runHistory"] = [history]
    mod.load_validator().validate(data, profile="active")


def test_observation_and_legacy_a3_never_grant(queued):
    _, _, pr = queued
    with patch.object(mod, "pr_view_for_request", return_value=pr), patch.object(mod, "gh_command") as merge:
        assert mod.observe_workspace_result(queued[0].parents[3])["delegations"] == []
        execute(queued)
        merge.assert_not_called()
    assert "mergeDelegation" not in stored(queued)["remoteCi"]["activeRequests"][0]


@pytest.mark.parametrize("origin,message", [(None, None), ("tool", None), ("chat", None), ("chat", "fabricated")])
def test_no_native_origin_cannot_grant(queued, origin, message):
    before = queued[0].read_bytes()
    with patch.object(mod, "pr_view_for_request", return_value=queued[2]), pytest.raises((RuntimeError, ValueError)):
        control(queued, origin=origin, message_id=message)
    assert queued[0].read_bytes() == before


@pytest.mark.parametrize("policy", [
    {"autonomyLevel": "A0"}, {"forbiddenActions": ["merge requires human approval"]},
    {"stopConditions": ["hosted-ci", "manual merge"]}, {"handoffEvidence": "Smoke failed, malformed reports"},
    {"hitlGates": {"reviewPr": True, "qaManualSmoke": True, "deployRelease": True}},
    {"scheduler": {"runState": "failed"}},
])
def test_explicit_exact_grant_not_general_policy_adjudication(queued, policy):
    path, _, pr = queued
    data = stored(queued)
    data.update(policy)
    # Authority unit deliberately accepts unrelated policy without altering it.
    with patch.object(mod, "pr_view_for_request", return_value=pr):
        control(queued)
    request = stored(queued)["remoteCi"]["activeRequests"][0]
    mod.validate_delegation_authority(data, request, 1)


def test_history_capacity_reserves_revocation_of_last_grant(queued):
    path, _, pr = queued
    with patch.object(mod, "pr_view_for_request", return_value=pr):
        control(queued)
    data = stored(queued)
    saved = data["remoteCi"]["activeRequests"][0]["mergeDelegation"]
    saved["history"] = [{**saved["history"][0], "generation": i} for i in range(1, 128)]
    saved["generation"] = 127
    path.write_text(json.dumps(data))
    before = path.read_bytes()
    with pytest.raises(RuntimeError, match="revoke remains available"):
        control(queued, "grant", 127)
    assert path.read_bytes() == before
    result = control(queued, "revoke", 127)
    assert result["state"] == "revoked" and result["generation"] == 128
    with pytest.raises(RuntimeError, match="revoke remains available"):
        control(queued, "grant", 128)


def test_checked_merge_preserves_control_with_base_enrollment(queued):
    _, _, pr = queued
    merged = {**pr, "state": "MERGED", "mergedAt": "2026-10-07T00:00:00Z", "mergeCommit": {"oid": "b" * 40}}
    with patch.object(mod, "pr_view_for_request", return_value=pr):
        result = control(queued)
        assert result["generation"] == 1
    with patch.object(mod, "pr_view_for_request", side_effect=[pr, pr, merged]), patch.object(
            mod, "gh_command", return_value=SimpleNamespace(returncode=0, stdout="", stderr="")) as merge:
        result = execute(queued)
    assert result["resolved"] == 1
    args = merge.call_args.args[0]
    assert "--match-head-commit" in args and "--admin" not in args
    request = stored(queued)["remoteCi"]["activeRequests"][0]
    assert request["kind"] == "base"
    assert request["mergeDelegation"]["state"] == "merged"
    assert request["mergeDelegation"]["history"][0]["origin"] == "ui"


@pytest.mark.parametrize("change", ["head", "base", "pause", "stop", "generation", "failed", "review"])
def test_final_revalidation_refuses_without_merge(queued, change):
    path, _, pr = queued
    with patch.object(mod, "pr_view_for_request", return_value=pr):
        control(queued)
    changed = copy.deepcopy(pr)
    if change == "head":
        changed["headRefOid"] = "b" * 40
    elif change == "base":
        changed["baseRefName"] = "release"
    elif change == "failed":
        changed["statusCheckRollup"] = [{"name": "test", "status": "completed", "conclusion": "failure"}]
    elif change == "review":
        changed["reviewDecision"] = "CHANGES_REQUESTED"
    if change in {"pause", "stop"}:
        data = stored(queued)
        data["scheduler"] = owner("kanban_transition").empty_scheduler()
        data["scheduler"].update(runState="failed", lastOutcome="Original failed worker",
                                 **{change + "Requested": True})
        path.write_text(json.dumps(data))
    before = stored(queued)
    with patch.object(mod, "pr_view_for_request", return_value=changed), patch.object(mod, "gh_command") as merge:
        execute(queued, generation=2 if change == "generation" else 1)
        merge.assert_not_called()
    after = stored(queued)
    request = after["remoteCi"]["activeRequests"][0]
    assert request["mergeDelegation"] == before["remoteCi"]["activeRequests"][0]["mergeDelegation"]
    assert request["mergeDelegation"]["executionStartedAt"] is None
    assert after["scheduler"] == before["scheduler"]
    if change in {"pause", "stop"}:
        assert request["lastObservation"]["status"] == "merge-refused"
        assert "Stop/Pause" in request["lastObservation"]["error"]


@pytest.mark.parametrize("granted", [False, True])
@pytest.mark.parametrize("worker", ["failed", "succeeded"])
def test_public_completion_and_observation_preserve_merge_authority(completion_task, granted, worker):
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
    reports = {"terminal-evidence.json": b"{damaged original report\n",
               "terminal-readiness.json": b"{damaged original selector\n"}
    for name, raw in reports.items():
        (task / name).write_bytes(raw)
    pr = {"number": 42, "url": request["pullRequest"]["url"], "state": "OPEN", "headRefName": "feature",
          "headRefOid": request["requiredSha"], "baseRefName": "main", "isDraft": False, "statusCheckRollup": []}
    queue = path, request, pr
    with patch.object(mod, "pr_view_for_request", return_value=pr), patch.object(mod, "gh_command") as merge:
        if granted:
            control(queue)
        before = stored(queue)
        result = public_finalize(workspace, task, "--close-authorized", "--judgment",
                                 "Accept fixture lifecycle; original worker and queued delivery remain.")
        assert result.returncode == 0, result.stdout + result.stderr
        completed = stored(queue)
        assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
        assert completed["currentLane"] == "Done"
        assert completed["scheduler"] == before["scheduler"]
        assert completed["remoteCi"] == before["remoteCi"]
        observed = mod.observe_workspace_result(workspace)
        assert observed["tasks"] == observed["active"] == observed["mergePending"] == 1
        assert observed["unavailable"] == observed["resolved"] == 0
        assert "error" not in observed["items"][0]
        assert observed["delegations"] == ([{"taskPath": str(task.resolve()), "requestId": request["requestId"],
            "expectedHead": request["requiredSha"], "expectedGeneration": "1"}] if granted else [])
        assert stored(queue) == completed
        if not granted:
            execute(queue)
            assert "mergeDelegation" not in stored(queue)["remoteCi"]["activeRequests"][0]
        merge.assert_not_called()
    assert stored(queue)["scheduler"] == before["scheduler"]
    for name, raw in reports.items():
        assert (task / name).read_bytes() == raw


def test_base_tip_advance_does_not_retarget(queued):
    _, _, pr = queued
    with patch.object(mod, "pr_view_for_request", return_value=pr):
        control(queued)
    with patch.object(mod, "pr_view_for_request", return_value={**pr, "baseRefOid": "new-base-tip"}), patch.object(
            mod, "gh_command", return_value=SimpleNamespace(returncode=1, stdout="", stderr="protection refused")) as merge:
        execute(queued)
        merge.assert_called_once()
    assert stored(queued)["remoteCi"]["activeRequests"][0]["lastObservation"]["error"] == "protection refused"


def test_revoke_during_provider_read_prevents_unstarted_effect(queued):
    _, _, pr = queued
    with patch.object(mod, "pr_view_for_request", return_value=pr):
        control(queued)
    calls = 0
    provider_read, revoked = Event(), Event()
    acknowledgments = []
    def revoke():
        assert provider_read.wait(5)
        acknowledgments.append(control(queued, "revoke", 1))
        revoked.set()
    thread = Thread(target=revoke)
    thread.start()
    def read_provider(_):
        nonlocal calls
        calls += 1
        if calls == 2:
            provider_read.set()
            assert revoked.wait(5), "revoke must not wait for the long observer lock"
        return pr
    try:
        with patch.object(mod, "pr_view_for_request", side_effect=read_provider), patch.object(mod, "gh_command") as merge:
            with pytest.raises(SystemExit, match="concurrently changed"):
                execute(queued)
            merge.assert_not_called()
    finally:
        provider_read.set()
        thread.join(5)
    assert not thread.is_alive()
    assert acknowledgments[0]["state"] == "revoked" and not acknowledgments[0]["inFlight"]
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"]["generation"] == 2
    with pytest.raises(RuntimeError, match="generation"):
        control(queued, "grant", 1)


def test_revoke_after_boundary_reports_unknown_and_never_replays(queued):
    _, _, pr = queued
    with patch.object(mod, "pr_view_for_request", return_value=pr):
        control(queued, origin="chat", message_id="c" * 64)
        def merge(_):
            ack = control(queued, "revoke", 1)
            assert ack["inFlight"] and ack["state"] == "revoked"
            return SimpleNamespace(returncode=0, stdout="", stderr="")
        with patch.object(mod, "gh_command", side_effect=merge):
            with pytest.raises(SystemExit, match="concurrently changed"):
                execute(queued)
        with patch.object(mod, "gh_command") as again:
            execute(queued, 2)
            again.assert_not_called()
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"]["history"][0]["messageId"] == "c" * 64
