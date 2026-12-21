from contextlib import ExitStack, contextmanager
from datetime import timedelta
import os
from pathlib import Path
import select
import signal
import subprocess
import sys

import pytest

import git_mutation_lock as locks
from harness_kit import (build_task, build_workspace, cli as invoke, isolated_env, lock_clock_env, lock_clock_waits,
                         repo_catalog_data, run, write_raw)
from retention_workspace import NOW, retention, AGENT
from test_scratch_categories import categories, snapshot
from task_scratch_categories import resolve, verify
from task_resource_fence import admission, maintenance


@contextmanager
def child(task, body):
    program = "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pathlib import Path\ntask = Path(sys.argv[2])\n" + body
    process = subprocess.Popen([sys.executable, "-u", "-c", program, str(AGENT), str(task)],
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                               env=isolated_env())
    try:
        yield process
    finally:
        if process.poll() is None:
            process.kill()
        process.communicate(timeout=10)


def ready(process):
    assert select.select([process.stdout], [], [], 10)[0], "child failed to reach barrier"
    line = process.stdout.readline()
    assert line.strip() == "ready", (line, process.poll())


def release(process):
    output, error = process.communicate("continue\n", timeout=10)
    assert process.returncode == 0, (output, error)


PAUSED_ALLOCATION = """
from contextlib import contextmanager
import task_scratch_categories as categories
original = categories.pinned_root
@contextmanager
def paused(selected):
    with original(selected) as fd:
        print('ready', flush=True)
        sys.stdin.readline()
        yield fd
categories.pinned_root = paused
categories.resolve(task, 'disposable', create=True)
"""


CONTENDING_ALLOCATION = """
import fcntl
from task_scratch_categories import resolve
original = fcntl.flock
def observed(fd, operation):
    try:
        return original(fd, operation)
    except BlockingIOError:
        print('ready', flush=True)
        sys.stdin.readline()
        raise
fcntl.flock = observed
resolve(task, 'disposable', create=True)
"""


def peer(task, *, metadata=None):
    return build_task(task.parent / "T0002-peer", status="🟡 In progress", metadata=metadata)


def test_unrelated_allocation_finishes_while_first_is_paused(workspace):
    _, task, _ = workspace
    other = peer(task)
    with child(task, PAUSED_ALLOCATION) as process:
        ready(process)
        assert resolve(other, "evidence", create=True).is_dir()
        verify(other, "evidence")
        assert process.poll() is None
        release(process)
    verify(task, "disposable")


@pytest.mark.parametrize("existing", [False, True])
def test_maintenance_planning_does_not_exclude_allocation_or_reuse(workspace, existing):
    root, task, _ = workspace
    if existing:
        resolve(task, "evidence", create=True)
    with maintenance(root):
        target = resolve(task, "evidence", create=True)
        assert target.is_dir()
        verify(task, "evidence")


@pytest.mark.parametrize("category", ["evidence", "disposable"])
def test_same_task_allocator_waits_then_reuses_winner(workspace, category):
    _, task, _ = workspace
    with child(task, PAUSED_ALLOCATION) as first:
        ready(first)
        with child(task, CONTENDING_ALLOCATION.replace("'disposable'", repr(category))) as second:
            ready(second)
            assert second.poll() is None
            release(first)
            output, error = second.communicate("continue\n", timeout=10)
            assert second.returncode == 0, (output, error)
    verify(task, "disposable")
    verify(task, category)


@pytest.mark.parametrize("category", ["evidence", "disposable"])
def test_same_task_contention_is_bounded_and_no_write(workspace, monkeypatch, category):
    import git_mutation_lock as contract
    from harness_kit import FakeClock
    root, task, _ = workspace
    resolve(task, "evidence", create=True)
    before = snapshot(root)
    monkeypatch.setattr(contract, "time", FakeClock())
    with admission(task, exclusive=True):
        with pytest.raises(contract.WriterBusy):
            resolve(task, category, create=True)
    assert snapshot(root) == before


