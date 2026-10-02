"""Retention policy tests use injected UTC time, never filesystem age."""
import importlib.util
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

SPEC = importlib.util.spec_from_file_location(
    "task_retention_policy",
    Path(__file__).resolve().parents[2] / "runtime/agent/task_retention_policy.py",
)
policy = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(policy)
NOW = datetime(2026, 9, 21, 12, tzinfo=timezone.utc)
DONE = "## Status: ✅ Done\n"
CANCELLED = "## Status: ❌ Cancelled\n"


def metadata(at, lane="Done"):
    return {"schemaVersion": 1, "currentLane": lane,
            "transitions": [{"toLane": lane, "at": policy.iso(at)}]}


@pytest.mark.parametrize("text,lane", [(DONE, "Done"), (CANCELLED, "Cancelled")])
def test_seven_full_days_boundary(text, lane):
    data = metadata(NOW, lane)
    before, _ = policy.plan_clock(text, data, "revision", None,
                                  NOW + timedelta(days=7, microseconds=-1))
    at, _ = policy.plan_clock(text, data, "revision", None, NOW + timedelta(days=7))
    assert before["state"] == "retained"
    assert at["state"] == "eligible"


@pytest.mark.parametrize("text", [DONE, CANCELLED])
def test_unknown_history_grace_survives_restart(text):
    first, record = policy.plan_clock(text, None, "a", None, NOW)
    assert first["state"] == "retained"
    assert first["eligibleAt"] == policy.iso(NOW + timedelta(days=7))
    second, _ = policy.plan_clock(text, None, "a", dict(record), NOW + timedelta(days=7))
    assert second["state"] == "eligible"
    # A new admission revision must not inherit the old unknown terminal period.
    changed, _ = policy.plan_clock(text, None, "b", record, NOW + timedelta(days=7))
    assert changed["state"] == "retained"


@pytest.mark.parametrize("text,lane", [(DONE, "Done"), (CANCELLED, "Cancelled")])
@pytest.mark.parametrize("offset,eligible", [
    (timedelta(hours=24, microseconds=-1), False),
    (timedelta(hours=24), True),
    (timedelta(days=3), True),
])
def test_worktree_24h_boundary_is_independent_of_scratch(text, lane, offset, eligible):
    decision, _ = policy.plan_clock(text, metadata(NOW, lane), "revision", None, NOW + offset)
    assert decision["worktreeEligible"] is eligible
    assert decision["worktreeEligibleAt"] == policy.iso(NOW + timedelta(hours=24))
    assert decision["state"] == "retained"  # Scratch still uses seven days.


@pytest.mark.parametrize("text", [DONE, CANCELLED])
def test_worktree_historical_grace_restart_and_reclose(text):
    first, record = policy.plan_clock(text, None, "a", None, NOW)
    assert first["worktreeEligibleAt"] == policy.iso(NOW + timedelta(hours=24))
    resumed, record = policy.plan_clock(text, None, "a", record, NOW + timedelta(hours=24))
    assert resumed["worktreeEligible"]
    _, reopened = policy.plan_clock("## Status: 🟡 In progress\n", None, "b", record, NOW + timedelta(hours=25))
    reclosed, _ = policy.plan_clock(text, None, "c", reopened, NOW + timedelta(hours=26))
    assert not reclosed["worktreeEligible"]
    assert reclosed["worktreeEligibleAt"] == policy.iso(NOW + timedelta(hours=50))


def test_nonterminal_invalidates_clock():
    _, old = policy.plan_clock(DONE, None, "a", None, NOW)
    result, record = policy.plan_clock("## Status: 🟡 In progress\n", None, "b", old, NOW)
    assert result["state"] == "nonterminal"
    assert record["generation"] is None
    assert record["notTerminalSince"] == policy.iso(NOW)


def test_reopen_reclose_uses_new_terminal_period():
    data = metadata(NOW - timedelta(days=30))
    _, old = policy.plan_clock(DONE, data, "a", None, NOW)
    data["transitions"].extend([
        {"toLane": "Coding", "at": policy.iso(NOW - timedelta(hours=1))},
        {"toLane": "Done", "at": policy.iso(NOW)},
    ])
    result, record = policy.plan_clock(DONE, data, "b", old, NOW)
    assert result["state"] == "retained"
    assert record["generation"] != old["generation"]


@pytest.mark.parametrize("data", [
    {"schemaVersion": 99},
    {"schemaVersion": 1, "currentLane": "Coding"},
    {"schemaVersion": 1, "transitions": "bad"},
    {"schemaVersion": 1, "transitions": [None]},
    {"schemaVersion": 1, "transitions": [{"toLane": "Coding"}]},
    {"schemaVersion": 1, "transitions": [{"toLane": "Done", "at": "bad"}]},
    metadata(NOW + timedelta(seconds=1)),
    {"schemaVersion": 1, "transitions": [
        {"toLane": "Coding", "at": policy.iso(NOW)},
        {"toLane": "Done", "at": policy.iso(NOW - timedelta(hours=1))}]},
])
def test_uncertain_history_fails_closed(data):
    with pytest.raises(ValueError):
        policy.plan_clock(DONE, data, "a", None, NOW)


def test_rollback_does_not_expire_grace():
    _, record = policy.plan_clock(DONE, None, "a", None, NOW)
    with pytest.raises(ValueError, match="rollback"):
        policy.plan_clock(DONE, None, "a", record, NOW - timedelta(seconds=1))


def test_read_only_planning_does_not_change_prior_record():
    _, record = policy.plan_clock(DONE, None, "a", None, NOW)
    original = dict(record)
    policy.plan_clock(DONE, None, "a", record, NOW + timedelta(days=1))
    assert record == original
