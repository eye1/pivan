"""Historical nulls require positive provider-qualified settled branch evidence."""
from copy import deepcopy
import json

import pytest

from test_origin_branch_retention import branch_fixture, rows  # noqa: F401
from test_task_retention import workspace, git, NOW, retention  # noqa: F401


def historical(fixture, monkeypatch, count=2):
    branches, root, task, primary, _, metadata, _ = fixture
    original = branches.api
    evidence, tasks = {}, []
    tip = git(primary, "rev-parse", "main")
    for i in range(2, count + 2):
        other = task.parent / f"T{i:04d}-historical"
        other.mkdir()
        saved = deepcopy(metadata)
        saved["repositories"][0].update(featureBranch=None, pullRequests=[{
            "number": i, "url": f"https://github.com/old/demo/pull/{i}",
            "state": "merged", "ci": "historical", "taskLink": "present"}])
        saved["historicalExecutionEvidence"] = [{"field": "featureBranch", "value": "ambiguous; preserved",
                                                 "reason": "repository association was not uniquely derivable"}]
        (other / "checklist.md").write_text("## Status: ✅ Done\n")
        (other / "kanban.json").write_text(json.dumps(saved))
        evidence[f"repos/old/demo/pulls/{i}"] = {
            "number": i, "state": "closed", "merged_at": "2026-09-01T00:00:00Z", "merge_commit_sha": tip,
            "head": {"ref": f"historical-{i}", "sha": tip, "repo": {"id": 1, "full_name": "example/demo"}},
            "base": {"ref": "main", "repo": {"id": 1, "full_name": "example/demo"}}}
        tasks.append(other)
    git(root, "add", ".")
    git(root, "commit", "-m", "settled historical null associations")
    calls = []
    def api(budget, primary, endpoint):
        calls.append(endpoint)
        if endpoint in evidence:
            value = evidence[endpoint]
            if isinstance(value, Exception):
                raise value
            return deepcopy(value)
        return original(budget, primary, endpoint)
    monkeypatch.setattr(branches, "api", api)
    return tasks, evidence, calls


def test_multiple_historical_nulls_allow_exact_delivered_ref_without_rewriting_history(branch_fixture, monkeypatch):
    tasks, _, _ = historical(branch_fixture, monkeypatch, count=11)
    _, root, _, primary, *_ = branch_fixture
    before = {p: p.read_bytes() for task in tasks for p in task.iterdir()}
    refs = git(primary, "show-ref")
    result = rows(branch_fixture, apply=True)
    candidate = next(row for row in result if row["ref"] == "refs/heads/t0001-feature")
    assert candidate["state"] == "deleted", candidate
    assert git(primary, "show-ref") == refs
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    assert all(path.read_bytes() == data for path, data in before.items())
    assert git(root, "status", "--porcelain") == ""
    ledger = json.loads((root / "tmp/.pivan-maintenance/retention-v1.json").read_text())
    physical = [row for row in ledger["lastSweep"]["items"] if row.get("resource") == "worktree"]
    assert any("incomplete physical worktree association" in row.get("reason", "") for row in physical)


@pytest.mark.parametrize("case", ["active", "dirty", "unknown", "no-pr", "unavailable", "foreign", "wrong-id",
                                   "same-ref", "same-base", "open", "malformed", "mixed-heads", "both-wrong-id",
                                   "missing-base", "future", "missing-repository", "lock", "paused"])
