"""Real local Git isolation and pre-write finalizer safety; no remote/service doubles."""
from __future__ import annotations

import fcntl
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

import task_content as content
from test_rh_task_finalize import HARNESS_ROOT, add_dependent_task, finish, make_workspace, mod


@pytest.fixture(autouse=True)
def isolated_diagnostics(tmp_path, monkeypatch):
    # Keep exact workspace-byte assertions independent of observational output.
    monkeypatch.setenv("PIVAN_STATE_LOG_DIR", str(tmp_path.parent / (tmp_path.name + "-diagnostics")))


def git(root, *args):
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, check=True)
    return result.stdout


def put(path, text="retained input\n"):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


def retain(root, path):
    git(root, "add", "--", str(path))
    git(root, "commit", "-qm", "Fixture content")


def view(task):
    with content.index_lock(task.parents[2]) as (index, _, _):
        return content.inspect(task, task.parents[2], index)


def saved(root):
    return {str(p.relative_to(root)): p.read_bytes() for p in root.rglob("*")
            if p.is_file() and ".git" not in p.relative_to(root).parts}


@pytest.mark.parametrize("change", ["new", "nested", "staged", "modified", "deleted", "rename", "ignored", "tracked-ignored"])
@pytest.mark.parametrize("dry_run", [False, True])
def test_own_dirty_content_refuses_before_every_close_effect(tmp_path, monkeypatch, change, dry_run):
    task = make_workspace(tmp_path)
    path = put(task / "content/input.md")
    if change not in {"new", "nested", "staged", "ignored"}:
        retain(tmp_path, path)
    if change == "nested":
        path.unlink()
        put(task / "content/deep/input.md")
    elif change == "staged":
        git(tmp_path, "add", "--", str(path))
    elif change in {"modified", "tracked-ignored"}:
        path.write_text("changed\n")
    elif change == "deleted":
        path.unlink()
        path.parent.rmdir()  # Missing root still contains a tracked deletion.
    elif change == "rename":
        git(tmp_path, "mv", str(path), str(path.with_name("renamed.md")))
    if change in {"ignored", "tracked-ignored"}:
        put(tmp_path / ".gitignore", "input.md\n")
    dependent = add_dependent_task(tmp_path, blockers=["E9999/T0999 — content prerequisite"])
    before = saved(tmp_path)
    monkeypatch.setattr(mod, "register_base_remote_ci", lambda *a: pytest.fail("guard must precede enrollment"))
    monkeypatch.setattr(mod, "unblock_dependents", lambda *a: pytest.fail("guard must precede unblocking"))
    monkeypatch.setattr(mod, "run_index_row_sync", lambda *a: pytest.fail("guard must precede summary sync"))
    result = finish(task, dry_run=dry_run)
    assert result.outcome == "failed" and not result.lifecycle_persisted, result
    assert "task-content commit" in " ".join(result.blockers)
    assert saved(tmp_path) == before
    assert "Blocked by:" in (dependent / "checklist.md").read_text()
    assert not (tmp_path / ".git/index.lock").exists()


