from copy import deepcopy
import json

import pytest

import task_completion_policy as rules
from task_scratch import ACTIVE_DISPATCHER_STATES


AT = "2026-01-10T12:00:00Z"
MOVED = {"at": "2026-01-10T13:00:00Z", "toLane": "Coding"}
CLOSED = {"at": AT, "toLane": "Done", "reason": "finalize helper — task closed"}


@pytest.mark.parametrize("text,expected", [
    pytest.param(None, (False, None, None), id="absent"),
    pytest.param("## Status: 🟡 In progress\nTask completion accepted by earlier.\n", (False, None, None), id="reopened"),
    pytest.param("**Status:** ✅ Done\n", (True, "prior lifecycle (attribution unavailable)", None), id="legacy-done"),
    pytest.param("## Status: ✅ Done\nTask completion accepted by first.\nTask completion accepted by tester. Judgment: retained\n",
                 (True, "tester", "retained"), id="last-attribution"),
])
def test_prior_completion(text, expected):
    assert rules.prior_completion(text.encode() if text else None) == expected


@pytest.mark.parametrize("source,cancel,closed", [
    pytest.param("## Status: 🟡 In progress\n", False, "## Status: ✅ Done\n", id="heading"),
    pytest.param("**Status:** 🟡 In progress\n", False, "**Status:** ✅ Done\n", id="legacy"),
    pytest.param("## Status: 🟡 In progress\n", True, "## Status: ❌ Cancelled\n", id="cancel"),
    pytest.param("## Status: ✅ Done\n", True, None, id="no-cancel-done"),
    pytest.param("## Status: ❌ Cancelled\n", False, None, id="no-complete-cancelled"),
    pytest.param("# Unsupported\n", False, None, id="missing-status"),
])
def test_checklist_status(source, cancel, closed):
    if closed is None:
        with pytest.raises(rules.FinalizeError):
            rules.checklist_terminal_status(source, "checklist.md", cancel=cancel)
    else:
        assert rules.checklist_terminal_status(source, "checklist.md", cancel=cancel) == closed


@pytest.mark.parametrize("suffix,spacing", [
    pytest.param("\n", "\n## Notes\n\n", id="newline"),
    pytest.param("", "\n\n## Notes\n\n", id="no-final-newline"),
    pytest.param("\n\n## Outputs\n\n- [x] fixture output\n", "\n## Notes\n\n", id="after-outputs"),
    pytest.param("\n\n## Notes\n", "\n", id="existing-empty-notes"),
    pytest.param("\n\n## Notes\nExisting notes.  \n\n", "\n", id="existing-notes-bytes"),
    pytest.param("\n\n## Notes\nExisting notes without final newline", "\n\n", id="existing-notes-no-newline"),
])
@pytest.mark.parametrize("judgment,normalized", [(None, ""), ("Accepted   despite\n  pending work", " Judgment: Accepted despite pending work")])
def test_attribution_preserves_notes_bytes_and_placement(suffix, spacing, judgment, normalized):
    original = "## Status: 🟡 In progress\n\n### Phase 1 — Fixture" + suffix
    closed = rules.checklist_terminal_status(original, "checklist.md")
    stamped = rules.checklist_attribution(original, closed, "tester", judgment)
    assert stamped == f"{closed}{spacing}Task completion accepted by tester.{normalized}\n"
    assert stamped.count("## Notes\n") == 1
    assert rules.checklist_attribution(stamped, stamped, "different", "different") == stamped


@pytest.mark.parametrize("lane,events,authoritative,recorded", [
    pytest.param("Coding", [], None, False, id="first-close"),
    pytest.param("Done", [], None, False, id="legacy-no-closure-clock"),
    pytest.param("Done", [CLOSED], None, True, id="already-closed"),
    pytest.param("Done", [CLOSED, MOVED], None, False, id="newer-non-close"),
    pytest.param("Done", [MOVED, CLOSED], None, False, id="timestamp-beats-list-order"),
    pytest.param("Done", [CLOSED, {"at": "n/a", "toLane": "QA"}], None, False, id="later-undated-non-close"),
    pytest.param("Done", [CLOSED, MOVED], AT, True, id="projected-exact-closure-wins"),
    pytest.param("Done", [CLOSED], MOVED["at"], False, id="different-closure"),
])
def test_kanban_close_idempotence(lane, events, authoritative, recorded):
    metadata = {"currentLane": lane, "transitions": events}
    assert rules.kanban_close_recorded(metadata, authoritative) is recorded


