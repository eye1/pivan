"""Narrow real-Git guarantees; policy matrices live in cheap clock tests."""
import json
from datetime import timedelta
import subprocess

import pytest

from test_task_retention import workspace, git, NOW, retention  # noqa: F401
from test_rh_kanban_remote_ci import canonical
import task_retention_scheduled_worktrees as scheduled
import task_worktree_owner as ownership


@pytest.fixture
def resources(workspace, tmp_path, monkeypatch):
    # Also used by the independent manual Sources-removal tests: delivered/clean.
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


@pytest.mark.parametrize("status", ["✅ Done", "❌ Cancelled"])
def test_whole_directory_disposal_at_24h_preserves_refs_primary_and_outside(resources, monkeypatch, status):
    root, task, scratch, primary, path, metadata = resources
    (task / "checklist.md").write_text(f"## Status: {status}\n")
    metadata["repositories"][0]["pullRequests"] = [{"number": 1,
        "url": "https://github.com/example/demo/pull/1", "state": "CLOSED", "ci": "unknown",
        "taskLink": str(task / "checklist.md")}]
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "terminal disposable work")
    (path / "source.txt").write_text("new unpushed work\n")
    git(path, "commit", "-am", "unpushed")
    (path / "source.txt").write_text("dirty tracked work")
    (path / "untracked.txt").write_text("disposable")
    (path / ".gitignore").write_text("ignored/\n")
    (path / "ignored").mkdir()
    (path / "ignored/cache.pkg").write_text("disposable worktree distribution")
    outside = primary.parent / "outside"
    outside.mkdir()
    (outside / "sentinel").write_text("preserved")
    (path / "outside-alias").symlink_to(outside, target_is_directory=True)
    admin = ownership.registration(path)
    refs = git(primary, "show-ref")
    remote = git(primary, "ls-remote", "--refs", "origin")
    real_run = subprocess.run
    def run(args, **kwargs):
        assert args[0] != "gh", "scheduled cleanup must not probe delivery"
        assert "ls-remote" not in args
        assert not (args[:3] == ["git", "-C", str(path)] and "status" in args)
        return real_run(args, **kwargs)
    monkeypatch.setattr(scheduled.subprocess, "run", run)
    first = retention.sweep(root, apply=True, now=NOW)
    assert first["nextWorktreeSweepAt"] == retention.iso(NOW + timedelta(hours=24))
    before = retention.sweep(root, apply=True, now=NOW + timedelta(hours=24, microseconds=-1))
    assert path.exists() and before["items"][0]["state"] == "retained"
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=24))
    assert result["items"][0]["removedWorktreeCount"] == 1, result
    assert not path.exists() and not admin.exists()
    assert scratch.exists() and (scratch / "evidence.pkg").exists()
    assert (outside / "sentinel").read_text() == "preserved"
    assert (primary / "source.txt").read_text() == "delivered feature\n"
    assert (task / "checklist.md").exists() and git(primary, "show-ref") == refs
    monkeypatch.setattr(scheduled.subprocess, "run", real_run)
    assert git(primary, "ls-remote", "--refs", "origin") == remote
    repeated = retention.sweep(root, apply=True, now=NOW + timedelta(hours=25))
    assert repeated["counts"]["failed"] == 0 and repeated["nextWorktreeSweepAt"] is None
    expired = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert not scratch.exists() and expired["counts"]["deleted"] == 1


