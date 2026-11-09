"""Historical reuse needs exact durable payloads, not a recovered disposition."""
import copy

import pytest

from test_branch_health import Github, NOW, REPO, enroll, row, run, workspace
from test_branch_health_monitor import check
from test_branch_health_reuse import terminal
from branch_health_store import Store
from branch_health_provider import Provider
from branch_health_monitor import MonitoringMetadata

OLD = "b" * 40


def historical(*, recovered=True):
    github = terminal(Github())
    github.runs.append(dict(run(sha=OLD, number=9, conclusion="failure",
                                workflow=2 if recovered else 3,
                                created="2026-11-05T18:00:00Z"),
                            updated_at="2026-11-05T18:05:00Z"))
    return github


def historical_details(calls, number=9):
    # Discovery and ancestry are deliberately counted independently below.
    return [call for call in calls if f"/actions/runs/{number}" in call
            or "/actions/workflows/" in call and "/runs?" not in call]


@pytest.mark.parametrize("recovered", [True, False])
def test_historical_warm_helpers_reuse_exact_persisted_payload(workspace, recovered):
    enroll(workspace)
    github = historical(recovered=recovered)
    first = check(workspace, github)
    assert historical_details(github.calls)
    assert bool(row(first)["failures"]) is not recovered
    if recovered:
        assert any(item.get("disposition") == "recovered" and item["runId"] == 9
                   for item in row(first)["history"])
    for now in ["2026-11-05T20:03:00Z", "2026-11-05T20:06:00Z", "2026-11-05T20:09:00Z"]:
        github.calls.clear()
        result = check(workspace, github, now)
        assert bool(row(result)["failures"]) is not recovered
        assert row(result)["history"] == row(first)["history"]
        assert row(result)["checkedAt"] == now
        assert historical_details(github.calls) == []
        assert sum("/actions/runs?" in call and "event=push" in call for call in github.calls) == 2
        assert sum("/actions/runs?" in call and "event=push" not in call for call in github.calls) == 2
        assert any("/compare/" in call for call in github.calls)
        assert Store(workspace).load()["repositories"][REPO]["monitorMetadata"]


@pytest.mark.parametrize("damage", ["payload", "missing", "digest", "metadata", "expiry", "refresh"])
@pytest.mark.parametrize("recovered", [True, False])
def test_missing_or_unverified_historical_payload_reacquires(workspace, damage, recovered):
    enroll(workspace)
    github = historical(recovered=recovered)
    first = check(workspace, github)
    def corrupt(value):
        repo = value["repositories"][REPO]
        branch = repo["branches"]["main"]
        if damage in {"payload", "missing"}:
            if recovered:
                if damage == "missing":
                    branch["history"].clear()
                else:
                    branch["history"][0]["checks"][0]["name"] = "poisoned"
            elif damage == "missing":
                branch["failures"].clear()
            else:
                branch["failures"]["workflow:3"]["checks"][0]["name"] = "poisoned"
        elif damage == "digest":
            from branch_health_monitor import digest
            metadata = repo["monitorMetadata"]
            metadata["runs"]["9"]["outcome"] = "0" * 64
            metadata["integrity"] = digest({key: item for key, item in metadata.items() if key != "integrity"})
        elif damage == "metadata":
            repo["monitorMetadata"]["integrity"] = "0" * 64
    Store(workspace).update(corrupt)
    github.calls.clear()
    result = check(workspace, github, "2026-11-05T20:30:00Z" if damage == "expiry" else NOW,
                   refresh_metadata=damage == "refresh")
    assert any("/runs/9/attempts/1/jobs?" in call for call in github.calls)
    assert bool(row(result)["failures"]) is not recovered
    assert row(result)["revision"] == row(first)["revision"]


