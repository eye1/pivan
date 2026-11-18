"""Allocation metadata/PR/retention compatibility without live resource effects."""
import json
import runpy
from pathlib import Path

import pytest

from test_task_retention import workspace, retention, NOW, git  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
from test_rh_kanban_remote_ci import mod as remote_ci
import task_retention_worktrees as worktrees
import task_completion


def test_pr_base_is_allocation_specific_not_first_repository_name():
    metadata = {"repositories": [
        {"name": "demo", "featureBranch": "first", "baseBranch": "main"},
        {"name": "demo", "featureBranch": "second", "baseBranch": "release"},
    ]}
    request = {"repository": {"name": "demo"}, "kind": "feature", "targetBranch": "second"}
    assert remote_ci.request_base_branch(metadata, request) == "release"
    request["targetBranch"] = "unknown"
    with pytest.raises(SystemExit, match="ambiguous PR allocation"):
        remote_ci.request_base_branch(metadata, request)


def test_branch_qualified_aliases_are_independent_competing_claims(resources):
    root, task, _, primary, target, _ = resources
    other = task.parent / "T0002-competing"
    other.mkdir()
    (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
    aliases = root / "tmp/E0005/T0002/source-allocations/demo"
    aliases.mkdir(parents=True)
    (aliases / "claim").symlink_to(target)
    claims = worktrees.PlanningClaims(root, [task, other])
    assert other in claims.targets[str(target)]
    resource = {"path": target, "metadata": {"name": "demo"}, "branch": "t0001-feature", "primary": primary}
    with pytest.raises(ValueError, match="another task"):
        worktrees.scheduled_shared_reference(root, task, resource, claims)
    with pytest.raises(ValueError, match="another task"):
        worktrees.shared_reference(root, task, resource, [task, other])


def test_setup_cas_preserves_concurrent_metadata_and_reports_conflict(resources, monkeypatch):
    _, task, _, _, _, _ = resources
    module = runpy.run_path(str(Path(worktrees.__file__).with_name("rh-task-source-setup.py")))
    original = task_completion.replace
    def concurrent(path, expected, content):
        value = json.loads(path.read_text())
        value["scheduler"] = {"stopRequested": True}
        path.write_text(json.dumps(value))
        return original(path, expected, content)
    monkeypatch.setattr(task_completion, "replace", concurrent)
    with pytest.raises(ValueError, match="Concurrent task write"):
        module["upsert_kanban"](task, repo="demo", base="main", branch="second")
    saved = json.loads((task / "kanban.json").read_text())
    assert saved["scheduler"]["stopRequested"] is True
    assert len(saved["repositories"]) == 1


def test_exact_allocation_update_does_not_consume_unrelated_incomplete_row(resources):
    _, task, _, _, _, metadata = resources
    incomplete = {"name": "demo", "featureBranch": None, "baseBranch": None,
                  "deployTarget": None, "pullRequests": [], "opaque": "retained"}
    metadata["repositories"].insert(0, incomplete)
    (task / "kanban.json").write_text(json.dumps(metadata))
    module = runpy.run_path(str(Path(worktrees.__file__).with_name("rh-task-source-setup.py")))
    assert module["upsert_kanban"](task, repo="demo", base="main", branch="t0001-feature")
    saved = json.loads((task / "kanban.json").read_text())["repositories"]
    assert saved[0] == incomplete and len(saved) == 2
    from kanban_transition import ensure_repository
    assert ensure_repository({"repositories": saved}, "demo", "t0001-feature") is saved[1]