@pytest.mark.parametrize("own", ["new", "modified", "staged", "deleted", "rename"])
def test_explicit_commit_isolates_other_tasks_index_bytes_and_working_files(tmp_path, own):
    task = make_workspace(tmp_path)
    path = put(task / "content/input.md")
    other = put(task.parent / "T0998-other/content/input.md", "original other\n")
    unrelated = put(tmp_path / "source.txt", "old source\n")
    git(tmp_path, "add", "--", str(other), str(unrelated))
    if own != "new":
        git(tmp_path, "add", "--", str(path))
    git(tmp_path, "commit", "-qm", "Tracked fixtures")
    if own == "modified":
        path.write_text("changed own\n")
    elif own == "staged":
        path.write_text("staged own\n")
        git(tmp_path, "add", "--", str(path))
        path.write_text("latest own\n")
    elif own == "deleted":
        path.unlink()
        path.parent.rmdir()
    elif own == "rename":
        git(tmp_path, "mv", str(path), str(path.with_name("renamed.md")))
    other.write_text("staged other\n")
    unrelated.write_text("staged source\n")
    git(tmp_path, "add", "--", str(other), str(unrelated))
    other.write_text("unstaged other\n")
    put(other.parent / "untracked.md", "untracked other\n")
    put(task / "trace.md", "unrelated task-state dirt\n")
    before = saved(tmp_path)
    staged = git(tmp_path, "diff", "--cached", "--binary", "--", str(other), str(unrelated))
    entries = git(tmp_path, "ls-files", "--stage", "-z", "--", str(other), str(unrelated))
    # Local-only: an intentionally unreachable remote must never be consulted.
    git(tmp_path, "remote", "add", "origin", "/unavailable/task-content-test-remote")
    head = content.commit(task, tmp_path)
    assert head and git(tmp_path, "rev-parse", "HEAD").strip().decode() == head
    changed = git(tmp_path, "diff-tree", "--no-commit-id", "--name-only", "-r", "-z", "HEAD").split(b"\0")
    prefix = str((task / "content").relative_to(tmp_path)) + "/"
    assert all(os.fsdecode(p).startswith(prefix) for p in changed if p)
    assert git(tmp_path, "diff", "--cached", "--binary", "--", str(other), str(unrelated)) == staged
    assert git(tmp_path, "ls-files", "--stage", "-z", "--", str(other), str(unrelated)) == entries
    assert saved(tmp_path) == before
    assert not view(task).dirty
    assert content.commit(task, tmp_path) is None
    assert finish(task).outcome == "finalized"
    assert git(tmp_path, "diff", "--cached", "--binary", "--", str(other), str(unrelated)) == staged


@pytest.mark.parametrize("empty", [False, True])
def test_missing_empty_and_committed_unpushed_content_close_locally(tmp_path, empty):
    task = make_workspace(tmp_path)
    if empty:
        (task / "content").mkdir()
    assert content.commit(task, tmp_path) is None
    assert finish(task, dry_run=True).outcome == "finalized"
    assert finish(task).outcome == "finalized"


def test_preserved_stat_cache_does_not_hide_changed_content_bytes(tmp_path):
    task = make_workspace(tmp_path)
    path = put(task / "content/input.md", "old bytes\n")
    retain(tmp_path, path)
    git(tmp_path, "update-index", "--refresh")
    before = path.stat()
    path.write_text("new bytes\n")
    os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns))
    assert view(task).dirty
    assert not finish(task).lifecycle_persisted
    assert content.commit(task, tmp_path)
    assert not view(task).dirty


def test_ignored_whole_content_directory_is_not_durable(tmp_path):
    task = make_workspace(tmp_path)
    put(tmp_path / ".gitignore", "content/\n")
    put(task / "content/deep/input.md")
    assert view(task).excluded
    with pytest.raises(content.ContentError, match="Ignored/untracked"):
        content.commit(task, tmp_path)
    assert not finish(task).lifecycle_persisted


def test_literal_special_names_and_nested_content_are_preserved(tmp_path):
    task = make_workspace(tmp_path)
    names = ["space name.md", "日本語.md", "-leading.md", ":(glob)*.md", "line\nbreak.md", "deep/[a]?.txt"]
    for name in names:
        put(task / "content" / name, name)
    assert len(view(task).dirty) == len(names)
    assert "\\n" in content.describe(view(task).dirty)
    assert content.commit(task, tmp_path)
    assert not view(task).dirty
    for name in names:
        assert git(tmp_path, "show", "HEAD:" + str((task / "content" / name).relative_to(tmp_path))).decode() == name


@pytest.mark.parametrize("staged", [False, True])
@pytest.mark.parametrize("direction", ["in", "out"])
def test_cross_boundary_rename_refuses_without_outside_effects(tmp_path, direction, staged):
    task = make_workspace(tmp_path)
    inside = task / "content/input.md"
    outside = task.parent / "T0998-other/content/input.md"
    source, target = (outside, inside) if direction == "in" else (inside, outside)
    put(source)
    target.parent.mkdir(parents=True, exist_ok=True)
    retain(tmp_path, source)
    if staged:
        git(tmp_path, "mv", str(source), str(target))
    else:
        source.rename(target)
    before, index, head = saved(tmp_path), (tmp_path / ".git/index").read_bytes(), git(tmp_path, "rev-parse", "HEAD")
    with pytest.raises(content.ContentError, match="Rename crosses"):
        content.commit(task, tmp_path)
    assert not finish(task).lifecycle_persisted
    assert saved(tmp_path) == before and (tmp_path / ".git/index").read_bytes() == index
    assert git(tmp_path, "rev-parse", "HEAD") == head


