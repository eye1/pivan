import fcntl
import os

import pytest

import git_mutation_lock as locks
from harness_kit import FakeClock, build_task, build_workspace, held_writer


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