@pytest.mark.parametrize("change", ["updated", "attempt", "missing-update", "future", "before-creation", "pending", "success", "identity", "path", "rebind", "ancestry", "lower-attempt"])
def test_historical_changed_or_refused_evidence_is_not_reused(workspace, change):
    enroll(workspace)
    github = historical(recovered=False)
    if change == "lower-attempt":
        github.runs[-1]["run_attempt"] = 2
    first = check(workspace, github)
    old = github.runs[-1]
    if change == "updated":
        old["updated_at"] = "2026-11-05T18:06:00Z"
    elif change == "attempt":
        old["run_attempt"] = 2
    elif change == "lower-attempt":
        old["run_attempt"] = 1
    elif change == "missing-update":
        old.pop("updated_at")
    elif change == "future":
        old["updated_at"] = "2099-11-05T18:06:00Z"
    elif change == "before-creation":
        old["updated_at"] = "2020-11-05T18:06:00Z"
    elif change == "pending":
        old.update(status="in_progress", conclusion=None)
    elif change == "success":
        old["conclusion"] = "success"
    elif change == "identity":
        old["repository"]["id"] = 99
    elif change == "path":
        old["path"] = ".github/workflows/foreign.yml"
    else:
        old["updated_at"] = "2026-11-05T18:06:00Z"
    def query(endpoint):
        if change == "rebind" and endpoint.endswith("/actions/runs/9"):
            raise ValueError("synthetic historical detail rebind refusal")
        if change == "ancestry" and "/compare/" in endpoint:
            raise ValueError("synthetic historical ancestry refusal")
        return github(endpoint)
    github.calls.clear()
    result = check(workspace, query, "2026-11-05T20:03:00Z")
    assert row(result)["failures"]  # No unrelated success/pending/stale manifest clears it.
    assert row(result)["failures"]["workflow:3"]["runId"] == 9
    if change in {"identity", "path", "rebind", "ancestry"}:
        assert row(result)["state"] == "unavailable"
        assert row(result)["checkedAt"] == row(first)["checkedAt"]
    elif change not in {"pending", "success"}:
        assert any("/runs/9/attempts/" in call for call in github.calls)


@pytest.mark.parametrize("reverse", [True, False])
def test_multiple_historical_producers_and_failures_keep_discovery(workspace, reverse):
    enroll(workspace)
    github = historical()
    github.runs.extend([
        dict(run(sha=OLD, number=8, workflow=2, conclusion="failure", created="2026-11-05T17:00:00Z"), updated_at="2026-11-05T17:05:00Z"),
        dict(run(sha=OLD, number=7, workflow=3, conclusion="failure", created="2026-11-05T16:00:00Z"), updated_at="2026-11-05T16:05:00Z")])
    if reverse:
        github.runs.reverse()
    first = check(workspace, github)
    assert row(first)["failures"]["workflow:3"]["runId"] == 7
    for _ in range(3):
        github.calls.clear()
        result = check(workspace, github)
        assert row(result)["failures"] == row(first)["failures"]
        assert row(result)["history"] == row(first)["history"]
        assert not any("/jobs?" in call or "/actions/runs/" in call for call in github.calls)
        assert sum("/compare/" in call for call in github.calls) >= 3


def test_historical_lookup_is_digest_bound_deep_copied_and_full_reader_stays_fresh(workspace):
    enroll(workspace)
    github = historical()
    first = check(workspace, github)
    repo = Store(workspace).load()["repositories"][REPO]
    metadata = MonitoringMetadata.load(repo, NOW)
    previous = repo["branches"]["main"]
    saved = copy.deepcopy(previous)
    old = github.runs[-1]
    found = metadata.historical_outcome(old, previous)
    assert found and "disposition" not in found
    found["checks"][0]["name"] = "poisoned"
    assert previous == saved
    # A same-run partial impostor cannot shadow the complete verified history.
    previous["outcomes"]["workflow:2"]["runId"] = 9
    assert metadata.historical_outcome(old, previous)["checks"][0]["name"] == "tests"
    github.calls.clear()
    Provider(github).observe(REPO, "main", row(first), NOW)
    assert any("/runs/9/attempts/1/jobs?" in call for call in github.calls)
    assert any("/actions/workflows/2" in call for call in github.calls)
    assert any(call.endswith("/actions/runs/9") for call in github.calls)


@pytest.mark.parametrize("field,value", [("head_branch", "foreign"), ("event", "schedule"),
    ("workflow_id", 99), ("run_attempt", 0), ("head_sha", "invalid"),
    ("repository", {"id": 1, "full_name": "foreign/repository"})])
def test_foreign_historical_manifest_refuses_without_new_check_time(workspace, field, value):
    enroll(workspace)
    github = historical(recovered=False)
    first = check(workspace, github)
    def query(endpoint):
        result = github(endpoint)
        if "/actions/runs?" in endpoint and "created=" in endpoint and "event=push" in endpoint:
            next(item for item in result["workflow_runs"] if item["id"] == 9)[field] = value
        return result
    result = check(workspace, query, "2026-11-05T20:03:00Z")
    assert row(result)["state"] == "unavailable"
    assert row(result)["checkedAt"] == row(first)["checkedAt"]
    assert row(result)["failures"] == row(first)["failures"]

