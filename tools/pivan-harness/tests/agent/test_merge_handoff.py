"""Native-supplied session handoff: real validators/persistence/executor, fixture provider only."""
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from test_exact_merge_delegation import queued, stored, execute, control, mod
from terminal_gate_facts import owner


@pytest.fixture
def delivery(queued):
    path, request, pr = queued
    stat = path.parent.stat()
    data = stored(queued)
    data["autonomyLevel"] = "A3"
    data["scheduler"] = owner("kanban_transition").empty_scheduler()
    data["scheduler"].update(runState="running", runId="fixture", taskPath=str(path.parent),
        piSession="kanban-task-fixture cockpit:1", piSessionPath="/fixture/session.jsonl")
    path.write_text(json.dumps(data))
    pr["statusCheckRollup"] = [{"name": "test", "status": "IN_PROGRESS", "conclusion": None}]
    payload = dict(taskPath=str(path.parent), requestId=request["requestId"], expectedHead=request["requiredSha"],
        baseBranch="main", generation="0", repository="example/fixture", prNumber="42",
        rpcSessionId="kanban-task-fixture", runId="fixture", sessionPath="/fixture/session.jsonl",
        taskIdentity=f"{stat.st_dev}:{stat.st_ino}", submissionId="c" * 64,
        pendingRefusal="Required status check test is pending")
    return payload


def handoff(queued, payload):
    with patch.object(mod, "pr_view_for_request", return_value=queued[2]):
        return mod.merge_handoff(queued[0], payload)


def test_cli_refuses_old_native_participant_before_publishing_and_retains_unknown_identity(queued, monkeypatch):
    path, request, _ = queued
    channel = path.parents[3] / "channel"
    channel.mkdir()
    context = {"schemaVersion": 1, "workspaceRoot": str(path.parents[3])}
    (channel / "start-context.json").write_text(json.dumps(context))
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(channel))
    spec = importlib.util.spec_from_file_location("task_merge_cli", Path(mod.__file__).with_name("rh-task-merge.py"))
    cli = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cli)
    args = SimpleNamespace(task=path.parent, action="handoff", request_id=request["requestId"], head=request["requiredSha"],
        base="main", generation=0, repository="example/fixture", pr=42,
        pending_refusal="Required status check test is pending", operator_message=None)
    with pytest.raises(ValueError, match="Live app lacks merge-handoff"):
        cli.submit(args)
    assert list(channel.glob("handoff-request-*")) == []
    context["mergeHandoff"] = 1
    (channel / "start-context.json").write_text(json.dumps(context))
    with patch.object(cli.time, "monotonic", side_effect=[0, 16]):
        result = cli.submit(args)
    assert result["status"] == "unknown" and len(result["submissionId"]) == 64
    published = json.loads(next(channel.glob("handoff-request-*")).read_text())
    assert published["mergeHandoff"] == 1 and "operatorMessageId" not in published
    assert published["id"] == result["submissionId"]


def test_handoff_only_provider_projection_preserves_existing_fact_queries(queued):
    with patch.object(mod, "_gh_json", return_value=queued[2]) as query:
        mod.pr_view_for_request(queued[1])
        original = query.call_args.args[0]
        mod.pr_view_for_request(queued[1], handoff=True)
        scoped = query.call_args.args[0]
    assert original[:-1] == scoped[:-1]
    assert scoped[-1] == original[-1] + ",mergeable,mergeStateStatus"
    assert "mergeable" not in original[-1]


def test_shared_v2_wire_is_explicit_and_v1_cannot_acquire_session_authority():
    import merge_delegation
    fixture = Path(__file__).parents[1] / "fixtures/exact-merge-control-v2.json"
    wire = json.loads(fixture.read_text())
    merge_delegation.validate(wire)
    for change in [dict(version=1), dict(version=3), dict(history=[{**wire["history"][0], "messageId": "a" * 64}]),
                   dict(history=[{**wire["history"][0], "session": {}}])]:
        with pytest.raises(ValueError):
            merge_delegation.validate({**wire, **change})


