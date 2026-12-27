import fcntl
import os
import subprocess
import sys

import pytest

import git_mutation_lock as locks
from harness_kit import AGENT, FakeClock, build_task, build_workspace, held_writer, isolated_env


def test_creator_probe_and_crash_release(tmp_path):
    path = tmp_path / 'owner.lock'
    script = '''
import sys, os
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import git_mutation_lock as locks
with locks.file_writer(Path(sys.argv[2]), locks.CREATOR_NAME, wait=locks.BACKGROUND):
    print('held', flush=True)
    sys.stdin.readline()
    os._exit(23)
'''
    with subprocess.Popen([sys.executable, '-I', '-S', '-c', script, str(AGENT), str(path)],
                          env=isolated_env(), stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
        try:
            assert child.stdout.readline() == b'held\n'
            with locks.lease_probe(path) as (_, active):
                assert active()
                with pytest.raises(locks.WriterBusy), locks.file_writer(path, locks.MODEL_CLIENT, wait=locks.BACKGROUND):
                    pytest.fail('competing creator admitted')
                child.communicate(b'exit\n', timeout=60)
                assert child.returncode == 23 and not active()
                with held_writer(path):
                    assert active()
                path.rename(tmp_path / 'old')
                path.touch()
                with pytest.raises(locks.UnsafeLock):
                    active()
        finally:
            if child.poll() is None:
                child.kill()


@pytest.mark.parametrize('winner', [True, False])
def test_create_enoent_only_admits_an_observed_competing_file(tmp_path, monkeypatch, winner):
    path = tmp_path / 'reservation.lock'
    original_open = os.open
    def race(name, flags, *args, **kwargs):
        if name == path.name and flags & os.O_CREAT:
            if winner:
                path.write_bytes(b'legacy')
            raise FileNotFoundError()
        return original_open(name, flags, *args, **kwargs)
    monkeypatch.setattr(os, 'open', race)
    if winner:
        with locks.file_writer(path, locks.RESERVATION, wait=locks.COMMAND):
            assert path.read_bytes() == b'legacy'
    else:
        with pytest.raises(FileNotFoundError), locks.file_writer(path, locks.RESERVATION, wait=locks.COMMAND):
            pytest.fail('missing target admitted')


def test_nested_creator_budget_and_replacement(tmp_path, monkeypatch):
    path = tmp_path / 'sequence.lock'
    path.touch()
    clock = FakeClock()
    monkeypatch.setattr(locks, 'time', clock)
    with held_writer(path), locks.file_writer(tmp_path / 'outer', locks.MODEL_CLIENT, wait=locks.COMMAND):
        clock.sleep(4.95)
        with pytest.raises(locks.WriterBusy), locks.file_writer(path, locks.SEQUENCE, wait=locks.COMMAND):
            pytest.fail('competing sequence admitted')
        assert clock.now == locks.COMMAND
    with held_writer(path):
        def swap(delay):
            path.rename(tmp_path / 'old')
            path.touch()
            clock.now += locks.COMMAND
        clock.sleep = swap
        with pytest.raises(locks.UnsafeLock), locks.file_writer(path, locks.SEQUENCE, wait=locks.COMMAND):
            pytest.fail('admitted replacement')


def test_probe_does_not_infer_ownership_from_io_failure(tmp_path, monkeypatch):
    path = tmp_path / 'owner.lock'
    path.touch()
    def fail(*args):
        raise PermissionError()
    with locks.lease_probe(path) as (_, active):
        monkeypatch.setattr(fcntl, 'flock', fail)
        with pytest.raises(PermissionError):
            active()


@pytest.fixture
def task(tmp_path):
    path = build_workspace(tmp_path) / 'T0001-fixture'
    build_task(path)
    return path


@pytest.mark.parametrize('wait', [locks.COMMAND, locks.BACKGROUND])
@pytest.mark.parametrize('resource', [locks.TASK, locks.KANBAN, locks.CHECKLIST])
def test_contended_resource(task, resource, wait, monkeypatch):
    clock = FakeClock()
    monkeypatch.setattr(locks, 'time', clock)
    if resource == locks.CHECKLIST:
        path = task / 'checklist.md'
    elif resource == locks.KANBAN:
        path = task.parents[2] / 'scratch.noindex' / task.parent.name[:5] / 'T0001'
        path.mkdir(parents=True)
    else:
        path = task
    with held_writer(path), pytest.raises(locks.WriterBusy) as busy:
        if resource == locks.CHECKLIST:
            with path.open('rb') as file, locks.checklist_writer(path, file.fileno(), wait=wait):
                pytest.fail('competing file writer admitted')
        else:
            guard = locks.kanban_writer(task, wait=wait) if resource == locks.KANBAN else locks.task_folder(
                task, task.parents[2], wait=wait)
            with guard:
                pytest.fail('competing directory writer admitted')
    assert (busy.value.resource, busy.value.wait) == (resource, wait)
    assert str(busy.value).startswith(f'{resource} is busy (another writer holds it); no change was made. ')
    assert clock.now == wait


def test_git_holder_forces_refusal(task, monkeypatch):
    clock = FakeClock()
    monkeypatch.setattr(locks, 'time', clock)
    root = task.parents[2]
    with held_writer(task), locks.git_mutation(root, anchor=root), pytest.raises(locks.WriterBusy) as busy:
        with locks.task_folder(task, root, wait=locks.COMMAND):
            pytest.fail('waited under git mutation')
    assert busy.value.wait == 0 and not clock.delays


def test_replacement_during_wait_and_reentry(task, monkeypatch):
    clock = FakeClock()
    monkeypatch.setattr(locks, 'time', clock)
    with held_writer(task) as fd:
        def swap(delay):
            task.rename(task.with_name('old'))
            task.mkdir()
            fcntl.flock(fd, fcntl.LOCK_UN)
        clock.sleep = swap
        with pytest.raises(ValueError, match='replaced'), locks.task_folder(task, task.parents[2], wait=locks.COMMAND):
            pytest.fail('admitted replacement')
    with locks.kanban_writer(task, wait=locks.COMMAND):
        with locks.kanban_writer(task, wait=locks.BACKGROUND):
            pass
        scratch = task.parents[2] / 'scratch.noindex' / task.parent.name[:5] / 'T0001'
        scratch.rename(scratch.with_name('old'))
        scratch.mkdir()
        with pytest.raises(ValueError, match='replaced'), locks.kanban_writer(task, wait=locks.COMMAND):
            pytest.fail('reentered replacement')


class Busy(RuntimeError):
    pass


def test_hold_refuses_immediately_with_the_owner_busy_type_inside_command_budgets(tmp_path):
    held = os.open(tmp_path, os.O_RDONLY | os.O_DIRECTORY)
    probe = os.open(tmp_path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(held, fcntl.LOCK_SH)
        locks.hold(probe, shared=True, busy=Busy)
        fcntl.flock(probe, fcntl.LOCK_UN)
        with locks.directory_writer(build_task(build_workspace(tmp_path / 'w', 'E0001-demo') / 'T0001-demo'),
                                    locks.TASK, wait=locks.COMMAND):
            with pytest.raises(Busy):
                locks.hold(probe, busy=Busy)
        fcntl.flock(held, fcntl.LOCK_UN)
        locks.hold(probe, busy=Busy)
    finally:
        os.close(held)
        os.close(probe)


def test_exclusive_lease_excludes_processes_releases_on_crash_and_refuses_replacement(tmp_path):
    path = tmp_path / 'operation.lock'
    script = '''
import sys, os
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import git_mutation_lock as locks
with locks.exclusive_lease(Path(sys.argv[2]), busy=RuntimeError):
    print('held', flush=True)
    sys.stdin.readline()
    os._exit(23)
'''
    with subprocess.Popen([sys.executable, '-I', '-S', '-c', script, str(AGENT), str(path)],
                          env=isolated_env(), stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
        assert child.stdout.readline() == b'held\n'
        with pytest.raises(Busy), locks.exclusive_lease(path, busy=Busy):
            pytest.fail('second operation admitted')
        child.communicate(b'exit\n', timeout=60)
        assert child.returncode == 23
    identity = path.stat().st_ino
    with locks.exclusive_lease(path, busy=Busy) as verify:
        path.rename(tmp_path / 'old.lock')
        path.touch()
        with pytest.raises(locks.UnsafeLock):
            verify()
    assert (tmp_path / 'old.lock').stat().st_ino == identity
    (tmp_path / 'target').write_text('keep')
    path.unlink()
    path.symlink_to(tmp_path / 'target')
    with pytest.raises(locks.UnsafeLock), locks.exclusive_lease(path, busy=Busy):
        pytest.fail('symlinked lease admitted')
    assert (tmp_path / 'target').read_text() == 'keep'