def test_unsafe_root_refuses_before_state_allocation(workspace):
    root, task, scratch = workspace
    original_mode = scratch.stat().st_mode & 0o777
    scratch.chmod(0o777)
    before = snapshot(root)
    with pytest.raises(ValueError):
        resolve(task, "evidence", create=True)
    assert snapshot(root) == before
    assert not (root / "scratch.noindex/.pivan-maintenance").exists()
    scratch.chmod(original_mode)
    resolve(task, "evidence", create=True)
    verify(task, "evidence")


def test_permanent_lock_error_is_not_retried_or_written(workspace, monkeypatch):
    import errno
    import fcntl
    root, task, _ = workspace
    before = snapshot(root)
    original = fcntl.flock
    attempts = []
    denial = PermissionError(errno.EACCES, "fixture permission denial")
    def denied(fd, operation):
        if operation & fcntl.LOCK_EX:
            attempts.append(fd)
            raise denial
        return original(fd, operation)
    with monkeypatch.context() as patch:
        patch.setattr(fcntl, "flock", denied)
        with pytest.raises(PermissionError) as failure:
            resolve(task, "evidence", create=True)
    assert failure.value is denial and len(attempts) == 1
    assert snapshot(root) == before
    resolve(task, "evidence", create=True)
    verify(task, "evidence")


def test_cancel_waiter_does_not_clear_holder_or_publish(workspace):
    root, task, scratch = workspace
    with admission(task, exclusive=True):
        with child(task, CONTENDING_ALLOCATION) as process:
            ready(process)
            process.send_signal(signal.SIGINT)
            _, error = process.communicate(timeout=10)
            assert process.returncode != 0 and "KeyboardInterrupt" in error
        assert not (scratch / "disposable").exists()
        with pytest.raises(RuntimeError):
            with admission(task, exclusive=True):
                pytest.fail("waiter cleared holder")
    resolve(task, "evidence", create=True)
    verify(task, "evidence")


def test_allocation_excludes_cleanup_of_same_root_not_peer(workspace):
    root, task, scratch, _, disposable = categories(workspace)
    other = peer(task)
    resolve(other, "evidence", create=True)
    with admission(task, exclusive=True):
        result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
        assert scratch.exists() and disposable.exists(), result
        assert any("Task folder is busy" in row.get("reason", "") for row in result["items"]), result
        assert resolve(other, "disposable", create=True).is_dir()
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert not scratch.exists(), result


def test_cleanup_effect_excludes_same_task_allocation_but_not_peer(workspace, monkeypatch):
    import git_mutation_lock as contract
    from harness_kit import FakeClock
    root, task, scratch, _, _ = categories(workspace)
    other = peer(task)
    monkeypatch.setattr(contract, "time", FakeClock())
    original = retention.remove_scratch
    def checked(*args, **kwargs):
        with pytest.raises(contract.WriterBusy):
            resolve(task, "evidence", create=True)
        assert resolve(other, "evidence", create=True).is_dir()
        return original(*args, **kwargs)
    monkeypatch.setattr(retention, "remove_scratch", checked)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert not scratch.exists(), result


def test_partial_publication_is_not_adopted_after_process_crash(workspace):
    _, task, scratch = workspace
    body = """
import task_scratch_categories as categories
original = categories.os.replace
def crash(*args, **kwargs):
    raise SystemExit(17)
categories.os.replace = crash
categories.resolve(task, 'disposable', create=True)
"""
    with child(task, body) as process:
        _, error = process.communicate(timeout=10)
        assert process.returncode == 17, error
    before = snapshot(scratch)
    with pytest.raises(ValueError, match="was not created by task-scratch"):
        resolve(task, "disposable", create=True)
    assert snapshot(scratch) == before
    assert resolve(peer(task), "evidence", create=True).is_dir()