def test_acknowledged_handoff_survives_settlement_and_merges_once_with_base_enrollment(queued, delivery):
    result = handoff(queued, delivery)
    assert result["state"] == "granted" and result["generation"] == 1
    saved = stored(queued)
    event = saved["remoteCi"]["activeRequests"][0]["mergeDelegation"]["history"][0]
    assert event["origin"] == "task-session" and event["messageId"] is None
    assert event["session"]["submissionId"] == delivery["submissionId"]
    # Worker settlement is an independent observation, never cancel or success.
    saved["scheduler"].update(runState="failed", lastOutcome="Original worker failure")
    queued[0].write_text(json.dumps(saved))
    pr = {**queued[2], "statusCheckRollup": []}
    merged = {**pr, "state": "MERGED", "mergedAt": "2026-10-26T19:00:00Z", "mergeCommit": {"oid": "b" * 40}}
    with patch.object(mod, "pr_view_for_request", side_effect=[pr, pr, merged]), patch.object(
            mod, "gh_command", return_value=SimpleNamespace(returncode=0, stdout="", stderr="")) as merge:
        assert execute(queued)["resolved"] == 1
        merge.assert_called_once()
        assert merge.call_args.args[0][-2:] == ["--match-head-commit", "a" * 40]
    after = stored(queued)
    assert after["scheduler"] == saved["scheduler"]
    base = after["remoteCi"]["activeRequests"][0]
    assert base["kind"] == "base" and base["mergeDelegation"]["state"] == "merged"
    assert base["mergeDelegation"]["history"][0] == event


@pytest.mark.parametrize("field,value", [("repository", "foreign/repo"), ("prNumber", "43"),
    ("expectedHead", "new-head"), ("baseBranch", "release"), ("generation", "1"),
    ("taskIdentity", "1:2"), ("runId", "foreign"), ("rpcSessionId", "planning"),
    ("sessionPath", "/foreign/session.jsonl"), ("pendingRefusal", "Review required"),
    ("pendingRefusal", "Status check pending and review required")])
def test_exact_scope_or_foreground_refusal_mismatch_cannot_enqueue(queued, delivery, field, value):
    before = queued[0].read_bytes()
    with pytest.raises((RuntimeError, ValueError)):
        handoff(queued, {**delivery, field: value})
    assert queued[0].read_bytes() == before


@pytest.mark.parametrize("change", ["green", "failed", "draft", "review", "conflict", "behind", "closed"])
def test_only_pending_checks_can_delay_handoff(queued, delivery, change):
    pr = queued[2]
    if change == "green": pr["statusCheckRollup"] = []
    if change == "failed": pr["statusCheckRollup"] = [{"name": "test", "conclusion": "FAILURE", "status": "COMPLETED"}]
    if change == "draft": pr["isDraft"] = True
    if change == "review": pr["reviewDecision"] = "REVIEW_REQUIRED"
    if change == "conflict": pr["mergeable"] = "CONFLICTING"
    if change == "behind": pr["mergeStateStatus"] = "BEHIND"
    if change == "closed": pr["state"] = "CLOSED"
    before = queued[0].read_bytes()
    with pytest.raises(RuntimeError, match="only pending"):
        handoff(queued, delivery)
    assert queued[0].read_bytes() == before


@pytest.mark.parametrize("change", ["stop", "pause", "reviewPr", "qaManualSmoke", "deployRelease", "no-merge", "no-deploy", "A2"])
@pytest.mark.parametrize("after_enqueue", [False, True])
def test_current_controls_at_enqueue_and_execution(queued, delivery, change, after_enqueue):
    if after_enqueue: handoff(queued, delivery)
    data = stored(queued)
    if change in {"stop", "pause"}: data["scheduler"][change + "Requested"] = True
    elif change in {"reviewPr", "qaManualSmoke", "deployRelease"}: data["hitlGates"][change] = True
    elif change in {"no-merge", "no-deploy"}: data["forbiddenActions"] = [change]
    else: data["autonomyLevel"] = "A2"
    queued[0].write_text(json.dumps(data))
    with patch.object(mod, "gh_command") as merge:
        if after_enqueue:
            with patch.object(mod, "pr_view_for_request", return_value={**queued[2], "statusCheckRollup": []}): execute(queued)
            assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"]["executionStartedAt"] is None
        else:
            with pytest.raises(RuntimeError): handoff(queued, delivery)
        merge.assert_not_called()


