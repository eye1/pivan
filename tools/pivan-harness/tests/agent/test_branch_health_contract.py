"""Replacement input boundaries, bounded provider IO and no archival task work."""
import copy
import json

import pytest

from branch_health_provider import Provider
from branch_health_store import Store
import branch_health as health
from test_branch_health import Github, NOW, REPO, SHA, enroll, observe, row, run, workspace


def test_archival_seed_enrolls_only_repositories_and_isolates_bad_packets(workspace):
    task = workspace / "epics/E0007-fixture/T0001-history"
    task.mkdir(parents=True)
    path = task / "kanban.json"
    original = json.dumps({"repositories": [{"baseBranch": "main", "pullRequests": [
        {"number": 1, "url": f"https://github.com/{REPO}/pull/1", "state": "MERGED"}]}]})
    path.write_text(original)
    bad = task.parent / "T0002-bad/kanban.json"
    bad.parent.mkdir()
    bad.write_text("[]")
    value = Store(workspace).load()
    health.seed(workspace, value)
    assert list(value["repositories"]) == [REPO]
    assert value["tasks"] == {}  # No retroactive provider work for historical PRs.
    assert len(value["seedDiagnostics"]) == 1 and "not an object" in value["seedDiagnostics"][0]["reason"]
    assert path.read_text() == original and bad.read_text() == "[]"


def test_archival_seed_never_follows_epic_or_task_directory_aliases(workspace, monkeypatch):
    outside = workspace / "unrelated-data"
    outside.mkdir()
    (outside / "kanban.json").write_text('{"repositories":[]}')
    epics = workspace / "epics"
    epic = epics / "E0007-fixture"
    epic.mkdir(parents=True)
    (epic / "T0001-alias").symlink_to(outside, target_is_directory=True)
    (epics / "E0008-alias").symlink_to(outside, target_is_directory=True)
    monkeypatch.setattr(health, "read_legacy", lambda *_: pytest.fail("alias target was read"))
    value = Store(workspace).load()
    health.seed(workspace, value)
    assert value["repositories"] == {} and len(value["seedDiagnostics"]) == 2


def test_archival_seed_rejects_a_replaced_workspace_generation(workspace):
    value = Store(workspace).load()
    value["workspaceIdentity"] = [0, 0]
    with pytest.raises(ValueError, match="workspace directory replaced"):
        health.seed(workspace, value)
    assert not value["seeded"]


@pytest.mark.parametrize("version", [True, 99])
def test_unknown_store_version_refuses_without_rewriting_bytes(workspace, version):
    store = Store(workspace)
    value = store.load()
    value["schemaVersion"] = version
    path = store.git / "pivan-branch-health/state.json"
    original = json.dumps(value).encode()
    path.write_bytes(original)
    with pytest.raises(ValueError, match="unsupported"):
        store.load()
    assert path.read_bytes() == original


def test_empty_passing_observation_is_corrupt_not_green(workspace):
    enroll(workspace)
    observe(workspace, Github())
    store = Store(workspace)
    value = store.load()
    next(iter(value['repositories'][REPO]['latestResults']['rows'].values()))['row']['outcomes'] = {}
    path = store.git / "pivan-branch-health/state.json"
    original = json.dumps(value).encode()
    path.write_bytes(original)
    with pytest.raises(ValueError, match='invalid latest|no complete applicable proof'):
        store.load()
    assert path.read_bytes() == original


def test_malformed_provider_branch_retains_failure_and_does_not_starve_neighbor(workspace):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion="failure")]
    observe(workspace, github)
    github.branches['release/foo'] = 'b'*40
    github.runs.append(run(sha='b'*40,branch='release/foo',number=11,created='2026-11-05T19:10:00Z'))
    def malformed(endpoint):
        if '/actions/workflows/2/runs?branch=main&' in endpoint:
            return ["unexpected object shape"]
        return github(endpoint)
    result = health.observe(workspace, provider=Provider(malformed), now=NOW, refresh_metadata=True)
    assert row(result)["state"] == "unavailable" and row(result)["failures"]
    assert result["summary"]["attention"] == 1
    assert "release/foo" in result["repositories"][0]["branches"]
    assert row(result,'release/foo')['state'] == 'passed'
    assert next(iter(Store(workspace).load()['repositories'][REPO]['latestResults']['rows'].values()))['row']['failures']


def test_unknown_update_time_never_reuses_immutable_job_details(workspace):
    enroll(workspace)
    github = Github()
    github.runs[0]["updated_at"] = "unknown"
    observe(workspace, github)
    observe(workspace, github)  # Still recent: read full facts.
    github.calls.clear()
    result = health.observe(workspace, provider=Provider(github), now="2026-11-13T20:05:00Z")
    assert row(result)['state'] == 'unavailable' and result['summary']['unavailable'] > 0
    assert not any('/jobs?' in endpoint for endpoint in github.calls)


@pytest.mark.parametrize("older", ["distinct-run", "attempt"])
def test_stale_adverse_manifest_cannot_reopen_a_later_settled_success(workspace, older):
    enroll(workspace)
    github = Github()
    github.runs = [run(number=11, created="2026-11-05T19:10:00Z") if older == "distinct-run" else run(attempt=2)]
    assert row(observe(workspace, github))["state"] == "passed"
    github.runs = [run(conclusion="failure")]
    result = observe(workspace, github)
    assert row(result)["state"] == "unavailable" and not row(result)["failures"]
    assert result['summary']['attention'] == 0 and 'regressed' in row(result)['error']


def test_same_attempt_pending_is_not_newer_recovery(workspace):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion="failure")]
    observe(workspace, github)
    github.runs = [{**run(conclusion=None), "status": "queued"}]
    result = observe(workspace, github)
    assert row(result)["state"] == "unavailable" and row(result)["failures"]
    assert not row(result)["recoveryPending"]


