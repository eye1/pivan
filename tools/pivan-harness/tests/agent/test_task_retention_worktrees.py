"""Real Git retention fixtures: removal never deletes local or remote branches."""
import fcntl
import json
import os
from datetime import timedelta
from pathlib import Path
import shutil
import subprocess

import pytest

from test_task_retention import workspace, git, NOW, retention  # noqa: F401
from test_rh_kanban_remote_ci import canonical
import task_retention_worktrees as worktrees
import task_worktree_owner as ownership


@pytest.fixture
def resources(workspace, tmp_path, monkeypatch, repository_seed):
    root, task, scratch = workspace
    repositories = tmp_path / "repositories"
    repositories.mkdir()
    primary = repositories / "demo"
    remote = tmp_path / "remote.git"
    seed_primary, seed_remote = repository_seed
    shutil.copytree(seed_remote, remote)
    shutil.copytree(seed_primary, primary)
    git(primary, "remote", "set-url", "origin", str(remote))
    worktree_root = tmp_path / "worktrees"
    path = worktree_root / "demo/t0001-feature"
    path.parent.mkdir(parents=True)
    # Registration embeds absolute paths and must be created fresh, not copied.
    git(primary, "worktree", "add", str(path), "t0001-feature")
    monkeypatch.setenv("PIVAN_REPOSITORIES_ROOT", str(repositories))
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(worktree_root))
    ownership.claim_new(path, task, created=True)
    metadata = canonical()
    metadata["currentLane"] = "Done"
    metadata["repositories"] = [{"name": "demo", "baseBranch": "main", "featureBranch": "t0001-feature",
                                 "deployTarget": None, "pullRequests": []}]
    (task / "kanban.json").write_text(json.dumps(metadata))
    (task / "checklist.md").write_text(f"## Status: ✅ Done\n**Closed at:** {retention.iso(NOW)}\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "repository association and current owner close")
    (scratch / "source-worktrees").mkdir()
    (scratch / "source-worktrees/demo").symlink_to(path, target_is_directory=True)
    (scratch / "source-worktree").symlink_to(path, target_is_directory=True)
    return root, task, scratch, primary, path, metadata


def close_scratch(resources):
    from test_terminal_worktree_retention import close
    root, task, _, _, _, metadata = resources
    close(root, task, metadata, NOW)


@pytest.mark.parametrize("action", ["partial", "timeout", "contended"])
def test_physical_effect_notifies_before_partial_failure_and_refuses_contention(resources, monkeypatch, action):
    root, task, scratch, primary, path, _ = resources
    deep = path / "content/nested/deep"
    deep.mkdir(parents=True)
    (deep / "gone").write_bytes(b"x" * 65536)
    (deep / "keep").write_bytes(b"y" * 8192)
    old_root = path.stat()
    old_child = (path / "content").stat()
    held = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    if action == "contended":
        fcntl.flock(held, fcntl.LOCK_SH | fcntl.LOCK_NB)
    calls = []
    real_run = subprocess.run

    def run(args, **kwargs):
        if args[:3] == ["git", "-C", str(primary)] and args[3:5] == ["worktree", "remove"]:
            assert args[-1] == str(path)
            assert path.stat().st_mtime_ns > old_root.st_mtime_ns
            # The native scanner cannot begin/commit while the owner can mutate.
            with pytest.raises(BlockingIOError):
                fcntl.flock(held, fcntl.LOCK_SH | fcntl.LOCK_NB)
            calls.append(args)
            (deep / "gone").unlink()
            if action == "timeout":
                raise subprocess.TimeoutExpired(args, 60)
            return subprocess.CompletedProcess(args, 1, "", "deterministic partial effect")
        return real_run(args, **kwargs)

    monkeypatch.setattr(worktrees.subprocess, "run", run)
    try:
        result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
        assert result["counts"]["failed"] == 1, result
        assert path.stat().st_ino == old_root.st_ino
        assert (path / "content").stat().st_mtime_ns == old_child.st_mtime_ns
        assert (deep / "keep").read_bytes() == b"y" * 8192
        if action == "contended":
            assert not calls and (deep / "gone").exists()
            assert path.stat().st_mtime_ns == old_root.st_mtime_ns
        else:
            assert len(calls) == 1 and not (deep / "gone").exists()
            fcntl.flock(held, fcntl.LOCK_SH | fcntl.LOCK_NB)  # owner released on error
    finally:
        os.close(held)


def test_expired_merged_worktree_and_scratch_removed_branches_unchanged(resources):
    close_scratch(resources)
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
    close_scratch(resources)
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
        assert result["counts"]["deleted"] == 1, result  # Scratch expires independently.
        assert path.exists() and not scratch.exists()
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
    close_scratch(resources)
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
    assert result["items"][0]["reason"] == "current canonical Closed at"
    assert git(primary, "show", "t0001-feature:source.txt") == "new unpushed work"


def test_failed_scheduled_git_removal_does_not_protect_expired_scratch(resources, monkeypatch):
    close_scratch(resources)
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
    assert path.exists() and not scratch.exists()
    ledger = json.loads((root / "tmp/.pivan-maintenance/retention-v1.json").read_text())
    assert any(row["state"] == "failed" and row.get("resource") == "worktree" for row in ledger["reports"])
    # Resource-first orchestration removes scratch before physical planning;
    # the later worktree refusal must not undo or conceal that independent effect.
    assert any(row["state"] == "deleted" and row.get("resource") is None for row in ledger["reports"])
    assert ledger["reports"][-1]["state"] == "failed"
