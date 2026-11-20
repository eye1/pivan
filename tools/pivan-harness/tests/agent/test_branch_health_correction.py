"""Incident regressions through the real reconciler/provider/store."""
import copy
import pytest

import branch_health as health
from branch_health_store import Store
from test_branch_health import Github, NOW, Provider, REPO, enroll, observe, reference, row, run, workspace
from test_branch_health_selection import event


def test_undated_terminal_batches_converge_and_reopen(workspace):
    enroll(workspace)
    task = reference(workspace, state="✅ Done")
    # Malformed metadata is unnecessary once lifecycle conclusively excludes it.
    (task / "kanban.json").write_text("not json")
    for number in range(2, 270):
        reference(workspace, number=number, state="❌ Cancelled")
    github = Github()
    for _ in range(3):
        result = observe(workspace, github)
    assert result["repositories"][0]["eligibility"]["state"] == "inactive"
    assert not any("Closed at" in item["reason"] for item in result["diagnostics"])
    assert len(Store(workspace).load()["taskReferences"]) == 269
    assert not github.calls
    reference(workspace)  # Reopening invalidates the exclusion on a fair sweep.
    for _ in range(2):
        result = observe(workspace, github)
    assert result["summary"]["activeRepositories"] == 1


def test_initial_incomplete_selection_keeps_observed_success_without_claiming_complete_health(workspace):
    reference(workspace)
    for number in range(2, 270):
        reference(workspace, number=number, state="✅ Done")
    first = observe(workspace, Github())
    assert row(first)['state'] == 'passed'
    assert first["summary"]["unavailable"] > 0  # Other repositories may still be unread.
    second = observe(workspace, Github())
    assert second["summary"]["unavailable"] == 0


def test_protected_only_filters_before_detail_and_keeps_release_and_schedule(workspace):
    enroll(workspace)
    github = Github()
    github.branches["release/foo"] = "a" * 40
    github.runs += [run(branch="release/foo", number=11), event(number=12)]
    excluded = [event("pull_request", 20), event("pull_request_target", 21, branch="main")]
    excluded += [run(branch=f"feature/{number}", number=30 + number, conclusion="failure") for number in range(7)]
    github.runs += excluded
    result = observe(workspace, github)
    assert result["summary"]["attention"] == 0
    assert result["summary"]["unavailable"] == 0
    assert len(result['repositories'][0]['contexts']) == 2
    assert not any(f"/actions/runs/{item['id']}/" in call for item in excluded for call in github.calls)
    assert not any("/pulls/" in call for call in github.calls)


@pytest.mark.parametrize('pr_count', [102, 500])
def test_excluded_flood_pages_or_refuses_honestly_without_wrong_scope_green(workspace, pr_count):
    enroll(workspace)
    github = Github()
    github.runs += [event(number=12)]
    github.runs += [run(branch=f"feature/{number}", number=1000 + number, conclusion="failure") for number in range(1500)]
    github.runs += [event("pull_request_target", number=3000 + number, branch="main", conclusion="failure") for number in range(pr_count)]
    result = observe(workspace, github)
    assert result['summary']['attention'] == 0
    assert (result['summary']['unavailable'] > 0) == (pr_count == 500)
    assert len(result['repositories'][0]['contexts']) == (0 if pr_count == 500 else 1)
    queries = [call for call in github.calls if '/actions/workflows/2/runs?' in call]
    assert queries and all('branch=' in call and 'event=' not in call for call in queries)
    assert not any("pull_request" in call or "branch=feature" in call for call in github.calls)
    assert not any(f"/actions/runs/{number}/" in call for number in range(1000, 3500) for call in github.calls)


def test_legacy_feature_failures_preserved_without_current_debt_or_recovery(workspace):
    enroll(workspace)
    github = Github()
    observe(workspace, github)
    context = {"workflowId": 2, "event": "push", "ref": "feature/old", "pr": None}
    failure = {"scope": "workflow:2", "state": "failed", "revision": "b" * 40,
               "runId": 70, "attempt": 1, "createdAt": "2026-10-31T00:00:00Z"}
    legacy = {"repository": REPO, "branch": "push · feature/old", "context": context,
              "state": "unavailable", "revision": "b" * 40, "failures": {"workflow:2": failure},
              "outcomes": {"workflow:2": failure}, "history": [], "current": True}
    import json
    key = json.dumps([2, "push", "feature/old", None], separators=(",", ":"))
    Store(workspace).update(lambda value: value["repositories"][REPO]["contexts"].update({key: copy.deepcopy(legacy)}))
    github.calls.clear()
    result = observe(workspace, github)
    assert result["summary"]["attention"] == result["summary"]["unavailable"] == 0
    assert Store(workspace).load()["repositories"][REPO]["contexts"][key] == legacy
    assert not any("branch=feature" in call for call in github.calls)
    github.runs = [run(conclusion='failure',attempt=2)]
    assert observe(workspace,github)['summary']['attention'] == 1


