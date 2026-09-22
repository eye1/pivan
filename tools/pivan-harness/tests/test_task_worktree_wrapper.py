"""Portable coverage for the repo wrapper, independent of Node/Vitest.

All allocation/deletion targets are fixture-owned; never resolve operator roots.
The equivalent Vitest cases remain in taskHelperScripts.test.ts.
"""
import os
from pathlib import Path
import shutil
import subprocess

import pytest


ROOT = Path(__file__).resolve().parents[3]
WRAPPER = ROOT / "scripts/task_worktree.sh"


@pytest.fixture
def fixture(tmp_path):
    home = tmp_path / "home with spaces"
    home.mkdir()
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    repo = workspace / "repos/pivan"
    repo.mkdir(parents=True)
    root = home / "Library/Application Support/com.pivan.app/worktrees"
    env = {
        key: value for key, value in os.environ.items()
        if not key.startswith(("PIVAN_", "GIT_")) and key not in {"BASH_ENV", "ENV"}
    }
    env.update(HOME=str(home), GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")

    def git(*args):
        return subprocess.run(["git", "-C", str(repo), *map(str, args)], env=env,
                              text=True, capture_output=True, check=True)

    git("init", "-b", "main")
    git("config", "user.name", "Fixture")
    git("config", "user.email", "fixture@example.invalid")
    (repo / "README.md").write_text("fixture\n")
    git("add", ".")
    git("commit", "-qm", "fixture")

    def run(*args):
        return subprocess.run(
            ["/bin/bash", str(WRAPPER), "--harness-root", str(workspace),
             "--repo-path", str(repo), "--root", str(root), "--base", "main",
             "--no-fetch", *map(str, args)],
            cwd=workspace, env=env, text=True, capture_output=True,
        )

    return repo, root, git, run, env


def test_dry_run_absolute_spaced_path_and_default_branch_prefix(fixture):
    repo, root, _, run, _ = fixture
    result = run("--dry-run", "--task", "T1009-wrapper")
    assert result.returncode == 0, result.stderr
    assert "Feature branch: e0007-t1009-wrapper" in result.stdout
    assert str(root / "pivan/e0007-t1009-wrapper") in result.stdout
    assert "Would ensure Spotlight marker:" in result.stdout
    assert ".metadata_never_index" in result.stdout
    assert "worktree add -b e0007-t1009-wrapper" in result.stdout
    assert "git -C" in result.stdout
    assert str(repo / "repos/_worktrees") not in result.stdout
    assert not root.exists()


def test_allocation_creates_markers_before_worktree_content(fixture):
    _, root, git, run, _ = fixture
    result = run("--task", "T1009-wrapper")
    assert result.returncode == 0, result.stderr
    worktree = root / "pivan/e0007-t1009-wrapper"
    assert str(worktree) in result.stdout
    assert str(worktree) in git("worktree", "list", "--porcelain").stdout
    for marker in (root / ".metadata_never_index", root / "pivan/.metadata_never_index"):
        assert marker.is_file()
        assert marker.stat().st_mtime_ns <= (worktree / "README.md").stat().st_mtime_ns


def test_explicit_root_overrides_environment(fixture, tmp_path):
    _, _, _, run, env = fixture
    explicit = tmp_path / "explicit worktrees"
    env["PIVAN_WORKTREE_ROOT"] = str(tmp_path / "unused env root")
    result = run("--dry-run", "--task", "T1009-wrapper", "--root", explicit)
    assert result.returncode == 0, result.stderr
    assert str(explicit / "pivan/e0007-t1009-wrapper") in result.stdout
    assert env["PIVAN_WORKTREE_ROOT"] not in result.stdout
    assert "Library/Application Support" not in result.stdout


def test_dirty_primary_is_refused_without_allocating(fixture):
    repo, root, _, run, _ = fixture
    (repo / "dirty.txt").write_text("dirty\n")
    result = run("--check", "--task", "T1009-dirty")
    assert result.returncode != 0
    assert "primary checkout has uncommitted changes" in result.stderr
    assert not root.exists()


@pytest.fixture
def leftovers(fixture):
    _, root, git, run, _ = fixture
    parent = root / "pivan"
    parent.mkdir(parents=True)
    registered = parent / "e0007-t0001-active-worktree"
    stale = parent / "e0007-t0002-stale-leftover"
    preserved = parent / "e0007-t0003-preserve-git-dir"
    git("worktree", "add", "-b", registered.name, registered)
    (stale / ".vite").mkdir(parents=True)
    preserved.mkdir()
    (preserved / ".git").write_text("gitdir: /fixture-only/nonexistent\n")
    return parent, registered, stale, preserved, run


def test_list_leftovers_preserves_everything(leftovers):
    parent, registered, stale, preserved, run = leftovers
    result = run("--list-leftovers", "--worktree-root", parent)
    assert result.returncode == 0, result.stderr
    assert "PRESERVE registered: " + registered.name in result.stdout
    assert "LEFTOVER no-git: " + stale.name in result.stdout
    assert "PRESERVE has-git: " + preserved.name in result.stdout
    assert "SUMMARY preserved=2 leftovers=1 deleted=0 skipped=0" in result.stdout
    assert all(path.exists() for path in (registered, stale, preserved))


def test_delete_only_eligible_leftovers(leftovers):
    parent, registered, stale, preserved, run = leftovers
    result = run("--delete-leftovers", "--worktree-root", parent)
    assert result.returncode == 0, result.stderr
    assert "DELETE leftover: " + stale.name in result.stdout
    assert "SUMMARY preserved=2 leftovers=1 deleted=1 skipped=0" in result.stdout
    assert registered.exists() and preserved.exists()
    assert not stale.exists()


def test_ambiguous_child_refuses_all_deletion(leftovers, tmp_path):
    parent, registered, stale, preserved, run = leftovers
    outside = tmp_path / "outside fixture target"
    outside.mkdir()
    sentinel = outside / "keep.txt"
    sentinel.write_text("keep\n")
    (parent / "e0007-t0004-ambiguous-symlink").symlink_to(outside, target_is_directory=True)
    result = run("--delete-leftovers", "--worktree-root", parent)
    assert result.returncode != 0
    assert "SKIP ambiguous-symlink: e0007-t0004-ambiguous-symlink" in result.stdout
    assert "ambiguous worktree-root children were found; refusing deletion" in result.stderr
    assert all(path.exists() for path in (registered, stale, preserved))
    assert sentinel.read_text() == "keep\n"


@pytest.mark.parametrize("helper_state", ["missing", "nonexecutable", "available"])
def test_wrapper_helper_boundary_and_argument_forwarding(fixture, tmp_path, helper_state):
    *_, env = fixture
    root = tmp_path / "copied repo with spaces"
    wrapper = root / "scripts/task_worktree.sh"
    wrapper.parent.mkdir(parents=True)
    shutil.copy2(WRAPPER, wrapper)
    helper = root / "tools/pivan-harness/runtime/agent/rh-task-worktree.sh"
    if helper_state != "missing":
        helper.parent.mkdir(parents=True)
        helper.write_text('#!/bin/bash\nprintf "%s\\n" "$@"\nexit 23\n')
        helper.chmod(0o755 if helper_state == "available" else 0o644)
    result = subprocess.run(
        ["/bin/bash", str(wrapper), "--branch", "feature with spaces", "--dry-run"],
        cwd=tmp_path, env=env, text=True, capture_output=True,
    )
    if helper_state == "available":
        assert result.returncode == 23
        assert result.stdout.splitlines() == [
            "--repo", "pivan", "--branch-prefix", "e0007-",
            "--branch", "feature with spaces", "--dry-run",
        ]
    else:
        assert result.returncode == 1
        assert "canonical task worktree helper is unavailable: " + str(helper) in result.stderr
