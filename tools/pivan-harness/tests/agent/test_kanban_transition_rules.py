from copy import deepcopy

import pytest

from kanban_transition_rules import (
    Transition, TransitionRefusal, TransitionRequest, first_implementation_start,
    resolve_transition, select_transition, update_transition_fields,
)

LAUNCH = "2026-06-24T10:05:00Z"
ORIGINAL = "2026-06-24T08:00:00Z"
REOPENED = "2026-06-24T09:00:00Z"


def apply(metadata, phase, **fields):
    request = TransitionRequest("Continue.", "Phase evidence.", LAUNCH, phase=phase, **fields)
    target, at = resolve_transition(metadata, request, select_transition(request))
    update_transition_fields(metadata, request, target, at)
    return target


def record(lane="Coding"):
    return {
        "currentLane": lane,
        "substate": "Running",
        "scheduler": {"pauseRequested": True, "stopRequested": True},
        "hitlGates": {"qaManualSmoke": True, "reviewPr": True, "deployRelease": True},
        "ownerSession": "retained-owner",
        "targetReturnLane": "Integrate",
        "future": {"opaque": [None, 2]},
        "repositories": [],
        "guardrails": [{"label": "Smoke", "checked": False, "status": "failed"}],
        "planningSessionCostUsd": 0.012345,
        "transitions": [{"fromLane": "Intake", "toLane": "Coding", "at": LAUNCH}],
    }


@pytest.mark.parametrize("phase,expected", [
    ("implementation", Transition("Coding", "Running", "running")),
    ("coding", Transition("Coding", "Running", "running")),
    ("qa", Transition("QA", "Running", "running")),
    ("validation", Transition("QA", "Running", "running")),
    ("review-pr", Transition("Review/PR", "PR open", "running")),
    ("delivery", Transition("Review/PR", "Delivering", "running")),
])
def test_stage_presets(phase, expected):
    metadata = record()
    assert apply(metadata, phase) == expected
    assert (metadata["currentLane"], metadata["substate"], metadata["scheduler"]["runState"]) == (
        expected.lane, expected.substate, expected.run_state,
    )
    assert metadata["transitions"][-1] == {
        "at": LAUNCH, "phase": phase, "fromLane": "Coding", "toLane": expected.lane,
        "reason": "Phase evidence.",
    }
    assert metadata["planningSessionCostUsd"] == 0.012345


@pytest.mark.parametrize("lane", ["Intake", "Coding", "QA", "Review/PR", "Integrate"])
@pytest.mark.parametrize("phase,substate,run_state", [
    ("runner-merge-pending", "Runner merge pending", "running"),
    ("needs-operator", "Needs operator", "needs-operator"),
    ("ci-failed", "CI failed", "failed"),
    ("validation-failed", "Validation failed", "failed"),
    ("blocked", "Blocked", "blocked"),
    ("done", "Done evidence pending", "succeeded"),
])
def test_operational_presets_preserve_stage_controls_and_history(lane, phase, substate, run_state):
    metadata = record(lane)
    before = deepcopy(metadata)
    assert apply(metadata, phase) == Transition(lane, substate, run_state)
    assert (metadata["currentLane"], metadata["substate"], metadata["scheduler"]["runState"]) == (lane, substate, run_state)
    assert metadata["transitions"][:-1] == before["transitions"]
    entry = metadata["transitions"][-1]
    assert entry["fromLane"] == entry["toLane"] == lane
    for key in ("hitlGates", "ownerSession", "targetReturnLane", "future", "repositories", "guardrails", "planningSessionCostUsd"):
        assert metadata[key] == before[key]
    assert metadata["scheduler"]["stopRequested"] is True
    assert metadata["scheduler"]["pauseRequested"] is True
    assert "implementationStartedAt" not in metadata


@pytest.mark.parametrize("phase,expected", [
    ("runner-merge-pending", ["merge-pending", "pending", "succeeded"]),
    ("validation", ["pending", "pending", "succeeded"]),
])
def test_merge_pending_marks_only_pending_feature_requests(phase, expected):
    metadata = record()
    requests = [{"kind": "feature", "state": "pending"}, {"kind": "base", "state": "pending"},
                {"kind": "feature", "state": "succeeded"}]
    metadata["remoteCi"] = {"activeRequests": requests, "runHistory": []}
    target = apply(metadata, phase)
    assert [request["state"] for request in requests] == expected
    if phase == "runner-merge-pending":
        assert target == Transition("Coding", "Runner merge pending", "running")


@pytest.mark.parametrize("lane", ["Intake", "Coding", "QA", "Review/PR", "Done", "Cancelled"])
def test_only_finalizer_moves_a_task_into_cancelled(lane):
    metadata = record(lane)
    fields = {"lane": "Cancelled", "substate": "Cancelled", "run_state": "idle"}
    if lane == "Cancelled":
        assert apply(metadata, None, **fields).lane == "Cancelled"
    else:
        before = deepcopy(metadata)
        with pytest.raises(TransitionRefusal, match="task-finalize <task> --cancel"):
            apply(metadata, None, **fields)
        assert metadata == before


def test_same_lane_stage_preserves_independent_safeguards():
    metadata = record("QA")
    before = deepcopy(metadata)
    assert apply(metadata, "qa").lane == "QA"
    assert metadata["handoffNextAction"] == "Continue."
    for key in ("hitlGates", "guardrails"):
        assert metadata[key] == before[key]
    assert metadata["scheduler"]["stopRequested"] == before["scheduler"]["stopRequested"]


@pytest.mark.parametrize("history,expected", [
    pytest.param([], LAUNCH, id="first-launch"),
    pytest.param([{"at": ORIGINAL, "fromLane": "Intake", "toLane": "Coding"}], ORIGINAL, id="legacy-start"),
    pytest.param([
        {"at": REOPENED, "fromLane": "Done", "toLane": "Coding"},
        {"at": ORIGINAL, "fromLane": "Done", "toLane": "Done"},
        {"at": ORIGINAL, "phase": "implementation", "toLane": "Coding"},
    ], ORIGINAL, id="zero-duration-original-and-reordered-reopen"),
])
def test_first_start_survives_retry_and_non_start_updates(history, expected):
    metadata = record()
    metadata["transitions"] = list(history)
    for phase in ("implementation", "qa", "coding", "needs-operator"):
        apply(metadata, phase)
        assert metadata["implementationStartedAt"] == expected


@pytest.mark.parametrize("history,preserved", [
    pytest.param([{"at": ORIGINAL, "phase": "implementation", "toLane": "QA"}], None, id="inconsistent-stage"),
    pytest.param([{"at": "2026-06-24T10:06:00Z", "phase": "implementation", "toLane": "Coding"}], None,
                 id="future-legacy-start"),
    pytest.param([], "2026-06-24T10:06:00Z", id="future-preserved-start"),
])
def test_first_start_refuses_contradictory_evidence(history, preserved):
    with pytest.raises(TransitionRefusal):
        first_implementation_start({"transitions": history, "implementationStartedAt": preserved}, LAUNCH)
