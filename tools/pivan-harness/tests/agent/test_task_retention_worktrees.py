"""Real Git retention fixtures: removal never deletes local or remote branches."""
import json
from datetime import timedelta
from pathlib import Path
import subprocess

import pytest

from test_task_retention import workspace, git, NOW, retention  # noqa: F401
from test_rh_kanban_remote_ci import canonical
import task_retention_worktrees as worktrees
import task_worktree_owner as ownership


@pytest.fixture
def resources(workspace, tmp_path, monkeypatch):
    root, task, scratch = workspace
    repositories = tmp_path / "repositories"
    repositories.mkdir()
    primary = repositories / "demo"
    remote = tmp_path / "remote.git"
    git(tmp_path, "init", "--bare", str(remote))
    git(tmp_path, "clone", str(remote), str(primary))
    git(primary, "config", "user.name", "Retention test")
    git(primary, "config", "user.email", "retention@example.invalid")
    git(primary, "switch", "-c", "main")
    (primary / "source.txt").write_text("base\n")
    git(primary, "add", ".")
    git(primary, "commit", "-m", "base")
    git(primary, "push", "origin", "main")
    worktree_root = tmp_path / "worktrees"
    path = worktree_root / "demo/t0001-feature"
    path.parent.mkdir(parents=True)
    git(primary, "worktree", "add", "-b", "t0001-feature", str(path), "main")
    (path / "source.txt").write_text("delivered feature\n")
    git(path, "commit", "-am", "feature")
    git(primary, "merge", "--no-ff", "t0001-feature", "-m", "merged")
    git(primary, "push", "origin", "main", "t0001-feature")
    monkeypatch.setenv("PIVAN_REPOSITORIES_ROOT", str(repositories))
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(worktree_root))
    ownership.claim_new(path, task, created=True)
    metadata = canonical()
    metadata["currentLane"] = "Done"
    metadata["repositories"] = [{"name": "demo", "baseBranch": "main", "featureBranch": "t0001-feature",
                                 "deployTarget": None, "pullRequests": []}]
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "repository association")
    (scratch / "source-worktrees").mkdir()
    (scratch / "source-worktrees/demo").symlink_to(path, target_is_directory=True)
    (scratch / "source-worktree").symlink_to(path, target_is_directory=True)
    return root, task, scratch, primary, path, metadata


def test_expired_merged_worktree_and_scratch_removed_branches_unchanged(resources):
    root, task, scratch, primary, path, _ = resources
    local = git(primary, "for-each-ref", "--format=%(refname):%(objectname)")
    remote = git(primary, "ls-remote", "--refs", "origin")
    retention.sweep(root, apply=True, now=NOW)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert result["counts"]["deleted"] == 2, result  # separate physical and scratch rows
    assert result["items"][0]["removedWorktreeCount"] == 1
    assert not path.exists() and not scratch.exists()
    assert (task / "checklist.md").is_file()
    assert git(primary, "for-each-ref", "--format=%(refname):%(objectname)") == local
    assert git(primary, "ls-remote", "--refs", "origin") == remote
    assert (primary / "source.txt").read_text() == "delivered feature\n"


@pytest.mark.parametrize("protection", ["dirty", "untracked", "legacy", "closed-pr", "shared-reference"])
def test_fallback_discards_contents_but_never_overrides_ownership(resources, protection):
    root, task, scratch, primary, path, metadata = resources
    if protection == "dirty":
        (path / "source.txt").write_text("uncommitted work")
    elif protection == "untracked":
        (path / "untracked.txt").write_text("preserve")
    elif protection == "legacy":
        (ownership.registration(path) / ownership.NAME).unlink()
        ownership.bind(path, root, task, created=False)
        ownership.claim_new(path, task, created=True)
        assert ownership.owner(path)["exclusive"] is False
    elif protection == "closed-pr":
        metadata["repositories"][0]["pullRequests"] = [{"number": 1, "url": "https://github.com/example/demo/pull/1",
            "state": "CLOSED", "ci": "unknown", "taskLink": str(task / "checklist.md")}]
        (task / "kanban.json").write_text(json.dumps(metadata))
        git(root, "add", ".")
        git(root, "commit", "-m", "closed unmerged PR")
    else:
        other = task.parent / "T0002-other"
        other.mkdir()
        (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
        (other / "kanban.json").write_text(json.dumps(metadata))
        git(root, "add", ".")
        git(root, "commit", "-m", "conflicting reference")
    retention.sweep(root, apply=True, now=NOW)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    if protection in ("dirty", "untracked", "closed-pr"):
        assert result["counts"]["deleted"] == 2, result
        assert not path.exists() and not scratch.exists()
    else:
        assert result["counts"]["deleted"] == 0, result
        assert path.exists() and (scratch / "source-worktree").is_symlink()
    assert git(primary, "branch", "--list", "t0001-feature")


def test_ownership_refuses_other_workspace_and_task(resources, tmp_path):
    root, task, _, _, path, _ = resources
    other_root = tmp_path / "other-workspace"
    other_task = other_root / "epics/E0005-demo/T0001-example"
    other_task.mkdir(parents=True)
    (other_task / "checklist.md").write_text("## Status: ✅ Done\n")
    with pytest.raises(ValueError, match="another workspace/task"):
        ownership.bind(path, other_root, other_task, created=False)
    assert ownership.owner(path)["workspace"] == str(root)


def test_fallback_discards_unpushed_contents_without_deleting_the_ref(resources, monkeypatch):
    root, task, scratch, primary, path, _ = resources
    (path / "source.txt").write_text("new unpushed work\n")
    git(path, "commit", "-am", "unpushed")
    real_run = subprocess.run
    def run(args, **kwargs):
        if args[0] == "gh":
            return subprocess.CompletedProcess(args, 0, "[]", "")
        return real_run(args, **kwargs)
    monkeypatch.setattr(worktrees.subprocess, "run", run)
    retention.sweep(root, apply=True, now=NOW)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert result["counts"]["deleted"] == 2, result
    assert not path.exists() and not scratch.exists()
    assert result["items"][0]["reason"] == "first-observed grace"
    assert git(primary, "show", "t0001-feature:source.txt") == "new unpushed work"


def test_failed_scheduled_git_removal_reports_failure_and_keeps_aliases(resources, monkeypatch):
    root, task, scratch, primary, path, _ = resources
    real_run = subprocess.run
    def run(args, **kwargs):
        if args[:3] == ["git", "-C", str(primary)] and args[3:5] == ["worktree", "remove"]:
            return subprocess.CompletedProcess(args, 1, "", "fixture removal refusal")
        return real_run(args, **kwargs)
    monkeypatch.setattr(worktrees.subprocess, "run", run)
    retention.sweep(root, apply=True, now=NOW)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert result["counts"]["failed"] == 1, result
    assert path.exists() and scratch.exists()
    ledger = json.loads((root / "tmp/.pivan-maintenance/retention-v1.json").read_text())
    assert any(row["state"] == "failed" and row.get("resource") == "worktree" for row in ledger["reports"])
    assert ledger["reports"][-1]["state"] == "skipped"  # scratch preserved independently