def test_waiting_task_replacement_refuses_without_publication(workspace):
    root, task, scratch = workspace
    with ExitStack() as children:
        with admission(task, exclusive=True):
            process = children.enter_context(child(task, CONTENDING_ALLOCATION))
            ready(process)
            task.rename(task.with_name("T0001-original"))
            task.mkdir()
            (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
            before = snapshot(root)
        _, error = process.communicate("continue\n", timeout=10)
        assert process.returncode != 0 and "identity changed" in error
        assert snapshot(root) == before
    assert not (scratch / "disposable").exists()


@pytest.mark.parametrize("holder", ["maintenance", "allocation"])
def test_real_cli_and_git_setup_and_direct_wrapper_progress(tmp_path, holder):
    from test_rh_task_source_setup import CLI, ROOT
    root = tmp_path / "workspace"
    epic = build_workspace(root, "E0005-pivan", catalog=repo_catalog_data("pivan"))
    task = build_task(epic / "T0825-model-proof-task-source-setup", status="🟡 In progress")
    other = peer(task, metadata={"modeType": "Dispatcher-managed", "autonomyLevel": "A3"})
    repo = tmp_path / "repositories/pivan"
    repo.mkdir(parents=True)
    env = {key: value for key, value in isolated_env().items() if not key.startswith("GIT_")}
    env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
               PIVAN_REPOSITORIES_ROOT=str(repo.parent), PIVAN_WORKTREE_ROOT=str(tmp_path / "worktrees"))
    def git(*args):
        return run(["git", "-C", str(repo), *map(str, args)], env=env, check=True, timeout=15)
    for args in (("init", "-b", "main"), ("config", "user.name", "Fixture"),
                 ("config", "user.email", "fixture@example.invalid")):
        git(*args)
    write_raw(repo / "source.txt", "committed source\n")
    git("add", ".")
    git("commit", "-qm", "base")
    origin = tmp_path / "origin.git"
    git("clone", "--bare", repo, origin)
    git("remote", "add", "origin", origin)
    before = (repo / ".git/index").read_bytes(), git("rev-parse", "HEAD").stdout
    cli = (CLI.parent / "tests/fixtures/fixture_git_cli.py", CLI.parent, "--workspace", root)
    @contextmanager
    def held():
        if holder == "maintenance":
            with maintenance(root):
                yield
        else:
            with child(task, PAUSED_ALLOCATION) as process:
                ready(process)
                yield
                assert process.poll() is None
                release(process)
    with held():
        for category in ("evidence", "disposable", "evidence"):
            result = invoke(*cli, "task-scratch", "path", other, "--category", category, "--create",
                            cwd=root, env=env, timeout=15)
            assert result.returncode == 0, result.stderr
            assert Path(result.stdout.strip()) == resolve(other, category)
            verify(other, category)
        for _ in range(2):
            result = invoke(*cli, "task-source-setup", other, cwd=root, env=env, timeout=30)
            assert result.returncode == 0, result.stderr
        alias = root / "scratch.noindex/E0005/T0002/source-worktrees/pivan"
        assert alias.is_symlink() and (alias / "source.txt").read_text() == "committed source\n"
        result = run(["/bin/bash", str(ROOT / "tools/pivan-harness/runtime/agent/rh-task-worktree.sh"), "--harness-root", str(root),
                      "--task", str(task), "--repo-path", str(repo), "--base", "origin/main", "--no-fetch"],
                     cwd=root, env=env, timeout=30)
        assert result.returncode == 0, result.stderr
        assert "Worktree:" in result.stdout
        clock = tmp_path / "lock-clock"
        collision = invoke(*cli, "task-source-setup", task, "--branch", "e0005-t0002-peer", cwd=root,
                           env={**env, **lock_clock_env(clock)}, timeout=30)
        assert collision.returncode != 0
        assert lock_clock_waits(clock) == ([locks.COMMAND] if holder == "allocation" else [])
        assert alias.is_symlink()
    assert ((repo / ".git/index").read_bytes(), git("rev-parse", "HEAD").stdout) == before
    assert git("branch", "--show-current").stdout.strip() == "main"
