"""Empty feature fields are neither cleanup targets nor wildcard feature claims."""
from copy import deepcopy
from datetime import timedelta
import json
from types import SimpleNamespace

import pytest

from test_origin_branch_retention import branch_fixture, rows  # noqa: F401
from test_task_retention import workspace, git, NOW, retention  # noqa: F401


def null_records(fixture, count=11):
    _, root, task, _, _, metadata, _ = fixture
    tasks = []
    for i in range(2, count + 2):
        # Both earlier and later catalog positions than the actual candidate.
        parent = root / "epics/E0001-history" if i % 2 else task.parent
        other = parent / f"T{i:04d}-historical"
        other.mkdir(parents=True)
        saved = deepcopy(metadata)
        saved["ownerSession"] = "pi"  # Retained legacy label, never target proof.
        saved["repositories"][0].update(featureBranch=None, baseBranch="origin/main", pullRequests=[])
        saved["historicalExecutionEvidence"] = [{"field": "featureBranch", "value": "ambiguous; preserved",
                                                 "reason": "repository association was not uniquely derivable"}]
        (other / "checklist.md").write_text("## Status: ✅ Done\n")
        (other / "kanban.json").write_text(json.dumps(saved))
        tasks.append(other)
    git(root, "add", ".")
    git(root, "commit", "-m", "actual-shaped no-PR historical nulls")
    return tasks


def test_no_pr_null_records_do_not_veto_or_change_any_history(branch_fixture):
    tasks = null_records(branch_fixture)
    _, root, _, primary, *_ = branch_fixture
    before = {p: p.read_bytes() for task in tasks for p in task.iterdir()}
    refs = git(primary, "show-ref")
    result = rows(branch_fixture, apply=True)
    assert len(result) == 1, result  # Nulls spend no candidate window slots.
    assert result[0]["state"] == "deleted", result
    assert git(primary, "show-ref") == refs
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    assert all(path.read_bytes() == data for path, data in before.items())
    assert git(root, "status", "--porcelain") == ""
    ledger = json.loads((root / "tmp/.pivan-maintenance/retention-v1.json").read_text())
    # T1445 discovers physical resources, not phantom targets from null metadata.
    # Origin discovery remains independent and all null task/history bytes above
    # must still be unchanged.
    assert not any(row.get("resource") in ("worktree", "worktree-registration")
                   for row in ledger["lastSweep"]["items"])