def test_ignored_inventory_is_owned_but_global_move_evidence_remains(tmp_path, monkeypatch):
    task = make_workspace(tmp_path)
    put(tmp_path / ".gitignore", "scratch/\ncontent/\n")
    for item in range(40):
        put(tmp_path / f"scratch/unrelated/{item}.txt")
    put(task / "content/deep/ignored.md")
    original, calls = content.git, []
    def observe(workspace, *args, **kwargs):
        result = original(workspace, *args, **kwargs)
        if args[0] == "status":
            calls.append((args, result))
        return result
    monkeypatch.setattr(content, "git", observe)
    inspection = view(task)
    assert inspection.excluded and not inspection.dirty
    assert len(calls) == 2
    prefix = str((task / "content").relative_to(tmp_path))
    global_args, global_status = calls[0]
    owned_args, owned_status = calls[1]
    assert "--" not in global_args and "--ignored=no" in global_args
    assert owned_args[-3:] == ("--ignored", "--", prefix)
    assert b"scratch/" not in global_status + owned_status
    assert prefix.encode() in owned_status
    with pytest.raises(content.ContentError, match="Ignored/untracked"):
        content.commit(task, tmp_path)
    assert not finish(task).lifecycle_persisted


@pytest.mark.parametrize("state", ["missing", "empty", "deleted"])
def test_no_working_content_files_need_no_ignored_query(tmp_path, monkeypatch, state):
    task = make_workspace(tmp_path)
    if state == "empty":
        (task / "content").mkdir()
        put(tmp_path / ".gitignore", "content/\n")
    elif state == "deleted":
        path = put(task / "content/input.md")
        retain(tmp_path, path)
        path.unlink()
        path.parent.rmdir()
    original, calls = content.git, []
    def observe(workspace, *args, **kwargs):
        if args[0] == "status":
            calls.append(args)
        return original(workspace, *args, **kwargs)
    monkeypatch.setattr(content, "git", observe)
    inspection = view(task)
    assert bool(inspection.dirty) == (state == "deleted")
    assert not inspection.excluded
    assert len(calls) == 1 and calls[0][-1] == "--ignored=no"


@pytest.mark.parametrize("action", ["commit", "finalize"])
def test_actual_helper_excludes_contending_index_writer_through_recheck(tmp_path, monkeypatch, action):
    task = make_workspace(tmp_path)
    own = put(task / "content/own.md", "durable bytes\n")
    retain(tmp_path, own)
    other = put(tmp_path / "unrelated.txt", "never stage this\n")
    if action == "commit":
        own.write_text("new own bytes\n")
    before_head, before_index = git(tmp_path, "rev-parse", "HEAD"), (tmp_path / ".git/index").read_bytes()
    original, checks = content.recheck, []
    def contend(*args):
        lock = tmp_path / ".git/index.lock"
        identity = lock.stat().st_ino
        writer = subprocess.run(["git", "-C", str(tmp_path), "add", "--", str(other)], capture_output=True)
        assert writer.returncode != 0 and b"index.lock" in writer.stderr
        assert lock.stat().st_ino == identity
        assert (tmp_path / ".git/index").read_bytes() == before_index
        assert git(tmp_path, "rev-parse", "HEAD") == before_head
        original(*args)
        checks.append(identity)
    monkeypatch.setattr(content, "recheck", contend)
    if action == "commit":
        assert content.commit(task, tmp_path)
        assert git(tmp_path, "show", "HEAD:" + str(own.relative_to(tmp_path))) == b"new own bytes\n"
    else:
        assert finish(task).outcome == "finalized"
        assert git(tmp_path, "rev-parse", "HEAD") == before_head
        assert (tmp_path / ".git/index").read_bytes() == before_index
    assert checks and not (tmp_path / ".git/index.lock").exists()
    assert other.read_text() == "never stage this\n"
    assert not git(tmp_path, "ls-files", "--", str(other))


