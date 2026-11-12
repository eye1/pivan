"""Task-content retirement: real-Git no-effects and independent close safety.

Old commit/filter/rename/hook tests are intentionally replaced: no attachment
inspection or commit producer survives. Shared writer/Git invariants remain tested.
"""
from __future__ import annotations

import fcntl
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest
import task_completion as completion
from test_rh_task_finalize import HARNESS_ROOT, finish, make_workspace, mod


@pytest.fixture(autouse=True)
def isolated_diagnostics(tmp_path, monkeypatch):
    monkeypatch.setenv("PIVAN_STATE_LOG_DIR", str(tmp_path.parent / (tmp_path.name + "-diagnostics")))


def git(root, *args):
    return subprocess.run(["git", "-C", str(root), *args], capture_output=True, check=True).stdout


def put(path, text="retained input\n"):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


@pytest.mark.parametrize("change", ["new", "nested", "staged", "modified", "deleted", "rename", "ignored", "tracked-ignored"])
@pytest.mark.parametrize("dry_run", [False, True])
def test_dirty_legacy_content_and_artifacts_close_without_git_mutation(tmp_path, change, dry_run):
    task = make_workspace(tmp_path)
    path = put(task / "content/input.md")
    put(tmp_path / ".gitignore", "/artifacts/\n")
    git(tmp_path, "add", ".gitignore")
    if change not in {"new", "nested", "staged", "ignored"}:
        git(tmp_path, "add", str(path))
    git(tmp_path, "commit", "-qm", "Fixture before retirement")
    if change == "nested":
        path.unlink()
        path = put(task / "content/deep/space 日本語.md")
    elif change == "staged":
        git(tmp_path, "add", str(path))
    elif change in {"modified", "tracked-ignored"}:
        path.write_text("changed\n")
    elif change == "deleted":
        path.unlink()
    elif change == "rename":
        git(tmp_path, "mv", str(path), str(path.with_name("renamed.md")))
        path = path.with_name("renamed.md")
    if change in {"ignored", "tracked-ignored"}:
        put(tmp_path / ".gitignore", "/artifacts/\ninput.md\n")
    artifact = put(tmp_path / "artifacts/E9999/T0999/deep/small text.md", "retained small text\n")
    image = artifact.with_name("input.png")
    image.write_bytes(b"\x89PNG\r\n\x1a\nsynthetic binary")
    unrelated = put(tmp_path / "source.txt", "staged unrelated source\n")
    git(tmp_path, "add", str(unrelated))
    unrelated.write_text("unstaged unrelated source\n")
    before = git(tmp_path, "rev-parse", "HEAD"), (tmp_path / ".git/index").read_bytes()
    bytes_before = {p: p.read_bytes() for p in (path, artifact, image, unrelated) if p.is_file()}
    assert not git(tmp_path, "ls-files", "--", "artifacts")
    assert git(tmp_path, "check-ignore", str(artifact))
    result = finish(task, dry_run=dry_run)
    assert result.outcome == "finalized", result
    assert result.lifecycle_persisted is not dry_run
    assert (git(tmp_path, "rev-parse", "HEAD"), (tmp_path / ".git/index").read_bytes()) == before
    assert all(p.read_bytes() == data for p, data in bytes_before.items())
    assert not (tmp_path / ".git/index.lock").exists()
    assert not git(tmp_path, "ls-files", "--", "artifacts")


@pytest.mark.parametrize("legacy", ["symlink", "fifo", "nested-git", "file-root"])
def test_retired_attachment_category_is_neither_followed_nor_migrated(tmp_path, legacy):
    task = make_workspace(tmp_path)
    target = put(tmp_path / "outside.md", "foreign sentinel\n")
    path = task / "content"
    if legacy == "symlink":
        path.symlink_to(target)
    elif legacy == "fifo":
        path.mkdir()
        os.mkfifo(path / "pipe")
    elif legacy == "nested-git":
        put(path / "nested/.git/config", "legacy nested metadata\n")
    else:
        put(path, "legacy file sentinel\n")
    info = path.lstat()
    assert finish(task, dry_run=True).outcome == "finalized"
    assert path.lstat().st_ino == info.st_ino
    assert target.read_text() == "foreign sentinel\n"
    assert not (tmp_path / "artifacts").exists()