@pytest.mark.parametrize("case", ["active-null", "missing-clone", "empty-string", "dirty-null"])
def test_no_target_is_not_a_feature_claim(branch_fixture, case):
    tasks = null_records(branch_fixture, count=1)
    _, root, _, primary, *_ = branch_fixture
    other = tasks[0]
    path = other / "kanban.json"
    value = json.loads(path.read_text())
    if case == "active-null":
        value["currentLane"] = "Coding"
        (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
    elif case == "missing-clone":
        value["repositories"][0]["name"] = "unavailable-historical-clone"
    elif case == "empty-string":
        value["repositories"][0]["featureBranch"] = ""
    else:
        value["handoffNextAction"] = "uncommitted unrelated bookkeeping"
    path.write_text(json.dumps(value))
    if case != "dirty-null":
        git(root, "add", ".")
        git(root, "commit", "-m", "empty feature remains no claim")
    result = rows(branch_fixture, apply=True)
    candidates = [row for row in result if row.get("ref") == "refs/heads/t0001-feature"]
    assert len(candidates) == 1 and candidates[0]["state"] == "deleted", result
    if case == "missing-clone":
        assert any(row.get("repository") == "unavailable-historical-clone" and row["state"] == "skipped" for row in result)
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


@pytest.mark.parametrize("case", ["feature", "base-with-null-feature", "unknown-relevant-clone"])
def test_explicit_claims_still_preserve(branch_fixture, case):
    tasks = null_records(branch_fixture, count=1)
    _, root, _, primary, *_ = branch_fixture
    path = tasks[0] / "kanban.json"
    value = json.loads(path.read_text())
    if case == "base-with-null-feature":
        value["repositories"][0]["baseBranch"] = "t0001-feature"
    else:
        value["repositories"][0]["featureBranch"] = "t0001-feature"
        if case == "unknown-relevant-clone":
            value["repositories"][0]["name"] = "unavailable-clone"
    path.write_text(json.dumps(value))
    git(root, "add", ".")
    git(root, "commit", "-m", "concrete competing claim")
    result = rows(branch_fixture, apply=True)
    assert all(row["state"] != "deleted" for row in result), result
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


@pytest.mark.parametrize("change", ["claim", "base", "new-claim", "local", "checkout", "origin", "reopen", "reclose"])
def test_changes_during_final_provider_proof_are_fenced(branch_fixture, monkeypatch, tmp_path, change):
    tasks = null_records(branch_fixture, count=1)
    branches, root, task, primary, remote, metadata, _ = branch_fixture
    original = branches.api
    seen = []
    before = git(remote, "show-ref")
    def api(*args):
        value = original(*args)
        if args[-1] == "repos/example/demo/branches/t0001-feature":
            seen.append(True)
            if len(seen) == 3:  # planning, fresh effect, final admission
                if change in ("claim", "base"):
                    path = tasks[0] / "kanban.json"
                    saved = json.loads(path.read_text())
                    saved["repositories"][0]["featureBranch" if change == "claim" else "baseBranch"] = "t0001-feature"
                    path.write_text(json.dumps(saved))
                elif change == "new-claim":
                    other = task.parent / "T0100-late"
                    other.mkdir()
                    (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
                    (other / "kanban.json").write_text(json.dumps(metadata))
                elif change == "local":
                    git(primary, "commit", "--allow-empty", "-m", "undelivered local work")
                    git(primary, "update-ref", "refs/heads/t0001-feature", git(primary, "rev-parse", "HEAD"))
                elif change == "checkout":
                    git(primary, "worktree", "add", str(tmp_path / "late-checkout"), "t0001-feature")
                elif change == "origin":
                    duplicate = tmp_path / "replacement.git"
                    git(primary, "clone", "--bare", str(remote), str(duplicate))
                    git(primary, "remote", "set-url", "origin", str(duplicate))
                else:
                    for status in (["🟡 In progress", "✅ Done"] if change == "reclose" else ["🟡 In progress"]):
                        (task / "checklist.md").write_text("## Status: " + status + "\n")
                        git(root, "add", ".")
                        git(root, "commit", "-m", status)
        return value
    monkeypatch.setattr(branches, "api", api)
    result = rows(branch_fixture, apply=True)
    assert len(seen) == 3, result
    assert all(row["state"] != "deleted" for row in result), result
    assert git(remote, "show-ref") == before


def test_incident_sized_catalog_reuses_one_scan_without_historical_pr_probes(branch_fixture, monkeypatch):
    null_records(branch_fixture)
    branches, root, task, primary, _, metadata, _ = branch_fixture
    for i in range(20, 146):  # 1 actual + 11 empty + 126 absent known = 138 records.
        other = task.parent / f"T{i:04d}-known"
        other.mkdir()
        saved = deepcopy(metadata)
        saved["repositories"][0]["featureBranch"] = f"known-{i}"
        (other / "checklist.md").write_text("## Status: ✅ Done\n")
        (other / "kanban.json").write_text(json.dumps(saved))
    git(root, "add", ".")
    git(root, "commit", "-m", "mixed incident-sized catalog")
    original_catalog, original_proof, original_api = branches.catalog, branches.proof, branches.api
    scans, features, endpoints = [], [], []
    def catalog(*args):
        scans.append(True)
        return original_catalog(*args)
    def proof(*args):
        features.append(args[2]["featureBranch"])
        return original_proof(*args)
    def api(*args):
        endpoints.append(args[-1])
        return original_api(*args)
    monkeypatch.setattr(branches, "catalog", catalog)
    monkeypatch.setattr(branches, "proof", proof)
    monkeypatch.setattr(branches, "api", api)
    context = SimpleNamespace(**retention.__dict__)
    seen = []
    for hour in range(3):
        result = branches.inspect(root, NOW + timedelta(hours=hour), {}, context, branches.Budget(context))
        seen.extend(row for row in result if row.get("ref") == "refs/heads/t0001-feature")
    assert len(scans) == 3
    assert features and set(features) == {"t0001-feature"}  # Absent/empty refs need no full proof.
    assert not any("/pulls/" in endpoint for endpoint in endpoints)
    assert seen and all(row["state"] == "eligible" for row in seen), seen
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


def test_absent_origin_bypasses_expensive_proof_but_recreated_ref_is_fresh(branch_fixture, monkeypatch):
    branches, root, _, primary, _, _, provider = branch_fixture
    git(primary, "push", "origin", ":t0001-feature")
    context = SimpleNamespace(**retention.__dict__)
    def no_expensive_proof(*_args, **_kwargs):
        raise AssertionError("absent origin must not run deletion proof")
    with monkeypatch.context() as absent:
        absent.setattr(context, "read_task", no_expensive_proof)
        absent.setattr(branches, "exclusive_association", no_expensive_proof)
        absent.setattr(branches, "api", no_expensive_proof)
        result = branches.inspect(root, NOW, {}, context, branches.Budget(context))
    assert result == []  # No absent resource spends a live opportunity or full proof.
    git(primary, "push", "origin", "t0001-feature")
    provider["protected"] = True
    assert rows(branch_fixture, apply=True)[0]["state"] == "skipped"
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    provider["protected"] = False
    assert rows(branch_fixture, apply=True)[0]["state"] == "deleted"