def test_other_ticket_rename_does_not_block(tmp_path):
    task = make_workspace(tmp_path)
    outside = put(tmp_path / "other/input.md")
    retain(tmp_path, outside)
    git(tmp_path, "mv", str(outside), str(outside.with_name("renamed.md")))
    put(task / "content/own.md")
    assert content.commit(task, tmp_path)
    assert finish(task).outcome == "finalized"


@pytest.mark.parametrize("hazard", ["root-link", "nested-link", "fifo", "subrepo", "index-lock", "merge", "unmerged", "branch", "detached", "missing-head", "missing-git", "foreign-owner", "index-link", "content-file", "git-file", "assume-unchanged", "skip-worktree", "no-repository", "git-env"])
def test_unsafe_inspection_or_mutation_refuses_without_lifecycle_changes(tmp_path, monkeypatch, hazard):
    task = make_workspace(tmp_path)
    root = task / "content"
    if hazard == "root-link":
        root.symlink_to(tmp_path, target_is_directory=True)
    elif hazard == "nested-link":
        root.mkdir()
        (root / "outside").symlink_to(tmp_path / "AGENTS.md")
    elif hazard == "fifo":
        root.mkdir()
        os.mkfifo(root / "pipe")
    elif hazard == "subrepo":
        put(root / "nested/.git/config")
    elif hazard == "index-lock":
        put(tmp_path / ".git/index.lock", "foreign writer")
    elif hazard == "merge":
        put(tmp_path / ".git/MERGE_HEAD", "a" * 40)
    elif hazard == "unmerged":
        blob = git(tmp_path, "rev-parse", "HEAD:AGENTS.md").strip().decode()
        subprocess.run(["git", "-C", str(tmp_path), "update-index", "--index-info"],
                       input=f"100644 {blob} 1\tconflict.md\n".encode(), check=True)
    elif hazard == "branch":
        git(tmp_path, "switch", "-c", "wrong")
    elif hazard == "detached":
        git(tmp_path, "checkout", "--detach")
    elif hazard == "missing-head":
        git(tmp_path, "symbolic-ref", "HEAD", "refs/heads/unborn")
    elif hazard == "missing-git":
        monkeypatch.setenv("PATH", str(tmp_path / "absent-tools"))
    elif hazard == "foreign-owner":
        (task / ".lock").write_text('{"owner":"another writer"}')
    elif hazard == "index-link":
        (tmp_path / ".git/index").rename(tmp_path / "saved-index")
        (tmp_path / ".git/index").symlink_to(tmp_path / "saved-index")
    elif hazard == "content-file":
        put(root)
    elif hazard == "git-file":
        put(root / "nested/.git", "gitdir: /outside\n")
    elif hazard == "no-repository":
        (tmp_path / ".git").rename(tmp_path / "retained-git-metadata")
    elif hazard == "git-env":
        monkeypatch.setenv("GIT_INDEX_FILE", str(tmp_path / "outside-index"))
    elif hazard in {"assume-unchanged", "skip-worktree"}:
        path = put(root / "input.md")
        retain(tmp_path, path)
        git(tmp_path, "update-index", "--" + hazard, "--", str(path))
        path.write_text("hidden dirty content\n")
    before = (task / "checklist.md").read_bytes(), (task / "kanban.json").read_bytes(), (task / ".lock").read_bytes()
    with pytest.raises((OSError, ValueError)):
        content.commit(task, tmp_path)
    result = finish(task)
    assert not result.lifecycle_persisted
    assert before == ((task / "checklist.md").read_bytes(), (task / "kanban.json").read_bytes(), (task / ".lock").read_bytes())


def test_ignored_content_explicit_remedy_and_tracked_ignored_file(tmp_path):
    task = make_workspace(tmp_path)
    path = put(task / "content/input.md")
    retain(tmp_path, path)
    put(tmp_path / ".gitignore", "input.md\n")
    path.write_text("tracked ignored change\n")
    assert content.commit(task, tmp_path)
    put(task / "content/deep/input.md")
    with pytest.raises(content.ContentError, match="no force-add"):
        content.commit(task, tmp_path)
    assert not finish(task).lifecycle_persisted