@pytest.mark.parametrize("opaque", [None, [1, True], "legacy extension", {"opaque": "retained"}])
def test_deliberate_handoff_preserves_legacy_history_and_opaque_session_field(queued, delivery, opaque):
    with patch.object(mod, "pr_view_for_request", return_value=queued[2]): control(queued)
    data = stored(queued)
    old = data["remoteCi"]["activeRequests"][0]["mergeDelegation"]["history"][0]
    old["session"] = opaque
    queued[0].write_text(json.dumps(data))
    result = handoff(queued, {**delivery, "generation": "1"})
    assert result["control"]["version"] == 2
    assert result["control"]["history"][0] == old
    assert result["control"]["history"][1]["origin"] == "task-session"


def test_duplicate_revocation_and_observation_never_regrant(queued, delivery):
    handoff(queued, delivery)
    before = queued[0].read_bytes()
    with pytest.raises(RuntimeError, match="generation"):
        handoff(queued, delivery)
    assert queued[0].read_bytes() == before
    with pytest.raises(RuntimeError, match="already owned"):
        handoff(queued, {**delivery, "generation": "1", "submissionId": "d" * 64})
    assert queued[0].read_bytes() == before
    result = control(queued, "revoke", 1, origin="chat", message_id="a" * 64)
    assert result["state"] == "revoked" and result["control"]["version"] == 2
    with patch.object(mod, "pr_view_for_request", return_value=queued[2]), patch.object(mod, "gh_command") as merge:
        assert mod.observe_workspace_result(queued[0].parents[3])["delegations"] == []
        execute(queued, 2)
        merge.assert_not_called()
    with pytest.raises(RuntimeError, match="fresh live delivery session"):
        control(queued, "grant", 2)


def test_unknown_after_admission_is_reconciled_not_replayed(queued, delivery):
    handoff(queued, delivery)
    pr = {**queued[2], "statusCheckRollup": []}
    with patch.object(mod, "pr_view_for_request", return_value=pr), patch.object(mod, "gh_command", side_effect=RuntimeError("timeout after admission")) as merge:
        execute(queued)
        execute(queued)
        merge.assert_called_once()
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"]["state"] == "executing"
    merged = {**pr, "state": "MERGED", "mergedAt": "2026-10-26T19:00:00Z", "mergeCommit": {"oid": "b" * 40}}
    with patch.object(mod, "pr_view_for_request", return_value=merged), patch.object(mod, "gh_command") as merge:
        assert execute(queued)["resolved"] == 1
        merge.assert_not_called()


@pytest.mark.parametrize("change", ["stop", "revoke", "human-gate"])
def test_control_change_during_final_provider_read_prevents_effect(queued, delivery, change):
    handoff(queued, delivery)
    reads = 0
    def provider(_request):
        nonlocal reads
        reads += 1
        if reads == 2:
            if change == "revoke":
                control(queued, "revoke", 1, origin="chat", message_id="a" * 64)
            else:
                data = stored(queued)
                if change == "stop": data["scheduler"]["stopRequested"] = True
                else: data["hitlGates"]["reviewPr"] = True
                queued[0].write_text(json.dumps(data))
        return {**queued[2], "statusCheckRollup": []}
    with patch.object(mod, "pr_view_for_request", side_effect=provider), patch.object(mod, "gh_command") as merge:
        with pytest.raises(SystemExit, match="concurrently changed"):
            execute(queued)
        merge.assert_not_called()
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"]["executionStartedAt"] is None


def test_replaced_directory_cannot_execute_handoff(queued, delivery):
    handoff(queued, delivery)
    task = queued[0].parent
    old = task.with_name(task.name + "-retained")
    task.rename(old)
    task.mkdir()
    queued[0].write_bytes((old / "kanban.json").read_bytes())
    with patch.object(mod, "pr_view_for_request", return_value={**queued[2], "statusCheckRollup": []}), patch.object(mod, "gh_command") as merge:
        execute(queued)
        merge.assert_not_called()
    assert "directory identity changed" in stored(queued)["remoteCi"]["activeRequests"][0]["lastObservation"]["error"]
