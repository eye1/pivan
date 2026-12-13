from remote_ci_receipt_compat import RecordRefusal
import remote_ci_receipt_compat as records
import json

import pytest

import task_retention_worktrees as worktrees
import task_completion
from source_setup import upsert_kanban


def test_pr_base_is_allocation_specific_not_first_repository_name():
    metadata = {"repositories": [
        {"name": "demo", "featureBranch": "first", "baseBranch": "main"},
        {"name": "demo", "featureBranch": "second", "baseBranch": "release"},
    ]}
    request = {"repository": {"name": "demo"}, "kind": "feature", "targetBranch": "second"}
    assert records.request_base_branch(metadata, request) == "release"
    request["targetBranch"] = "unknown"
    with pytest.raises(RecordRefusal, match="ambiguous PR allocation"):
        records.request_base_branch(metadata, request)


def test_branch_qualified_aliases_are_independent_competing_claims(resources):
    root, task, _, primary, target, _ = resources
    other = task.parent / "T0002-competing"
    other.mkdir()
    (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
    aliases = root / "scratch.noindex/E0005/T0002/source-allocations/demo"
    aliases.mkdir(parents=True)
    (aliases / "claim").symlink_to(target)
    claims = worktrees.PlanningClaims(root, [task, other])
    assert other in claims.targets[str(target)]
    resource = {"path": target, "metadata": {"name": "demo"}, "branch": "t0001-feature", "primary": primary}
    with pytest.raises(ValueError, match="another task"):
        worktrees.scheduled_shared_reference(root, task, resource, claims)
    with pytest.raises(ValueError, match="another task"):
        worktrees.shared_reference(root, task, resource, [task, other])


@pytest.fixture
def allocation_metadata(tmp_path):
    task = tmp_path / "epics/E0005-demo/T0001-example"
    task.mkdir(parents=True)
    (task / "kanban.json").write_text(json.dumps({"schemaVersion": 1, "repositories": [
        {"name": "demo", "featureBranch": "t0001-feature", "baseBranch": "origin/main"},
    ]}))
    return task


def test_setup_cas_preserves_concurrent_metadata_and_reports_conflict(allocation_metadata, monkeypatch):
    task = allocation_metadata
    original = task_completion.replace
    def concurrent(path, expected, content):
        value = json.loads(path.read_text())
        value["scheduler"] = {"stopRequested": True}
        path.write_text(json.dumps(value))
        return original(path, expected, content)
    monkeypatch.setattr(task_completion, "replace", concurrent)
    with pytest.raises(ValueError, match="Concurrent task write"):
        upsert_kanban(task, repo="demo", base="main", branch="second")
    saved = json.loads((task / "kanban.json").read_text())
    assert saved["scheduler"]["stopRequested"] is True
    assert len(saved["repositories"]) == 1


def test_exact_allocation_update_does_not_consume_unrelated_incomplete_row(allocation_metadata):
    task = allocation_metadata
    path = task / "kanban.json"
    metadata = json.loads(path.read_text())
    incomplete = {"name": "demo", "featureBranch": None, "baseBranch": None,
                  "deployTarget": None, "pullRequests": [], "opaque": "retained"}
    metadata["repositories"].insert(0, incomplete)
    path.write_text(json.dumps(metadata))
    assert upsert_kanban(task, repo="demo", base="main", branch="t0001-feature")
    saved = json.loads(path.read_text())["repositories"]
    assert saved[0] == incomplete and len(saved) == 2
    from kanban_transition_rules import ensure_repository
    assert ensure_repository({"repositories": saved}, "demo", "t0001-feature") is saved[1]