def test_hook_failure_keeps_original_head_index_and_bytes(tmp_path):
    task = make_workspace(tmp_path)
    put(task / "content/input.md")
    put(tmp_path / "unrelated.txt")
    git(tmp_path, "add", "--", "unrelated.txt")
    hook = put(tmp_path / ".git/hooks/pre-commit", "#!/bin/sh\nexit 1\n")
    hook.chmod(0o755)
    before, index, head = saved(tmp_path), (tmp_path / ".git/index").read_bytes(), git(tmp_path, "rev-parse", "HEAD")
    with pytest.raises(content.ContentError, match="commit refused"):
        content.commit(task, tmp_path)
    assert saved(tmp_path) == before and (tmp_path / ".git/index").read_bytes() == index
    assert git(tmp_path, "rev-parse", "HEAD") == head
    assert not (tmp_path / ".git/index.lock").exists()


def test_intervening_content_write_is_detected_before_commit(tmp_path, monkeypatch):
    task = make_workspace(tmp_path)
    path = put(task / "content/input.md")
    original = content.recheck
    def change(*args):
        path.write_text("concurrent editor\n")
        return original(*args)
    monkeypatch.setattr(content, "recheck", change)
    head, index = git(tmp_path, "rev-parse", "HEAD"), (tmp_path / ".git/index").read_bytes()
    with pytest.raises(content.ContentError, match="changed during"):
        content.commit(task, tmp_path)
    assert git(tmp_path, "rev-parse", "HEAD") == head
    assert (tmp_path / ".git/index").read_bytes() == index
    assert path.read_text() == "concurrent editor\n"


def test_intervening_write_before_done_has_no_close_effects(tmp_path, monkeypatch):
    task = make_workspace(tmp_path)
    path = put(task / "content/input.md")
    retain(tmp_path, path)
    before = (task / "checklist.md").read_bytes()
    original = content.recheck
    def change(*args):
        path.write_text("concurrent editor\n")
        return original(*args)
    monkeypatch.setattr(content, "recheck", change)
    result = finish(task)
    assert not result.lifecycle_persisted
    assert (task / "checklist.md").read_bytes() == before and (task / ".lock").exists()


def test_staged_and_working_changes_cancel_without_new_commit(tmp_path):
    task = make_workspace(tmp_path)
    path = put(task / "content/input.md", "committed\n")
    retain(tmp_path, path)
    path.write_text("staged change\n")
    git(tmp_path, "add", "--", str(path))
    path.write_text("committed\n")
    unrelated = put(tmp_path / "unrelated.md")
    git(tmp_path, "add", "--", str(unrelated))
    staged = git(tmp_path, "ls-files", "--stage", "-z", "--", str(unrelated))
    head = git(tmp_path, "rev-parse", "HEAD")
    assert content.commit(task, tmp_path) is None
    assert git(tmp_path, "rev-parse", "HEAD") == head
    assert not view(task).dirty
    assert git(tmp_path, "ls-files", "--stage", "-z", "--", str(unrelated)) == staged


def test_persisted_commit_and_incomplete_index_reconciliation_are_reported(tmp_path, monkeypatch):
    task = make_workspace(tmp_path)
    put(task / "content/input.md")
    before = (tmp_path / ".git/index").read_bytes()
    original = content.git
    def fail_reconcile(workspace, *args, **kwargs):
        if args[0] == "reset":
            raise content.ContentError("Injected index reconciliation refusal")
        return original(workspace, *args, **kwargs)
    monkeypatch.setattr(content, "git", fail_reconcile)
    with pytest.raises(content.ContentError, match="commit persisted.*reconciliation incomplete") as error:
        content.commit(task, tmp_path)
    assert git(tmp_path, "rev-parse", "HEAD").strip().decode() in str(error.value)
    assert (tmp_path / ".git/index").read_bytes() == before
    assert not (tmp_path / ".git/index.lock").exists()