def test_unknown_or_contradictory_history_preserves(branch_fixture, monkeypatch, case):
    tasks, evidence, _ = historical(branch_fixture, monkeypatch)
    _, root, _, primary, *_ = branch_fixture
    other = tasks[0]
    path = other / "kanban.json"
    saved = json.loads(path.read_text())
    pr = evidence["repos/old/demo/pulls/2"]
    if case == "active":
        (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
        saved["currentLane"] = "Implementation"
    elif case == "dirty":
        saved["handoffNextAction"] = "uncommitted uncertainty"
    elif case == "unknown":
        (other / "checklist.md").write_text("not a terminal declaration\n")
    elif case == "no-pr":
        saved["repositories"][0]["pullRequests"] = []
    elif case == "unavailable":
        evidence["repos/old/demo/pulls/2"] = ValueError("historical provider unavailable")
    elif case == "foreign":
        pr["head"]["repo"]["full_name"] = "foreign/demo"
    elif case == "wrong-id":
        pr["head"]["repo"]["id"] = 99
    elif case == "same-ref":
        pr["head"]["ref"] = "t0001-feature"
    elif case == "same-base":
        saved["repositories"][0]["baseBranch"] = "t0001-feature"
    elif case == "open":
        pr["state"] = "open"
    elif case == "malformed":
        pr["head"]["sha"] = "not-a-sha"
    elif case == "both-wrong-id":
        pr["head"]["repo"]["id"] = pr["base"]["repo"]["id"] = 99
    elif case == "missing-base":
        saved["repositories"][0]["baseBranch"] = None
        pr["base"]["ref"] = None
    elif case == "future":
        pr["merged_at"] = "2099-01-01T00:00:00Z"
    elif case == "missing-repository":
        pr["head"]["repo"] = None
    elif case == "lock":
        (other / ".lock").write_text("execution lock")
    elif case == "paused":
        saved["scheduler"] = {"runState": "succeeded", "pauseRequested": "pause"}
    elif case == "mixed-heads":
        extra = deepcopy(saved["repositories"][0]["pullRequests"][0])
        extra.update(number=100, url="https://github.com/old/demo/pull/100")
        saved["repositories"][0]["pullRequests"].append(extra)
        evidence["repos/old/demo/pulls/100"] = {**deepcopy(pr), "number": 100}
        evidence["repos/old/demo/pulls/100"]["head"]["ref"] = "different-history"
    path.write_text(json.dumps(saved))
    if case != "dirty":
        git(root, "add", ".")
        git(root, "commit", "--allow-empty", "-m", "unsafe historical evidence")
    result = rows(branch_fixture, apply=True)
    assert all(row["state"] != "deleted" for row in result), result
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


@pytest.mark.parametrize("moment", ["after-plan", "final-provider", "final-history"])
@pytest.mark.parametrize("change", ["new-claim", "reopen", "reclose", "rebind", "local", "checkout", "origin"])
def test_late_changes_cannot_inherit_historical_exclusion(branch_fixture, monkeypatch, tmp_path, moment, change):
    tasks, _, _ = historical(branch_fixture, monkeypatch)
    branches, root, task, primary, remote, metadata, _ = branch_fixture
    other = tasks[0]
    before = git(remote, "show-ref")
    mutated = []
    def mutate():
        if mutated:
            return
        mutated.append(True)
        if change == "new-claim":
            claimant = task.parent / "T0100-late"
            claimant.mkdir()
            (claimant / "checklist.md").write_text("## Status: 🟡 In progress\n")
            (claimant / "kanban.json").write_text(json.dumps(metadata))
        elif change in ("reopen", "reclose"):
            for status in (["🟡 In progress", "✅ Done"] if change == "reclose" else ["🟡 In progress"]):
                (other / "checklist.md").write_text("## Status: " + status + "\n")
                git(root, "add", ".")
                git(root, "commit", "-m", status)
        elif change == "rebind":
            path = other / "kanban.json"
            value = json.loads(path.read_text())
            value["repositories"][0]["featureBranch"] = "t0001-feature"
            path.write_text(json.dumps(value))
        elif change == "local":
            git(primary, "commit", "--allow-empty", "-m", "undelivered local work")
            git(primary, "update-ref", "refs/heads/t0001-feature", git(primary, "rev-parse", "HEAD"))
        elif change == "checkout":
            git(primary, "worktree", "add", str(tmp_path / "late-checkout"), "t0001-feature")
        elif change == "origin":
            duplicate = tmp_path / "replacement.git"
            git(primary, "clone", "--bare", str(remote), str(duplicate))
            git(primary, "remote", "set-url", "origin", str(duplicate))
    if moment == "after-plan":
        original = branches.apply
        def apply(*args):
            mutate()
            return original(*args)
        monkeypatch.setattr(branches, "apply", apply)
    else:
        original = branches.api
        seen = []
        target = "repos/example/demo" if moment == "final-provider" else "repos/old/demo/pulls/2"
        def api(*args):
            value = original(*args)
            if args[-1] == target:
                seen.append(True)
                if len(seen) == 3:  # plan, fresh effect proof, final admission
                    mutate()
            return value
        monkeypatch.setattr(branches, "api", api)
    result = rows(branch_fixture, apply=True)
    assert mutated, result
    assert all(row["state"] != "deleted" for row in result), result
    assert git(remote, "show-ref") == before


def test_planning_shares_one_catalog_and_historical_probes_with_incident_sized_catalog(branch_fixture, monkeypatch):
    tasks, _, calls = historical(branch_fixture, monkeypatch, count=11)
    branches, root, task, primary, _, metadata, _ = branch_fixture
    # A mixed catalog of 138 records matches incident scale; only one real
    # candidate ref needs Git/provider work. Other known refs are absent.
    for i in range(20, 146):
        other = task.parent / f"T{i:04d}-known"
        other.mkdir()
        value = deepcopy(metadata)
        value["repositories"][0]["featureBranch"] = f"known-{i}"
        (other / "checklist.md").write_text("## Status: ✅ Done\n")
        (other / "kanban.json").write_text(json.dumps(value))
    git(root, "add", ".")
    git(root, "commit", "-m", "mixed incident-sized catalog")
    original = branches.catalog
    scans = []
    def catalog(*args):
        scans.append(True)
        return original(*args)
    monkeypatch.setattr(branches, "catalog", catalog)
    from datetime import timedelta
    from types import SimpleNamespace
    context = SimpleNamespace(**retention.__dict__)
    seen = []
    for hour in range(3):
        budget = branches.Budget(context)
        result = branches.inspect(root, NOW + timedelta(hours=hour), {}, context, budget)
        seen.extend(row for row in result if row.get("ref") == "refs/heads/t0001-feature")
        historical_calls = [endpoint for endpoint in calls if endpoint.startswith("repos/old/")]
        assert len(historical_calls) == (hour + 1) * len(tasks), historical_calls
        assert not budget.historical  # No retained authority across sweeps.
    assert len(scans) == 3  # Not one full catalog reconstruction per candidate.
    assert seen and all(row["state"] == "eligible" for row in seen), seen
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


@pytest.mark.parametrize("case", ["unrelated", "exact", "late-rebind"])
def test_same_origin_historical_clone_requires_fresh_binding(branch_fixture, monkeypatch, tmp_path, case):
    tasks, evidence, _ = historical(branch_fixture, monkeypatch, count=1)
    branches, root, _, primary, remote, *_ = branch_fixture
    alias = primary.parent / "alias"
    git(primary, "clone", str(remote), str(alias))
    path = tasks[0] / "kanban.json"
    saved = json.loads(path.read_text())
    saved["repositories"][0]["name"] = "alias"
    path.write_text(json.dumps(saved))
    git(root, "add", ".")
    git(root, "commit", "-m", "historical same-origin clone")
    if case == "exact":
        evidence["repos/old/demo/pulls/2"]["head"]["ref"] = "t0001-feature"
    elif case == "late-rebind":
        original = branches.api
        seen = []
        def api(*args):
            value = original(*args)
            if args[-1] == "repos/old/demo/pulls/2":
                seen.append(True)
                if len(seen) == 3:
                    duplicate = tmp_path / "new-origin.git"
                    git(primary, "clone", "--bare", str(remote), str(duplicate))
                    git(alias, "remote", "set-url", "origin", str(duplicate))
            return value
        monkeypatch.setattr(branches, "api", api)
    result = rows(branch_fixture, apply=True)
    candidate = next(row for row in result if row.get("ref") == "refs/heads/t0001-feature")
    assert candidate["state"] == ("deleted" if case == "unrelated" else "skipped"), candidate
    assert bool(git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")) == (case != "unrelated")
