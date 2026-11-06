"""Task eligibility, independent event chronology and truthful saved N/A."""
import copy
import json
import subprocess

import pytest
import branch_health as health
from branch_health_provider import Provider
from branch_health_store import Store
from test_branch_health import Github, NOW, REPO, SHA, enroll, observe, reference, row, run, workspace


def test_exact_72h_union_reopen_removed_reference_and_no_provider_when_inactive(workspace):
    task = reference(workspace, state="✅ Done", closed="2026-11-02T21:00:00+01:00")
    github = Github()
    snapshot = observe(workspace, github)
    assert snapshot["repositories"][0]["eligibility"]["state"] == "inactive"
    assert github.calls == []  # Exactly 72 elapsed hours, not calendar/mtime.
    open_task = reference(workspace, number=2)
    assert row(observe(workspace, github))["state"] == "passed"
    (open_task / "kanban.json").write_text('{"repositories": []}')
    github.calls.clear()
    assert observe(workspace, github)["summary"]["activeRepositories"] == 0 and not github.calls
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    assert observe(workspace, github)["summary"]["activeRepositories"] == 1


@pytest.mark.parametrize("closed", ["bad", "2026-11-05", "2026-11-06T00:00:00Z"])
def test_invalid_or_absent_closed_date_is_not_a_candidate(workspace, closed):
    reference(workspace, state="✅ Done", closed=closed)
    github = Github()
    result = observe(workspace, github)
    assert not github.calls and result["diagnostics"]
    assert result["summary"]["activeRepositories"] == 0


@pytest.mark.parametrize("state", ["🟡 Not started", "🔴 Blocked", "🔵 Proposed", "🟡 In progress"])
def test_canonical_open_observation_never_mutates_pause_stop_or_task(workspace, state):
    task = reference(workspace, state=state)
    path = task / "kanban.json"
    metadata = json.loads(path.read_text())
    metadata["scheduler"] = {"stopRequested": True, "pauseRequested": True, "runState": "failed"}
    path.write_text(json.dumps(metadata))
    original = {file.name: file.read_bytes() for file in task.iterdir()}
    assert observe(workspace, Github())["summary"]["activeRepositories"] == 1
    assert original == {file.name: file.read_bytes() for file in task.iterdir()}


def test_expiry_retains_original_failure_error_and_frozen_finite_result_without_reads(workspace):
    task = reference(workspace)
    health.register(workspace, REPO, {"taskPath": str(task), "pr": 1,
        "prUrl": f"https://github.com/{REPO}/pull/1", "base": "main", "kind": "delivery"})
    github = Github()
    github.runs = [run(conclusion="failure")]
    first = observe(workspace, github)
    failure, result = copy.deepcopy(row(first)["failures"]), copy.deepcopy(first["tasks"][0]["result"])
    github.error = "HTTP 404 does not prove deletion"
    unavailable = observe(workspace, github)
    assert unavailable["summary"]["unavailable"] > 0
    (task / "checklist.md").write_text("## Status: ✅ Done\n**Closed at:** 2026-11-01T00:00:00Z\n")
    github.calls.clear()
    expired = observe(workspace, github)
    assert not github.calls and expired["summary"]["unavailable"] == 0
    assert expired["summary"]["attention"] == 0 and expired["summary"]["retained"] == 1
    assert row(expired)["failures"] == failure and expired["tasks"][0]["result"] == result
    assert row(expired)["checkedAt"] == row(first)["checkedAt"]
    assert observe(workspace, github)["summary"]["retained"] == 1


def test_unassociated_enrollment_and_pending_attribution_cannot_bypass_selection(workspace):
    health.register(workspace, REPO, {"taskPath": "missing-task", "pr": 1,
        "prUrl": f"https://github.com/{REPO}/pull/1", "base": "main", "kind": "delivery"})
    github = Github()
    result = observe(workspace, github)
    assert github.calls == [] and result["tasks"][0]["result"] is None


def event(event="schedule", number=20, pr=None, **kwargs):
    result = dict(run(number=number, **kwargs), event=event)
    if pr:
        result["pull_requests"] = [{"number": pr, "url": f"https://api.github.com/repos/{REPO}/pulls/{pr}"}]
    return result


def contexts(snapshot):
    return list(snapshot["repositories"][0]["contexts"].values())


