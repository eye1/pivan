"""Six-hour current closed-at policy; legacy observations never supply age."""
from datetime import timedelta

import pytest

from test_task_retention_policy import policy, NOW, DONE, CANCELLED
from test_task_retention import retention


def dated(text, at=NOW):
    return text + "**Closed at:** " + policy.iso(at) + "\n"


@pytest.mark.parametrize("text", [DONE, CANCELLED])
@pytest.mark.parametrize("seconds,eligible", [(21599, False), (21600, True), (21601, True)])
def test_six_full_hours(text, seconds, eligible):
    decision, record = policy.plan_worktree(dated(text), None, "irrelevant revision", None, NOW + timedelta(seconds=seconds))
    assert (decision["state"] == "eligible") is eligible
    assert record["clockAt"] == policy.iso(NOW)
    assert decision["eligibleAt"] == policy.iso(NOW + timedelta(hours=6))


def test_legacy_clock_cannot_authorize_missing_date_or_renew_current_date():
    text = dated(DONE)
    _, previous = policy.plan_worktree(text, None, "old", None, NOW)
    with pytest.raises(ValueError, match="Closed at"):
        policy.plan_worktree(DONE, None, "new", previous, NOW + timedelta(days=90))
    decision, record = policy.plan_worktree(text, None, "new", previous, NOW + timedelta(hours=6))
    assert decision["state"] == "eligible" and record["clockAt"] == policy.iso(NOW)
    # Observation rollback is not a second clock; compare actual current date.
    decision, _ = policy.plan_worktree(text, None, "new", record, NOW + timedelta(hours=5))
    assert decision["state"] == "retained"


def test_owner_reclose_replaces_date_and_preserves_different_resource_thresholds():
    _, previous = policy.plan_worktree(dated(DONE, NOW - timedelta(days=30)), None, None, None, NOW)
    result, tombstone = policy.plan_worktree("## Status: 🟡 In progress\n", None, None, previous, NOW)
    assert result["state"] == "nonterminal"
    new = dated(DONE)
    result, _ = policy.plan_worktree(new, None, None, tombstone, NOW + timedelta(hours=6))
    scratch = policy.plan_scratch(new, None, None, NOW + timedelta(hours=6))
    assert result["state"] == "eligible" and scratch["state"] == "retained"
    assert scratch["eligibleAt"] == policy.iso(NOW + timedelta(days=7))
    disposable = policy.plan_scratch(new, None, None, NOW + timedelta(hours=6), category="disposable")
    assert disposable["state"] == "eligible"


@pytest.mark.parametrize("state", ["failed", "skipped", "retained", "eligible"])
def test_helper_deadlines_failures_and_skips_do_not_accelerate_hourly(state):
    result = retention.report("fixture", [{"state": state, "eligibleAt": policy.iso(NOW + timedelta(seconds=1))}], NOW, True)
    assert result["nextSweepSeconds"] == 3600
