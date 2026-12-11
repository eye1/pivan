from datetime import datetime, timedelta, timezone

import pytest

import task_retention_policy as policy


@pytest.mark.parametrize("field", ["worktreeSeconds", "disposableScratchSeconds", "evidenceScratchSeconds",
                                   "originBranchSeconds", "systemTempSeconds"])
@pytest.mark.parametrize("value", [True, False, 0, -3600, 1, 3600.0, "3600", None, 315363600])
def test_invalid_policy_boundary(field, value):
    with pytest.raises(ValueError):
        policy.Policy(**{field: value})

NOW = datetime(2026, 9, 21, 12, tzinfo=timezone.utc)
DONE = "## Status: ✅ Done\n"
CANCELLED = "## Status: ❌ Cancelled\n"


@pytest.mark.parametrize("text", [DONE, CANCELLED])
def test_seven_full_days_boundary_from_current_closure(text):
    checklist = text + f"**Closed at:** {policy.iso(NOW)}\n"
    before = policy.plan_scratch(checklist, None, None, NOW + timedelta(days=7, microseconds=-1))
    at = policy.plan_scratch(checklist, None, None, NOW + timedelta(days=7))
    assert before["state"] == "retained"
    assert at["state"] == "eligible"


@pytest.mark.parametrize("data", [
    {"schemaVersion": 99},
    {"schemaVersion": 1, "currentLane": "Coding"},
    {"schemaVersion": 1, "transitions": "bad"},
    {"schemaVersion": 1, "transitions": [None]},
    {"schemaVersion": 1, "transitions": [{"toLane": "Coding"}]},
    {"schemaVersion": 1, "transitions": [{"toLane": "Done", "at": "bad"}]},
    {"schemaVersion": 1, "transitions": [
        {"toLane": "Coding", "at": policy.iso(NOW)},
        {"toLane": "Done", "at": policy.iso(NOW - timedelta(hours=1))}]},
])
def test_uncertain_manual_terminal_history_fails_closed(data):
    with pytest.raises(ValueError):
        policy.terminal_generation(DONE, data, "revision")