@pytest.mark.parametrize("protection", ["legacy", "shared-reference", "redirected"])
def test_target_protection_keeps_worktree_and_aliases(resources, protection):
    root, task, scratch, primary, path, metadata = resources
    if protection == "legacy":
        (ownership.registration(path) / ownership.NAME).unlink()
        ownership.bind(path, root, task, created=False)
        ownership.claim_new(path, task, created=True)
        assert ownership.owner(path)["exclusive"] is False
    elif protection == "redirected":
        moved = path.with_name("moved")
        path.rename(moved)
        path.symlink_to(moved, target_is_directory=True)
    else:
        other = task.parent / "T0002-other"
        other.mkdir()
        (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
        (other / "kanban.json").write_text(json.dumps(metadata))
        git(root, "add", ".")
        git(root, "commit", "-m", "conflicting reference")
    retention.sweep(root, apply=True, now=NOW)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert result["counts"]["deleted"] == 0, result
    assert path.exists() and (scratch / "source-worktree").is_symlink()
    assert git(primary, "branch", "--list", "t0001-feature")


def test_incomplete_records_do_not_veto_exclusive_receipt_and_inventory_finds_all_owned(resources):
    root, task, scratch, primary, path, metadata = resources
    # No branch/alias clue is required when an exclusive receipt proves ownership.
    metadata["repositories"][0]["featureBranch"] = None
    (task / "kanban.json").write_text(json.dumps(metadata))
    other = task.parent / "T0002-other"
    other.mkdir()
    (other / "checklist.md").write_text("## Status: ✅ Done\n")
    (other / "kanban.json").write_text(json.dumps(metadata))
    second = path.with_name("another-owned")
    git(primary, "worktree", "add", "-b", "another-owned", str(second), "main")
    ownership.claim_new(second, task, created=True)
    (scratch / "source-worktree").unlink()
    (scratch / "source-worktrees/demo").unlink()
    git(root, "add", ".")
    git(root, "commit", "-m", "incomplete historical catalogs")
    refs = git(primary, "show-ref")
    retention.sweep(root, apply=True, now=NOW)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=24))
    assert result["items"][0]["removedWorktreeCount"] == 2, result
    assert not path.exists() and not second.exists() and scratch.exists()
    assert git(primary, "show-ref") == refs


def test_ownership_refuses_other_workspace_and_task(resources, tmp_path):
    root, task, _, _, path, _ = resources
    other_root = tmp_path / "other-workspace"
    other_task = other_root / "epics/E0005-demo/T0001-example"
    other_task.mkdir(parents=True)
    (other_task / "checklist.md").write_text("## Status: ✅ Done\n")
    with pytest.raises(ValueError, match="another workspace/task"):
        ownership.bind(path, other_root, other_task, created=False)
    assert ownership.owner(path)["workspace"] == str(root)


def test_failed_scheduled_git_removal_reports_failure_and_keeps_aliases(resources, monkeypatch):
    root, task, scratch, primary, path, _ = resources
    real_run = subprocess.run
    def run(args, **kwargs):
        if args[:3] == ["git", "-C", str(primary)] and args[3:5] == ["worktree", "remove"]:
            return subprocess.CompletedProcess(args, 1, "", "fixture removal refusal")
        return real_run(args, **kwargs)
    monkeypatch.setattr(scheduled.subprocess, "run", run)
    retention.sweep(root, apply=True, now=NOW)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=24))
    assert result["counts"]["failed"] == 1, result
    assert path.exists() and scratch.exists() and result["nextWorktreeSweepAt"] is None
    ledger = json.loads((root / "tmp/.pivan-maintenance/retention-v1.json").read_text())
    assert ledger["reports"][-1]["state"] == "failed"


def test_mutation_boundary_reopen_blocks_stale_removal(resources):
    root, task, _, _, path, _ = resources
    proof = scheduled.inspect(root, task, path, retention.canonical_tasks(root))
    def reopened():
        raise ValueError("task state changed before worktree removal")
    with pytest.raises(ValueError, match="task state changed"):
        scheduled.remove(root, task, path, proof, retention.canonical_tasks(root), guard=reopened)
    assert path.exists()


def test_primary_outside_and_substituted_target_are_rejected(resources):
    root, task, scratch, primary, path, _ = resources
    for invalid in (primary, root, scratch, path.parent):
        with pytest.raises(ValueError):
            scheduled.inspect(root, task, invalid, retention.canonical_tasks(root))
    proof = scheduled.inspect(root, task, path, retention.canonical_tasks(root))
    def substitute():
        path.rename(path.with_name("saved"))
        path.mkdir()
    with pytest.raises(ValueError, match="target changed"):
        scheduled.remove(root, task, path, proof, retention.canonical_tasks(root), guard=substitute)
    assert path.exists() and path.with_name("saved").exists()