@pytest.mark.parametrize("hazard", ["index-lock", "merge", "unmerged", "branch", "detached", "missing-head", "missing-git", "foreign-owner", "index-link", "no-repository", "git-env", "selected-workspace", "task-alias", "task-writer"])
def test_independent_unsafe_target_writer_and_git_refuse_without_lifecycle_changes(tmp_path, monkeypatch, hazard):
    task = make_workspace(tmp_path)
    fd = None
    if hazard == "index-lock":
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
    elif hazard == "no-repository":
        (tmp_path / ".git").rename(tmp_path / "retained-git-metadata")
    elif hazard == "git-env":
        monkeypatch.setenv("GIT_INDEX_FILE", str(tmp_path / "outside-index"))
    elif hazard == "selected-workspace":
        monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(tmp_path / "foreign-workspace"))
    elif hazard == "task-alias":
        alias = task.with_name("T0998-alias")
        alias.symlink_to(task, target_is_directory=True)
        with pytest.raises(mod.FinalizeError, match="canonical"):
            mod.resolve_context(alias)
        return
    else:
        fd = os.open(task, os.O_RDONLY | os.O_DIRECTORY)
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    before = [(task / name).read_bytes() for name in ("checklist.md", "kanban.json", ".lock")]
    try:
        result = finish(task)
        assert not result.lifecycle_persisted, result
        assert before == [(task / name).read_bytes() for name in ("checklist.md", "kanban.json", ".lock")]
        if hazard == "index-lock":
            assert (tmp_path / ".git/index.lock").read_text() == "foreign writer"
    finally:
        if fd is not None:
            os.close(fd)


@pytest.mark.parametrize("change", ["head", "index", "task"])
def test_concurrent_noncooperating_write_is_detected_before_done(tmp_path, monkeypatch, change):
    task = make_workspace(tmp_path)
    original = completion.recheck_git
    def intervene(workspace, index, expected):
        if change == "head":
            git(tmp_path, "update-ref", "refs/heads/main", git(tmp_path, "rev-parse", "HEAD^").strip().decode())
        elif change == "index":
            with index.open("ab") as stream:
                stream.write(b"external writer")
        else:
            put(task / "checklist.md", "concurrent task writer\n")
        return original(workspace, index, expected)
    # Ensure an earlier commit exists for the head mutation experiment.
    git(tmp_path, "commit", "--allow-empty", "-qm", "Fixture second commit")
    monkeypatch.setattr(completion, "recheck_git", intervene)
    result = finish(task)
    assert not result.lifecycle_persisted, result
    assert (task / ".lock").exists()


def test_real_index_lock_excludes_other_git_writer_through_close(tmp_path, monkeypatch):
    task = make_workspace(tmp_path)
    other = put(tmp_path / "source.txt")
    original, checks = completion.recheck_git, []
    def contend(*args):
        writer = subprocess.run(["git", "-C", str(tmp_path), "add", str(other)], capture_output=True)
        assert writer.returncode and b"index.lock" in writer.stderr
        original(*args)
        checks.append(True)
    monkeypatch.setattr(completion, "recheck_git", contend)
    assert finish(task).outcome == "finalized"
    assert checks and not git(tmp_path, "ls-files", "--", str(other))


@pytest.mark.parametrize("layout", ["source", "package"])
def test_public_retired_cli_never_writes_commits_or_uses_network(tmp_path, layout):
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
    git(root, "remote", "add", "origin", "/unavailable/no-network")
    before = git(root, "rev-parse", "HEAD"), (root / ".git/index").read_bytes()
    for action in ("status", "commit"):
        result = run("task-content", action, str(task))
        assert result.returncode == 3 and "RESULT: retired" in result.stdout, result.stdout + result.stderr
        assert str(root / "artifacts/E9999/T0999") in result.stdout
        assert "No files were copied or changed" in result.stdout
        assert "no Git or network action" in result.stdout
        assert not (root / "artifacts").exists()
        assert (git(root, "rev-parse", "HEAD"), (root / ".git/index").read_bytes()) == before
    result = run("task-finalize", str(task), "--close-authorized", "--dry-run")
    assert result.returncode == 0 and "Lifecycle persisted: no" in result.stdout, result.stdout + result.stderr
    result = run("task-finalize", str(task), "--close-authorized")
    assert result.returncode == 0 and "Lifecycle persisted: yes" in result.stdout, result.stdout + result.stderr
    for bad in (str(task / ".." / task.name), str(root / "epics/../outside")):
        assert run("task-content", "commit", bad).returncode != 0
    alias = root / "task-alias"
    alias.symlink_to(task, target_is_directory=True)
    assert run("task-content", "commit", str(alias)).returncode == 3
    assert run("task-content", "commit", str(task), "--force").returncode != 0
    intervals = [json.loads(p.read_bytes()) for p in (root / ".pivan-state-log/git-operations").glob("*.json")]
    intervals = [r for r in intervals if r.get("producer") == "helper-index-lock"]
    assert {r["helper"]["purpose"] for r in intervals} == {"task-finalize-dry-run", "task-finalize"}
    assert all(r["helper"]["release"] == "unlinked" for r in intervals)