def test_schedule_manual_pr_target_and_feature_scopes_do_not_borrow_recovery(workspace):
    enroll(workspace)
    github = Github()
    github.runs += [event(conclusion="failure"), event("workflow_dispatch", 21),
                    event("pull_request", 22, 7, branch="feature", conclusion="failure"),
                    event("pull_request_target", 23, 7, branch="main", conclusion="failure"),
                    run(number=24, branch="feature", conclusion="failure")]
    first = observe(workspace, github)
    assert row(first)["state"] == "passed"
    assert len(contexts(first)) == 2 and first["summary"]["attention"] == 1
    assert all(item["context"]["event"] in {"schedule", "workflow_dispatch"} for item in contexts(first))
    github.runs = [run(), event("workflow_dispatch", 25, attempt=2, created="2026-11-05T19:10:00Z")]
    second = observe(workspace, github)
    assert sum(bool(item["failures"]) for item in contexts(second)) == 1
    # A genuinely later schedule result recovers only that context.
    github.runs += [event(number=26, created="2026-11-05T19:15:00Z")]
    recovered = observe(workspace, github)
    schedule = next(item for item in contexts(recovered) if item["context"]["event"] == "schedule")
    assert not schedule["failures"] and schedule["history"]
    assert recovered["summary"]["attention"] == 0


def test_event_same_attempt_stale_run_partial_and_ambiguous_pr_remain_adverse_or_unavailable(workspace):
    enroll(workspace)
    github = Github()
    github.runs += [event(conclusion="failure", attempt=2)]
    failed = observe(workspace, github)
    assert contexts(failed)[0]["failures"]
    github.runs[-1] = event(attempt=2)  # Mutating same attempt is not recovery.
    assert contexts(observe(workspace, github))[0]["failures"]
    github.runs[-1] = event(attempt=1)
    stale = contexts(observe(workspace, github))[0]
    assert stale["state"] == "unavailable" and stale["failures"]
    github.runs[-1] = event("pull_request", 30)  # No provable PR binding.
    unknown = observe(workspace, github)
    assert unknown["repositories"][0]["eventError"] is None
    assert all(item["context"]["event"] != "pull_request" for item in contexts(unknown))
    assert contexts(unknown)[0]["failures"]  # Exclusion does not recover the real schedule failure.


def test_failed_event_detail_attempt_preserves_last_known_time_and_new_adverse_manifest(workspace):
    enroll(workspace)
    github = Github()
    github.runs += [event()]
    checked = contexts(observe(workspace, github))[0]["checkedAt"]
    github.runs[-1] = event(conclusion="failure", attempt=2)
    def unavailable(endpoint):
        if "/actions/runs/20/attempts/2/jobs" in endpoint:
            raise ValueError("partial job evidence")
        return github(endpoint)
    result = health.observe(workspace, provider=Provider(unavailable), now="2026-11-05T20:01:00Z")
    scoped = contexts(result)[0]
    assert scoped["checkedAt"] == checked and scoped["attemptedAt"] != checked
    assert scoped["failures"] and scoped["state"] == "unavailable"


def test_recent_adverse_manifest_survives_newer_pending_first_discovery(workspace):
    enroll(workspace)
    github = Github()
    github.runs += [event(conclusion="failure"), event(number=21, conclusion=None, created="2026-11-05T19:10:00Z")]
    scoped = contexts(observe(workspace, github))[0]
    assert scoped["failures"] and scoped["recoveryPending"] and scoped["state"] == "pending"


def test_event_pages_continue_fairly_without_evicting_adverse_and_recover_outside_window(workspace):
    from urllib.parse import parse_qs, urlsplit
    enroll(workspace)
    github = Github()
    github.branches["release/foo"] = SHA
    github.runs += [event(number=1000 + number, workflow=1000 + number, branch="release/foo",
                   conclusion="failure" if number == 200 else "success") for number in range(201)]
    def paged(endpoint):
        if "/actions/runs?" in endpoint:
            query = parse_qs(urlsplit(endpoint).query)
            page = int(query["page"][0])
            rows = [item for item in github.runs if all(item.get(key) == query[field][0]
                    for key, field in (("head_branch", "branch"), ("event", "event"), ("head_sha", "head_sha")) if field in query)]
            return {"total_count": len(rows), "workflow_runs": rows[(page-1)*100:page*100]}
        return github(endpoint)
    health.observe(workspace, provider=Provider(paged), now=NOW)  # Main schedule/manual first.
    health.observe(workspace, provider=Provider(paged), now=NOW)  # Fair other-event opportunity.
    partial = health.observe(workspace, provider=Provider(paged), now=NOW)
    assert "continuing" in partial["repositories"][0]["eventError"]
    second = health.observe(workspace, provider=Provider(paged), now=NOW)
    assert any(scoped["failures"] for scoped in contexts(second))
    github.runs[-1] = event(number=2000, workflow=1200, branch="release/foo", created="2026-11-06T00:00:00Z")
    def no_recent(endpoint):
        if "/actions/runs?" in endpoint and "created=" in endpoint:
            return {"total_count": 0, "workflow_runs": []}
        return github(endpoint)
    recovered = health.observe(workspace, provider=Provider(no_recent), now="2026-11-20T00:00:00Z")
    target = next(scoped for scoped in contexts(recovered) if scoped["context"]["workflowId"] == 1200)
    assert not target["failures"] and target["history"]