@pytest.mark.parametrize("worker", ["queued", "preflight", "starting", "running", "pausing", "stopping", "handoff-writing"])
@pytest.mark.parametrize("already_done", [False, True])
def test_active_worker_settlement_retains_one_observation(worker, already_done):
    original = {"runState": worker, "lastOutcome": "Original worker observation", "extra": {"kept": True}}
    retained = {"field": "scheduler", "value": original,
                "reason": "Active worker observation retained at task closure; not a worker outcome."}
    before = {"currentLane": "Done" if already_done else "Review/PR",
              "scheduler": original, "ownerSession": "legacy-owner", "handoffEvidence": "pending",
              "transitions": [CLOSED] if already_done else [],
              "historicalExecutionEvidence": [retained] if already_done else []}
    note = rules.close_evidence_note("tester", "  Accepted\n judgment  ")
    now = None if rules.kanban_close_recorded(before, AT) else AT
    rendered = rules.apply_kanban_close(deepcopy(before), note, now, ACTIVE_DISPATCHER_STATES)
    after = json.loads(rendered)
    assert after["scheduler"] == {**original, "runState": "idle"}
    assert after["ownerSession"] is None
    assert after["historicalExecutionEvidence"] == [retained]
    if not already_done:
        assert after["handoffEvidence"] == (
            "Task completion accepted by tester; independent worker, validation and delivery observations are unchanged.; "
            "Judgment: Accepted judgment")
    assert rules.close_delta_only(before, after, ACTIVE_DISPATCHER_STATES)
    assert not rules.close_delta_only(before, {**after, "ownerSession": "different-owner"}, ACTIVE_DISPATCHER_STATES)
    assert not rules.close_delta_only(before, {**after, "scheduler": {**after["scheduler"], "stopRequested": True}}, ACTIVE_DISPATCHER_STATES)
    assert rules.kanban_close_recorded(after, AT)
    assert rules.apply_kanban_close(after, note, None, ACTIVE_DISPATCHER_STATES) == rendered


@pytest.mark.parametrize("worker", ["idle", "succeeded", "failed", "blocked", "needs-operator", "timeout", "cancelled", None, "no-scheduler"])
def test_non_active_worker_observations_unchanged(worker):
    before = {"ownerSession": "legacy-owner", "historicalExecutionEvidence": []}
    if worker != "no-scheduler":
        before["scheduler"] = {"runState": worker, "lastOutcome": "Original worker observation"}
    after = deepcopy(before)
    rules.settle_kanban_run(after, ACTIVE_DISPATCHER_STATES)
    assert after == {**before, "ownerSession": None}


@pytest.mark.parametrize("fault,expected", [
    (None, "remote-ci-operation.lock"), ("control", "remote-ci-control.lock"),
    ("status", None), ("stderr", None), ("path", None), ("lock", None),
    ("malformed", None), ("extra", None), ("provider", None),
])
def test_exact_busy_enrollment_diagnostic(fault, expected):
    path = "/fixture/task/kanban.json"
    diagnostic = {"outcome": "busy", "reason": "remote-ci-lock-held", "kanban": path,
                  "lock": "remote-ci-control.lock" if fault == "control" else "remote-ci-operation.lock"}
    if fault == "path":
        diagnostic["kanban"] = "/other/task/kanban.json"
    elif fault == "lock":
        diagnostic["lock"] = []
    elif fault == "extra":
        diagnostic["error"] = "failed independent guard"
    payload = rules.busy_enrollment_payload(
        1 if fault == "status" else 2,
        {"malformed": "malformed", "provider": "provider failed"}.get(fault, json.dumps(diagnostic)),
        "permission denied" if fault == "stderr" else "",
    )
    assert (rules.busy_enrollment_lock(payload, path) if isinstance(payload, dict) else None) == expected


@pytest.mark.parametrize("metadata,merged", [
    ({"state": "OPEN"}, False), ({"merged": "true"}, False), ({"merged": True}, True),
    ({"mergedAt": AT}, True), ({"mergeCommit": {"oid": "a" * 40}}, True),
    ([{}, None, {"state": "merged"}], True), ([], False),
])
def test_merged_pr_metadata(metadata, merged):
    assert rules.pr_metadata_has_merged_pr(metadata) is merged


@pytest.mark.parametrize("status,other,expected,changed", [
    ("🔴 Blocked", "", "🟡 Not started", True), ("🔴 Blocked", "Blocked by: E9998/T0998 — other\r\n", "🔴 Blocked", False),
    ("✅ Done", "", "✅ Done", False), ("❌ Cancelled", "", "❌ Cancelled", False),
    ("🟡 In progress", "", "🟡 In progress", False),
])
def test_remove_only_matching_canonical_blocker_lines(status, other, expected, changed):
    historical = "\r\n## Notes\r\n\r\nHistorical E9999/T0999 remains."
    before = f"## Status: {status}\r\nBlocked by: E9999/T0999 — prerequisite\r\n{other}{historical}"
    text = f"## Status: {expected}\r\n{other}{historical}"
    assert rules.without_completed_blockers(before, "E9999/T0999") == (text, 1, bool(other), changed)
    assert rules.without_completed_blockers(text, "E9999/T0999") is None
