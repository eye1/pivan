"""Fresh exhaustive discovery must not bind deletion to unrelated bookkeeping."""
from copy import deepcopy
import json

import pytest

from test_origin_branch_history import null_records
from test_origin_branch_retention import branch_fixture, rows  # noqa: F401
from test_task_retention import workspace, git, NOW, retention  # noqa: F401


def at_boundary(monkeypatch, branches, moment, change):
    if moment == "effect":
        original = branches.apply
        def apply(*args):
            change()
            return original(*args)
        monkeypatch.setattr(branches, "apply", apply)
    elif moment == "provider":
        original = branches.api
        calls = []
        def api(*args):
            result = original(*args)
            if args[-1] == "repos/example/demo":
                calls.append(True)
                if len(calls) == 3:
                    change()
            return result
        monkeypatch.setattr(branches, "api", api)
    else:
        original = branches.catalog
        calls = []
        def catalog(*args):
            calls.append(True)
            if len(calls) == 4:  # final snapshot after slow clone/Git probes
                change()
            return original(*args)
        monkeypatch.setattr(branches, "catalog", catalog)


@pytest.mark.parametrize("moment", ["effect", "provider", "final"])
@pytest.mark.parametrize("committed", [False, True])
@pytest.mark.parametrize("change", ["ci", "addition", "removal"])
def test_unrelated_bookkeeping_does_not_starve_exact_deletion(branch_fixture, monkeypatch, moment, committed, change):
    branches, root, task, primary, remote, metadata, _ = branch_fixture
    other = null_records(branch_fixture, count=1)[0]
    path = other / "kanban.json"
    value = json.loads(path.read_text())
    value["repositories"][0]["pullRequests"] = [{"number": 23, "url": "https://github.com/example/demo/pull/23",
        "state": "merged", "ci": "pending", "taskLink": "T0002"}]
    path.write_text(json.dumps(value))
    git(root, "add", ".")
    git(root, "commit", "-m", "unrelated PR bookkeeping baseline")
    expected = {}
    local = git(primary, "show-ref")
    def mutate():
        if change == "ci":
            value["repositories"][0]["pullRequests"][0]["ci"] = "passed"
        elif change == "addition":
            value["repositories"].append({**value["repositories"][0], "featureBranch": "unrelated-absent"})
        else:
            value["repositories"] = []
        path.write_text(json.dumps(value))
        if committed:
            git(root, "add", ".")
            git(root, "commit", "-m", "unrelated background bookkeeping")
        expected.update({p: p.read_bytes() for folder in (task, other) for p in folder.iterdir()})
    at_boundary(monkeypatch, branches, moment, mutate)
    result = rows(branch_fixture, apply=True)
    row = next(row for row in result if row["ref"] == "refs/heads/t0001-feature")
    assert row["state"] == "deleted", result
    assert expected and all(p.read_bytes() == data for p, data in expected.items())
    assert git(primary, "show-ref") == local
    assert "refs/heads/t0001-feature" not in git(remote, "show-ref")
    assert git(remote, "rev-parse", "refs/heads/main")


@pytest.mark.parametrize("moment", ["effect", "provider", "final"])
@pytest.mark.parametrize("change", ["feature", "base", "new-task", "unknown-clone", "dirty-hidden"])
def test_fresh_discovery_preserves_genuine_late_claims(branch_fixture, monkeypatch, moment, change):
    branches, root, task, _, remote, metadata, _ = branch_fixture
    other = null_records(branch_fixture, count=1)[0]
    before = git(remote, "show-ref")
    def mutate():
        path = other / "kanban.json"
        value = json.loads(path.read_text())
        if change == "new-task":
            other_task = task.parent / "T0100-late"
            other_task.mkdir()
            (other_task / "checklist.md").write_text("## Status: 🟡 In progress\n")
            path = other_task / "kanban.json"
            value = deepcopy(metadata)
        else:
            record = value["repositories"][0]
            record["baseBranch" if change == "base" else "featureBranch"] = "t0001-feature"
            if change == "unknown-clone":
                record["name"] = "missing-relevant-clone"
        path.write_text(json.dumps(value))
        if change == "dirty-hidden":
            git(root, "add", ".")
            git(root, "commit", "-m", "new committed competing owner")
            path.unlink()  # The fresh committed scan must still see this claim.
    at_boundary(monkeypatch, branches, moment, mutate)
    result = rows(branch_fixture, apply=True)
    assert all(row["state"] != "deleted" for row in result), result
    assert git(remote, "show-ref") == before


