"""Candidate-local essential metadata, preserving positive claims and bindings."""
from copy import deepcopy
import json

import pytest

from test_origin_branch_retention import branch_fixture, rows  # noqa: F401
from test_task_retention import workspace, git, retention  # noqa: F401
from test_origin_branch_history import null_records


@pytest.mark.parametrize("association", ["exact", "custom", "named"])
@pytest.mark.parametrize("base", [None, "", "origin/", False, [], {}, "missing"])
def test_selected_incomplete_base_preserves(branch_fixture, association, base):
    _, _, task, primary, remote, metadata, _ = branch_fixture
    repo = metadata["repositories"][0]
    if association == "custom":
        git(primary, "push", "origin", ":t0001-feature", "main:custom-feature")
        repo["featureBranch"] = "custom-feature"
    elif association == "named":
        repo["featureBranch"] = None
    if base == "missing":
        del repo["baseBranch"]
    else:
        repo["baseBranch"] = base
    (task / "kanban.json").write_text(json.dumps(metadata))
    before = git(remote, "show-ref")
    result = rows(branch_fixture, apply=True)
    assert result and all(row["state"] == "skipped" for row in result), result
    assert "essential" in result[0]["reason"], result
    assert git(remote, "show-ref") == before


@pytest.mark.parametrize("feature", [None, "", "t0001-followup", False, 7, [], {}])
def test_named_selected_feature_type_is_validated(branch_fixture, feature):
    _, _, task, primary, remote, metadata, _ = branch_fixture
    metadata["repositories"][0]["featureBranch"] = feature
    (task / "kanban.json").write_text(json.dumps(metadata))
    before = git(remote, "show-ref")
    result = rows(branch_fixture, apply=True)
    valid = feature is None or isinstance(feature, str)
    assert result[0]["state"] == ("deleted" if valid else "skipped"), result
    if not valid:
        assert "essential" in result[0]["reason"], result
        assert git(remote, "show-ref") == before
    assert bool(git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")) is (not valid)


@pytest.mark.parametrize("resolved", [False, True])
@pytest.mark.parametrize("claim", ["none", "feature", "base"])
def test_incomplete_alias_is_exact_claim_conservative(branch_fixture, resolved, claim):
    _, _, _, primary, remote, *_ = branch_fixture
    other = null_records(branch_fixture, 1)[0]
    path = other / "kanban.json"
    metadata = json.loads(path.read_text())
    metadata["repositories"][0].update(name="alias", baseBranch=None, featureBranch=None)
    if resolved:
        git(primary.parent, "clone", str(remote), str(primary.parent / "alias"))
    if claim == "feature":
        metadata["repositories"][0]["featureBranch"] = "t0001-feature"
    elif claim == "base":
        metadata["repositories"][0]["baseBranch"] = "origin/t0001-feature"
    path.write_text(json.dumps(metadata))
    before = path.read_bytes(), git(primary, "show-ref"), (primary / ".git/config").read_bytes()
    result = rows(branch_fixture, apply=True)
    candidate = next(row for row in result if row.get("ref") == "refs/heads/t0001-feature")
    assert candidate["state"] == ("deleted" if claim == "none" else "skipped"), result
    assert bool(git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")) is (claim != "none")
    assert (path.read_bytes(), git(primary, "show-ref"), (primary / ".git/config").read_bytes()) == before


@pytest.mark.parametrize("competing", [False, True])
def test_independent_provider_groups_keep_local_claims(branch_fixture, monkeypatch, competing):
    branches, _, task, primary, remote, metadata, _ = branch_fixture
    other_remote = remote.with_name("other.git")
    git(primary.parent, "init", "--bare", str(other_remote))
    alias = primary.parent / "other"
    git(primary.parent, "clone", str(remote), str(alias))
    git(alias, "remote", "set-url", "origin", str(other_remote))
    git(alias, "push", "origin", "refs/remotes/origin/main:refs/heads/main",
        "refs/remotes/origin/t0001-feature:refs/heads/t0001-feature")
    # The second verified provider has its own valid owner and incomplete rows.
    metadata["repositories"].append({**metadata["repositories"][0], "name": "other"})
    (task / "kanban.json").write_text(json.dumps(metadata))
    other = null_records(branch_fixture, 1)[0]
    value = deepcopy(metadata)
    value["repositories"] = [{"name": "other", "baseBranch": None,
                               "featureBranch": "t0001-feature" if competing else None}]
    (other / "kanban.json").write_text(json.dumps(value))
    monkeypatch.setattr(branches, "provider_repository", lambda url: "example/other" if url == str(other_remote) else "example/demo")
    monkeypatch.setattr(branches, "api", lambda budget, repo, endpoint: {
        "id": 2 if repo == alias else 1, "full_name": endpoint.removeprefix("repos/"), "default_branch": "main"})
    result = rows(branch_fixture, apply=True)
    assert any(row.get("repository") == "demo" and row["state"] == "deleted" for row in result), result
    assert any(row.get("repository") == "other" and row["state"] == ("skipped" if competing else "deleted")
               for row in result), result
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    assert bool(git(alias, "ls-remote", "origin", "refs/heads/t0001-feature")) is competing
