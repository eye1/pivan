from datetime import datetime, timedelta, timezone
import json

import pytest

import task_manual_settlement
import task_retention
import task_scratch
from task_run_state import session_protects

NOW = datetime(2026, 12, 7, 12, tzinfo=timezone.utc)
DONE = "## Status: ✅ Done\n"
LIVE = "live or unresolved session/scheduler"


@pytest.mark.parametrize("checklist", [DONE, "**Status:** ❌ Cancelled\n"])
@pytest.mark.parametrize("owner", [None, "legacy-owner"])
@pytest.mark.parametrize("state,heartbeat,expected", [
    ("running", (NOW - timedelta(hours=6, seconds=1)).isoformat(), False),
    ("running", (NOW - timedelta(hours=6)).isoformat(), True),
    ("handoff-writing", (NOW + timedelta(days=1)).isoformat(), True),
    ("running", None, False),
    ("running", "not an instant", False),
    ("running", "2026-12-07T12:00:00", False),
    ("running", "2026-12-07T13:00:00+01:00", True),
    ("idle", NOW.isoformat(), False),
    ("blocked", NOW.isoformat(), False),
    ("failed", NOW.isoformat(), False),
    ("needs-operator", NOW.isoformat(), False),
])
def test_terminal_session_requires_active_state_and_fresh_heartbeat(checklist, owner, state, heartbeat, expected):
    data = {"ownerSession": owner, "scheduler": {"runState": state, "lastHeartbeat": heartbeat}}
    assert session_protects(data, checklist, now=NOW) is expected


@pytest.mark.parametrize("checklist", ["## Status: 🟡 In progress\n", "", DONE + DONE, DONE + "## Status:\n"])
@pytest.mark.parametrize("state,owner,expected", [
    ("running", None, True), ("idle", None, True), ("blocked", None, True),
    ("succeeded", "legacy-owner", True), (None, None, False), ("succeeded", None, False),
    ("stopped", None, False), ("cancelled", None, False),
])
def test_nonterminal_and_unknown_use_prior_rule(checklist, state, owner, expected):
    assert session_protects({"scheduler": {"runState": state}, "ownerSession": owner}, checklist, now=NOW) is expected


def test_closed_task_protections_keep_lock_remote_ci_and_real_controls(tmp_path):
    data = {"schemaVersion": 1, "currentLane": "Done", "ownerSession": "legacy-owner",
            "scheduler": {"runState": "running", "lastHeartbeat": "2000-01-01T00:00:00Z"}}
    board = tmp_path / "kanban.json"
    (tmp_path / "checklist.md").write_text(DONE)
    board.write_text(json.dumps(data))
    assert task_retention.protected(tmp_path, data, DONE, now=NOW) is None
    assert task_scratch.protected_reason(tmp_path) is None

    data["remoteCi"] = {"activeRequests": [{"id": "request"}]}
    board.write_text(json.dumps(data))
    assert task_retention.protected(tmp_path, data, DONE, now=NOW) == "unresolved Remote CI work"
    assert task_scratch.protected_reason(tmp_path) == "unresolved Remote CI work"
    (tmp_path / ".lock").symlink_to(tmp_path / "missing")
    assert task_retention.protected(tmp_path, data, DONE, now=NOW) == "execution lock present"
    assert task_scratch.protected_reason(tmp_path) == "execution lock present"
    (tmp_path / ".lock").unlink()

    data.pop("remoteCi")
    for flag in ("stopRequested", "pauseRequested"):
        controlled = {**data, "scheduler": {**data["scheduler"], flag: True}}
        assert task_manual_settlement.protected(tmp_path, controlled, DONE) == "unresolved Stop/Pause/return/pushback"

    data["scheduler"]["lastHeartbeat"] = datetime.now(timezone.utc).isoformat()
    board.write_text(json.dumps(data))
    assert task_retention.protected(tmp_path, data, DONE) == LIVE
    assert task_scratch.protected_reason(tmp_path) == LIVE