def test_catalog_validation_scales_with_distinct_trusted_scope_not_reference_count(workspace, monkeypatch):
    import repo_ci_expectations as catalogs
    from branch_health_references import no_ci
    from test_branch_health_selection import save_no_ci
    task = reference(workspace)
    tasks = [task] + [reference(workspace, number=number) for number in range(2, 136)]
    save_no_ci(workspace, task)
    catalog_text = (task.parent / "repos.json").read_text()
    calls = []
    original = catalogs.git
    def counted(*args, **kwargs):
        calls.append(args)
        return original(*args, **kwargs)
    monkeypatch.setattr(catalogs, "git", counted)
    repo = {"repository": REPO, "eligibility": {"references": [
        {"taskPath": str(task), "base": "main"} for task in tasks]}}
    assert no_ci(workspace, repo)["main"]["hostedCi"] is False
    assert len(calls) == 10  # One initial read and final recheck, not 135 chains.
    calls.clear()
    (task.parent / "repos.json").write_text("dirty catalog")
    assert no_ci(workspace, repo) == {}
    assert len(calls) == 0  # Malformed local hints cannot nominate omission or spend trusted Git reads.
    # The actual incident shape: 135 distinct tasks sharing two trusted catalogs.
    import subprocess
    second = workspace / "epics/E0002-other"
    second.mkdir()
    (task.parent / "repos.json").write_text(catalog_text)
    (second / "repos.json").write_text(catalog_text)
    for index in range(1, 68):
        moved = second / tasks[index].name
        tasks[index].rename(moved)
        tasks[index] = moved
    for args in (("add", "."), ("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Second trusted catalog")):
        subprocess.run(["git", "-C", str(workspace), *args], check=True, capture_output=True)
    calls.clear()
    repo["eligibility"]["references"] = [{"taskPath": str(task), "base": "main"} for task in tasks]
    assert no_ci(workspace, repo)["main"]["hostedCi"] is False
    assert len(calls) == 20


def test_slow_local_catalog_and_provider_yield_before_native_cap(workspace, monkeypatch):
    import repo_ci_expectations as catalogs
    from branch_health_provider import Provider
    from test_branch_health_selection import save_no_ci
    task = reference(workspace)
    save_no_ci(workspace, task)
    clock = [0.0]
    monkeypatch.setattr(health.time, "monotonic", lambda: clock[0])
    original = catalogs.git
    def slow(*args, **kwargs):
        remaining = kwargs["deadline"] - clock[0]
        clock[0] += min(9, max(0, remaining))
        return original(*args, **kwargs)
    import branch_health_references
    monkeypatch.setattr(branch_health_references, 'git', slow)
    github = Github()
    def provider_read(endpoint):
        clock[0] += 9
        return github(endpoint)
    result = health.observe(workspace, provider=Provider(provider_read), now="2026-11-05T20:00:00Z")
    assert clock[0] < 160 < 180  # Includes final trust recheck; native return headroom.
    assert result["summary"]["unavailable"] > 0
    assert result["summary"]["attention"] == 0
    assert Store(workspace).load()["generation"] > 0


def test_no_ci_never_borrows_historical_failure_debt_when_current_acquisition_is_empty(workspace):
    from branch_health_provider import Provider
    from test_branch_health_selection import save_no_ci
    task = reference(workspace)
    github = Github()
    github.runs += [event(conclusion="failure")]
    assert observe(workspace, github)["summary"]["attention"] == 1
    save_no_ci(workspace, task)
    github.runs = []
    retained = observe(workspace, github)
    assert retained['summary']['attention'] == 0
    assert retained['summary']['notConfigured'] == 1
    assert retained['repositories'][0]['contexts'] == {}


def test_catalog_changed_during_provider_work_cannot_establish_omission(workspace):
    from branch_health_provider import Provider
    from test_branch_health_selection import save_no_ci
    from test_branch_health_latest import LatestGithub
    task = reference(workspace)
    save_no_ci(workspace, task)
    github = LatestGithub()
    github.runs = []
    mutations = []
    def changed(endpoint):
        if '/actions/workflows/2/runs?' in endpoint:
            mutations.append(endpoint)
            (task.parent / 'repos.json').write_text('unreviewed replacement')
        return github(endpoint)
    result = health.observe(workspace, provider=Provider(changed), now="2026-11-05T20:00:00Z")
    assert len(mutations) == 1  # Fault injection actually crossed the current read.
    assert result["summary"]["notConfigured"] == 0
    assert result["summary"]["unavailable"] > 0
    assert "checkedAt" not in result["repositories"][0]["branches"]["main"]


def test_protection_removal_restart_reentry_and_refusal_keep_history(workspace):
    enroll(workspace)
    github = Github()
    github.runs += [event(conclusion="failure")]
    first = observe(workspace, github)
    saved = copy.deepcopy(first["repositories"][0]["contexts"])
    assert first["summary"]["attention"] == 1
    github.branches.clear()
    github.calls.clear()
    removed = health.observe(workspace, provider=Provider(github), now=NOW, refresh_metadata=True)
    assert removed["summary"]["attention"] == 0
    assert saved and removed['repositories'][0]['contexts'] == {}
    assert Store(workspace).load()['repositories'][REPO]['contexts'] == {}
    assert not any("/actions/workflows/2/runs?" in call for call in github.calls)
    github.error = "HTTP 403 protection unavailable"
    assert health.observe(workspace, provider=Provider(github), now=NOW, refresh_metadata=True)["summary"]["unavailable"] > 0
    github.error = None
    github.branches["main"] = "a" * 40
    assert health.observe(workspace, provider=Provider(github), now=NOW, refresh_metadata=True)["summary"]["attention"] == 1