def test_incomplete_task_read_retains_last_good_view_and_another_open_reference_keeps_union(workspace):
    task = reference(workspace)
    observe(workspace, Github())
    (task / "kanban.json").write_text("invalid")
    github = Github()
    unknown = observe(workspace, github)
    assert unknown["repositories"][0]["eligibility"]["state"] == "unknown" and github.calls == []
    reference(workspace, number=2)
    assert observe(workspace, github)["summary"]["activeRepositories"] == 1


def test_validated_v1_upgrade_preserves_actual_failure_bytes_in_state(workspace):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion="failure")]
    observe(workspace, github)
    store = Store(workspace)
    value = store.load()
    original = copy.deepcopy(value["repositories"][REPO]["branches"])
    value["schemaVersion"] = 1
    path = store.git / "pivan-branch-health/state.json"
    path.write_text(json.dumps(value))
    snapshot = observe(workspace, github)
    assert snapshot["schemaVersion"] == 2 and store.load()["repositories"][REPO]["branches"] == original


def save_no_ci(workspace, task):
    from saved_ci_fixtures import record, catalog
    value = record(hosted=False, checks=[])
    value["repository"] = REPO
    (task.parent / "repos.md").write_text(catalog(value))
    for args in (("symbolic-ref", "HEAD", "refs/heads/main"), ("add", "."),
                 ("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "reviewed no CI")):
        subprocess.run(["git", "-C", str(workspace), *args], check=True, capture_output=True)


def test_exact_committed_no_ci_is_neutral_and_live_runs_or_dirty_catalog_refuse(workspace):
    task = reference(workspace)
    save_no_ci(workspace, task)
    github = Github()
    github.runs = []
    result = observe(workspace, github)
    assert row(result)["state"] == "not-configured" and result["summary"]["notConfigured"] == 1
    assert not row(result)["outcomes"]
    github.runs = [run(conclusion="failure")]
    contradiction = observe(workspace, github)
    assert row(contradiction)["state"] == "unavailable" and "contradicts" in row(contradiction)["error"]
    github.runs = []
    (task.parent / "repos.md").write_text("# unreviewed no CI")
    dirty = observe(workspace, github)
    assert row(dirty)["state"] != "not-configured"


@pytest.mark.parametrize("kind", ["check", "status", "unavailable"])
def test_no_ci_cannot_mask_non_actions_checks_statuses_or_provider_refusal(workspace, kind):
    task = reference(workspace)
    save_no_ci(workspace, task)
    github = Github()
    github.runs = []
    def contradiction(endpoint):
        if "/check-runs?" in endpoint:
            if kind == "unavailable":
                raise ValueError("HTTP 403 is not no-CI proof")
            if kind == "check":
                return {"total_count": 1, "check_runs": [{"id": 1, "conclusion": "failure"}]}
        if kind == "status" and "/statuses?" in endpoint:
            return [{"id": 1, "state": "failure"}]
        return github(endpoint)
    result = health.observe(workspace, provider=Provider(contradiction), now=NOW)
    assert row(result)["state"] == "unavailable" and result["summary"]["notConfigured"] == 0


def test_no_runs_unknown_setup_is_not_na_and_recent_closure_keeps_selection(workspace):
    reference(workspace, state="❌ Cancelled", closed="2026-11-02T20:00:01Z")
    github = Github()
    github.runs = []
    result = observe(workspace, github)
    assert result["summary"]["activeRepositories"] == 1 and row(result)["state"] == "pending"
    assert result["summary"]["notConfigured"] == 0
