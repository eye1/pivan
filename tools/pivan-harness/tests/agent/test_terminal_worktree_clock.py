"""Six-hour terminal policy; physical creation and CI are not clock inputs."""
from datetime import timedelta

import pytest

from test_task_retention_policy import policy, NOW, DONE, CANCELLED, metadata
from test_task_retention import retention


@pytest.mark.parametrize("text,lane", [(DONE, "Done"), (CANCELLED, "Cancelled")])
@pytest.mark.parametrize("seconds,eligible", [(21599, False), (21600, True), (21601, True)])
def test_six_full_hours(text, lane, seconds, eligible):
    decision, record = policy.plan_worktree(text, metadata(NOW, lane), "revision", None,
                                           NOW + timedelta(seconds=seconds))
    assert (decision["state"] == "eligible") is eligible
    assert record["clockAt"] == policy.iso(NOW)
    assert decision["eligibleAt"] == policy.iso(NOW + timedelta(hours=6))


def test_proven_same_closure_keeps_legacy_terminal_clock_without_hiding_rollback():
    data = metadata(NOW)
    _, record = policy.plan_worktree(DONE, data, "old activity-bound revision", None, NOW)
    decision, migrated = policy.plan_worktree(DONE, data, "fresh semantic closure", record, NOW + timedelta(hours=6))
    assert decision["state"] == "eligible"
    assert migrated["clockAt"] == policy.iso(NOW)
    with pytest.raises(ValueError, match="rollback"):
        policy.plan_worktree(DONE, data, "another semantic revision", migrated, NOW + timedelta(hours=5))


def test_unknown_terminal_grace_and_restart_generation():
    decision, record = policy.plan_worktree(DONE, None, "a", None, NOW)
    assert decision["eligibleAt"] == policy.iso(NOW + timedelta(hours=6))
    at, _ = policy.plan_worktree(DONE, None, "a", dict(record), NOW + timedelta(hours=6))
    assert at["state"] == "eligible"
    changed, _ = policy.plan_worktree(DONE, None, "b", record, NOW + timedelta(hours=6))
    assert changed["state"] == "retained"
    with pytest.raises(ValueError, match="rollback"):
        policy.plan_worktree(DONE, None, "a", record, NOW - timedelta(seconds=1))


def test_reopen_reclose_resets_worktree_not_scratch_duration():
    data = metadata(NOW - timedelta(days=30))
    _, old = policy.plan_worktree(DONE, data, "a", None, NOW)
    result, tombstone = policy.plan_worktree("## Status: 🟡 In progress\n", None, "b", old, NOW)
    assert result["state"] == "nonterminal"
    data["transitions"].append({"toLane": "Done", "at": policy.iso(NOW + timedelta(seconds=1))})
    result, _ = policy.plan_worktree(DONE, data, "c", tombstone, NOW + timedelta(seconds=1))
    assert result["state"] == "retained"
    scratch, _ = policy.plan_clock(DONE, metadata(NOW), "d", None, NOW + timedelta(hours=6))
    assert scratch["state"] == "retained"
    assert scratch["eligibleAt"] == policy.iso(NOW + timedelta(days=7))


@pytest.mark.parametrize("state", ["failed", "skipped", "retained", "eligible"])
def test_helper_deadlines_failures_and_skips_do_not_accelerate_hourly(state):
    result = retention.report("fixture", [{"state": state, "eligibleAt": policy.iso(NOW + timedelta(seconds=1))}], NOW, True)
    assert result["nextSweepSeconds"] == 3600
