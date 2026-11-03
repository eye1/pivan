"""Empty/current claims and no historical permission or provider PR probes."""
from copy import deepcopy
import json

import pytest

from test_origin_branch_retention import branch_fixture, rows  # noqa: F401
from test_task_retention import workspace, git, retention  # noqa: F401


def null_records(fixture, count=11):
    _, root, task, _, _, metadata, _ = fixture
    tasks = []
    for i in range(2, count + 2):
        parent = root / "epics/E0001-history" if i % 2 else task.parent
        other = parent / f"T{i:04d}-historical"
        other.mkdir(parents=True)
        saved = deepcopy(metadata)
        saved["ownerSession"] = "retained legacy session"
        saved["repositories"][0].update(featureBranch=None, baseBranch="origin/main", pullRequests=[])
        (other / "checklist.md").write_text("## Status: ✅ Done\n")
        (other / "kanban.json").write_text(json.dumps(saved))
        tasks.append(other)
    git(root, "add", ".")
    git(root, "commit", "-m", "no-PR empty feature records")
    return tasks


@pytest.mark.parametrize("case", ["null", "active-null", "missing-clone", "empty-string", "dirty-null",
                                      "null-base", "missing-base", "empty-base", "invalid-base", "invalid-feature"])
def test_no_target_is_not_a_wildcard_feature_claim(branch_fixture, case):
    tasks = null_records(branch_fixture)
    _, _, _, primary, *_ = branch_fixture
    other = tasks[0]
    value = json.loads((other / "kanban.json").read_text())
    if case == "active-null":
        (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
    elif case == "missing-clone":
        value["repositories"][0]["name"] = "unavailable-historical-clone"
    elif case == "empty-string":
        value["repositories"][0]["featureBranch"] = ""
    elif case == "dirty-null":
        value["handoffNextAction"] = "uncommitted observation"
    elif case == "null-base":
        value["repositories"][0]["baseBranch"] = None
    elif case == "missing-base":
        del value["repositories"][0]["baseBranch"]
    elif case == "empty-base":
        value["repositories"][0]["baseBranch"] = ""
    elif case == "invalid-base":
        value["repositories"][0]["baseBranch"] = {"not": "a branch"}
    elif case == "invalid-feature":
        value["repositories"][0]["featureBranch"] = ["not a branch"]
    (other / "kanban.json").write_text(json.dumps(value))
    before = {p: p.read_bytes() for task in tasks for p in task.iterdir()}
    local = git(primary, "show-ref")
    result = rows(branch_fixture, apply=True)
    candidate = next(row for row in result if row.get("ref") == "refs/heads/t0001-feature")
    assert candidate["state"] == "deleted", result
    assert all(path.read_bytes() == raw for path, raw in before.items())
    assert git(primary, "show-ref") == local


@pytest.mark.parametrize("case", ["feature", "feature-with-null-base", "base-with-null-feature",
                                      "base-with-invalid-feature", "unknown-relevant-clone"])
def test_explicit_current_claims_still_preserve(branch_fixture, case):
    tasks = null_records(branch_fixture, 1)
    _, _, _, primary, *_ = branch_fixture
    path = tasks[0] / "kanban.json"
    value = json.loads(path.read_text())
    if case in ("base-with-null-feature", "base-with-invalid-feature"):
        value["repositories"][0]["baseBranch"] = "origin/t0001-feature"
        if case == "base-with-invalid-feature":
            value["repositories"][0]["featureBranch"] = ["not a branch"]
    else:
        value["repositories"][0]["featureBranch"] = "t0001-feature"
        if case == "feature-with-null-base":
            value["repositories"][0]["baseBranch"] = None
        if case == "unknown-relevant-clone":
            value["repositories"][0]["name"] = "unavailable-clone"
    path.write_text(json.dumps(value))
    result = rows(branch_fixture, apply=True)
    assert not any(row["state"] == "deleted" for row in result), result
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


def test_incident_catalog_has_one_current_enumeration_zero_history_and_one_provider_request(branch_fixture, monkeypatch):
    import task_retention_worktrees as worktrees
    null_records(branch_fixture, 138)
    branches, _, task, primary, *_ = branch_fixture
    scans, history, endpoints = [], [], []
    original, api, snapshot = worktrees.PlanningClaims.__init__, branches.api, retention.snapshot
    def claims(*args, **kwargs):
        scans.append(True)
        return original(*args, **kwargs)
    def provider(*args):
        endpoints.append(args[-1])
        return api(*args)
    def forbidden(*args, **kwargs):
        history.append(True)
        return snapshot(*args, **kwargs)
    monkeypatch.setattr(worktrees.PlanningClaims, "__init__", claims)
    monkeypatch.setattr(branches, "api", provider)
    monkeypatch.setattr(retention, "snapshot", forbidden)
    local = git(primary, "show-ref")
    assert rows(branch_fixture, apply=True)[0]["state"] == "deleted"
    assert scans == [True] and history == [] and endpoints == ["repos/example/demo"]
    assert git(primary, "show-ref") == local


def test_absent_ref_spends_no_candidate_and_recreation_is_observed(branch_fixture, monkeypatch):
    branches, _, _, primary, remote, _, provider = branch_fixture
    git(primary, "push", "origin", ":t0001-feature")
    seen = []
    original = branches.proof
    def proof(*args):
        seen.append(True)
        return original(*args)
    monkeypatch.setattr(branches, "proof", proof)
    assert rows(branch_fixture) == [] and seen == []
    git(primary, "push", "origin", "t0001-feature")
    provider["protected"] = True
    assert rows(branch_fixture, apply=True)[0]["state"] == "failed"
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    provider["protected"] = False
    (remote / "hooks/deny-delete").unlink()
    assert rows(branch_fixture, apply=True)[0]["state"] == "deleted"