def test_intervening_index_write_is_detected_before_commit(tmp_path, monkeypatch):
    task = make_workspace(tmp_path)
    put(task / "content/input.md")
    original = content.recheck
    def change(*args):
        with (tmp_path / ".git/index").open("ab") as stream:
            stream.write(b"external noncooperating index writer")
        return original(*args)
    monkeypatch.setattr(content, "recheck", change)
    head = git(tmp_path, "rev-parse", "HEAD")
    with pytest.raises(content.ContentError, match="changed during"):
        content.commit(task, tmp_path)
    assert git(tmp_path, "rev-parse", "HEAD") == head
    assert (tmp_path / ".git/index").read_bytes().endswith(b"external noncooperating index writer")


def test_competing_task_writer_is_not_overridden(tmp_path):
    task = make_workspace(tmp_path)
    fd = os.open(task, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with pytest.raises(ValueError, match="writer is busy"):
            content.commit(task, tmp_path)
    finally:
        os.close(fd)


@pytest.mark.parametrize("layout", ["source", "package"])
def test_public_cli_commit_status_and_canonical_close(tmp_path, layout):
    root = tmp_path / "workspace with spaces"
    root.mkdir()
    task = make_workspace(root)
    package = HARNESS_ROOT
    if layout == "package":
        package = tmp_path / "packaged runtime"
        shutil.copytree(HARNESS_ROOT, package, ignore=shutil.ignore_patterns("tests", "__pycache__"))
    env = {k: v for k, v in os.environ.items() if not k.startswith(("PIVAN_", "GIT_")) and k != "BASH_ENV"}
    def run(*args):
        return subprocess.run([sys.executable, str(HARNESS_ROOT / "tests/fixtures/fixture_git_cli.py"),
                               str(package), "--workspace", str(root), *args],
                              env=env, text=True, capture_output=True, timeout=60)
    put(task / "content/deep/:literal.md")
    result = run("task-finalize", str(task), "--close-authorized", "--dry-run")
    assert result.returncode == 3 and "task-content commit" in result.stdout
    result = run("task-content", "status", str(task))
    assert result.returncode == 0 and "RESULT: dirty" in result.stdout
    result = run("task-content", "commit", str(task))
    assert result.returncode == 0 and "RESULT: committed" in result.stdout, result.stdout + result.stderr
    assert "remote publication was not checked (no network)" in result.stdout
    assert "not eligible for automatic operational sync" in result.stdout
    assert "feature-worktree/PR" in result.stdout
    # No tracking ref/network is required for either status or no-op guidance.
    git(root, "remote", "add", "origin", "/unavailable/content-guidance-remote")
    for action, expected in (("status", "RESULT: clean"), ("commit", "RESULT: no-op")):
        result = run("task-content", action, str(task))
        assert result.returncode == 0 and expected in result.stdout
        assert "retained-content-publication-and-primary-reconciliation" in result.stdout
        assert "no network" in result.stdout
    result = run("task-finalize", str(task), "--close-authorized")
    assert result.returncode == 0 and "Lifecycle persisted: yes" in result.stdout, result.stdout + result.stderr
    for bad in (str(task / ".." / task.name), str(root / "epics/../outside")):
        assert run("task-content", "commit", bad).returncode != 0
    alias = root / "task-alias"
    alias.symlink_to(task, target_is_directory=True)
    assert run("task-content", "commit", str(alias)).returncode != 0
    assert run("task-content", "commit", str(task), "--force").returncode != 0
    intervals = [json.loads(p.read_bytes()) for p in (root / ".pivan-state-log/git-operations").glob("*.json")]
    intervals = [r for r in intervals if r.get("producer") == "helper-index-lock"]
    assert {r["helper"]["purpose"] for r in intervals} == {
        "content-status", "content-commit", "task-finalize-dry-run", "task-finalize"}
    assert all(r["context"]["taskPath"] == str(task) for r in intervals)
    assert any(r["helper"]["release"] == "index-replaced" for r in intervals)
    assert any(r["helper"]["outcome"] == "raised" for r in intervals)  # Original dirty-content refusal.
    assert all(r["exitCode"] is None for r in intervals)