def test_past_passing_optional_scope_is_not_a_perpetual_expected_inventory(workspace):
    enroll(workspace)
    github = Github()
    observe(workspace, github)
    github.branches["main"] = "b" * 40
    github.runs = [run(sha="b" * 40, workflow=3, number=11, created="2026-11-05T19:10:00Z")]
    result = observe(workspace, github)
    assert result['summary']['branches'] == 0  # Complete no-match is omitted, not a new obligation.
    refreshed = observe(workspace,github,refresh_metadata=True)
    current = list(refreshed['repositories'][0]['contexts'].values())
    assert len(current) == 1 and current[0]['state'] == 'passed'
    assert set(current[0]['outcomes']) == {'workflow:3'}


def test_independent_required_actions_reader_keeps_parent_attempt_order_and_source(workspace):
    enroll(workspace)
    github = Github()
    producer = 15368
    def required(endpoint):
        if "/check-runs?" in endpoint:
            current = github.runs[0]
            return {"total_count": 1, "check_runs": [{"id": 1000, "name": "Required CI",
                "status": current["status"], "conclusion": current["conclusion"], "head_sha": SHA,
                "app": {"id": producer, "slug": "github-actions"},
                "html_url": current["html_url"] + "/job/1000", "started_at": current["created_at"]}]}
        if "/statuses?" in endpoint:
            return []
        value = github(endpoint)
        if endpoint == f"repos/{REPO}/branches/main":
            value["protection"]["required_status_checks"] = {"contexts": ["Required CI"],
                "checks": [{"context": "Required CI", "app_id": 15368}]}
        return value
    previous = {}
    def sweep(now=NOW):
        nonlocal previous
        provider = Provider(required)
        observed = provider.observe(REPO,'main',previous,now)
        previous = health.branch_result(REPO,'main',previous,observed,provider,now)
        return previous
    github.runs = [run(conclusion="failure")]
    failed = sweep()
    assert failed['failures']['required:Required CI:15368']['attempt'] == 1
    github.runs = [{**run(attempt=2, conclusion=None), "status": "queued"}]
    pending = sweep()
    assert pending['recoveryPending'] and pending['failures']
    github.runs = [run(attempt=2)]
    passed = sweep()
    assert passed['state'] == 'passed' and not passed['failures']
    assert passed['outcomes']['required:Required CI:15368']['attempt'] == 2
    producer = 999
    assert sweep('2026-11-05T20:20:00Z')['state'] == 'unavailable'


def test_pagination_complete_and_duplicate_missing_malformed_evidence():
    records = [{"id": number} for number in range(1, 102)]
    calls = []
    def query(endpoint):
        calls.append(endpoint)
        return {"total_count": 101, "items": records[:100] if len(calls) == 1 else records[100:]}
    assert Provider(query).pages("fixture", "items") == records
    assert len(calls) == 2
    for invalid in ([1], {"total_count": 2, "items": [records[0], records[0]]},
                    {"total_count": 2, "items": [records[0]]},
                    {"total_count": True, "items": []}, {"total_count": 1, "items": ["invalid"]}):
        with pytest.raises(ValueError):
            Provider(lambda _: copy.deepcopy(invalid)).pages("fixture", "items")


def state_path(store):
    return store.git / "pivan-branch-health/state.json"


def test_device_only_renumbering_keeps_state_usable_and_history(workspace):
    enroll(workspace)
    observe(workspace, Github())
    store = Store(workspace)
    before = store.load()
    path = state_path(store)
    raw = json.loads(path.read_bytes())
    raw["workspaceIdentity"][0] += 1  # same inode, renumbered device, fresh Store below
    path.write_text(json.dumps(raw))
    fresh = Store(workspace)
    loaded = fresh.load()
    assert loaded["repositories"] == before["repositories"] and loaded["tasks"] == before["tasks"]
    health.seed(workspace, loaded)
    updated = fresh.update(lambda state: state.update(cursor=state.get("cursor", 0) + 1))
    assert updated["generation"] == before["generation"] + 1
    assert updated["workspaceIdentity"] == fresh.workspace_identity
    assert updated["repositories"] == before["repositories"]
    assert Store(workspace).load()["workspaceIdentity"] == fresh.workspace_identity


def test_device_only_renumbering_passes_dependent_seed_check(workspace):
    value = Store(workspace).load()
    value["workspaceIdentity"] = [value["workspaceIdentity"][0] + 7, value["workspaceIdentity"][1]]
    health.seed(workspace, value)
    assert value["seeded"]


def test_replaced_inode_refuses_seed_even_with_same_device(workspace):
    value = Store(workspace).load()
    value["workspaceIdentity"] = [value["workspaceIdentity"][0], value["workspaceIdentity"][1] + 1]
    with pytest.raises(ValueError, match="workspace directory replaced"):
        health.seed(workspace, value)


@pytest.mark.parametrize("mutate", ["inode", "malformed", "short", "bool", "none"])
def test_replaced_or_malformed_workspace_identity_refuses_and_retains_bytes(workspace, mutate):
    store = Store(workspace)
    store.load()
    path = state_path(store)
    raw = json.loads(path.read_bytes())
    device, inode = raw["workspaceIdentity"]
    raw["workspaceIdentity"] = {"inode": [device, inode + 1], "malformed": "x", "short": [device],
                                "bool": [device, True], "none": None}[mutate]
    data = json.dumps(raw).encode()
    path.write_bytes(data)
    with pytest.raises(ValueError, match="generation replaced"):
        Store(workspace).load()
    assert path.read_bytes() == data