def test_foreign_clone_rebinding_during_final_probes_preserves(branch_fixture, monkeypatch, tmp_path):
    branches, root, task, primary, remote, metadata, _ = branch_fixture
    other = null_records(branch_fixture, count=1)[0]
    clone = primary.parent / "alias"
    foreign = tmp_path / "foreign.git"
    git(primary, "clone", "--bare", str(remote), str(foreign))
    git(primary, "clone", str(foreign), str(clone))
    value = deepcopy(metadata)
    value["repositories"][0]["name"] = "alias"
    (other / "kanban.json").write_text(json.dumps(value))
    git(root, "add", ".")
    git(root, "commit", "-m", "same ref on a distinct origin")
    monkeypatch.setattr(branches, "provider_repository", lambda url: "foreign/demo" if url == str(foreign) else "example/demo")
    original = branches.repository
    calls = []
    def repository(budget, name, selected_root):
        result = original(budget, name, selected_root)
        if name == "alias":
            calls.append(True)
            if len(calls) == 3:  # final discovery's slow clone probe
                git(clone, "remote", "set-url", "origin", str(remote))
        return result
    monkeypatch.setattr(branches, "repository", repository)
    result = rows(branch_fixture, apply=True)
    assert all(row["state"] != "deleted" for row in result), result
    assert git(remote, "rev-parse", "refs/heads/t0001-feature")


@pytest.mark.parametrize("moment", ["effect", "provider", "final"])
def test_candidate_own_uncommitted_repository_bytes_still_preserve(branch_fixture, monkeypatch, moment):
    branches, _, task, _, remote, metadata, _ = branch_fixture
    before = git(remote, "show-ref")
    def mutate():
        metadata["repositories"][0]["deployTarget"] = "uncommitted candidate edit"
        (task / "kanban.json").write_text(json.dumps(metadata))
    at_boundary(monkeypatch, branches, moment, mutate)
    result = rows(branch_fixture, apply=True)
    assert all(row["state"] != "deleted" for row in result), result
    assert git(remote, "show-ref") == before


@pytest.mark.parametrize("change", ["ci", "remove", "new-claim"])
def test_foreign_exact_claims_remain_fresh_semantic_inputs(branch_fixture, monkeypatch, tmp_path, change):
    branches, root, _, primary, remote, metadata, _ = branch_fixture
    other = null_records(branch_fixture, count=1)[0]
    clone = primary.parent / "alias"
    foreign = tmp_path / "foreign.git"
    git(primary, "clone", "--bare", str(remote), str(foreign))
    git(primary, "clone", str(foreign), str(clone))
    value = deepcopy(metadata)
    value["repositories"][0]["name"] = "alias"
    path = other / "kanban.json"
    path.write_text(json.dumps(value))
    git(root, "add", ".")
    git(root, "commit", "-m", "foreign exact claim baseline")
    monkeypatch.setattr(branches, "provider_repository", lambda url: "foreign/demo" if url == str(foreign) else "example/demo")
    def mutate():
        if change == "ci":
            value["repositories"][0]["deployTarget"] = "unrelated foreign bookkeeping"
        elif change == "remove":
            value["repositories"] = []
        else:
            value["repositories"].append({**value["repositories"][0], "baseBranch": "t0001-feature", "featureBranch": None})
        path.write_text(json.dumps(value))
        if change == "remove":
            git(root, "add", ".")
            git(root, "commit", "-m", "removed foreign exact claim")
    at_boundary(monkeypatch, branches, "final", mutate)
    result = rows(branch_fixture, apply=True)
    candidate = next(row for row in result if row["task"].endswith("T0001-example"))
    assert candidate["state"] == ("deleted" if change == "ci" else "skipped"), result
