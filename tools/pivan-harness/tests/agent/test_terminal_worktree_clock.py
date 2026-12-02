from datetime import timedelta

import pytest

from test_task_retention_policy import policy, NOW, DONE, CANCELLED
from test_task_retention import retention


def dated(text, at=NOW):
    return text + "**Closed at:** " + policy.iso(at) + "\n"


@pytest.mark.parametrize("text", [DONE, CANCELLED])
@pytest.mark.parametrize("seconds,eligible", [(21599, False), (21600, True), (21601, True)])
def test_six_full_hours(text, seconds, eligible):
    decision, record = policy.plan_worktree(dated(text), NOW + timedelta(seconds=seconds))
    assert (decision["state"] == "eligible") is eligible
    assert record["clockAt"] == policy.iso(NOW)
    assert decision["eligibleAt"] == policy.iso(NOW + timedelta(hours=6))


def test_owner_reclose_replaces_date_and_preserves_different_resource_thresholds():
    prior, _ = policy.plan_worktree(dated(DONE, NOW - timedelta(days=30)), NOW)
    assert prior["state"] == "eligible"
    result, _ = policy.plan_worktree("## Status: 🟡 In progress\n", NOW)
    assert result["state"] == "nonterminal"
    new = dated(DONE)
    result, _ = policy.plan_worktree(new, NOW + timedelta(hours=6))
    scratch = policy.plan_scratch(new, None, None, NOW + timedelta(hours=6))
    assert result["state"] == "eligible" and scratch["state"] == "retained"
    assert scratch["eligibleAt"] == policy.iso(NOW + timedelta(days=7))
    disposable = policy.plan_scratch(new, None, None, NOW + timedelta(hours=6), category="disposable")
    assert disposable["state"] == "eligible"


@pytest.mark.parametrize("state", ["failed", "skipped", "retained", "eligible"])
def test_helper_deadlines_failures_and_skips_do_not_accelerate_hourly(state):
    result = retention.report("fixture", [{"state": state, "eligibleAt": policy.iso(NOW + timedelta(seconds=1))}], NOW, True)
    assert result["nextSweepSeconds"] == 3600
