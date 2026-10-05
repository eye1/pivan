"""Manual removal uses real Git; only host live-use probes are fixture-controlled."""
import json
import subprocess

import pytest

from test_task_retention import workspace, git, retention  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
import source_worktree_lifecycle as lifecycle
import task_worktree_owner as ownership
from task_resource_fence import admission, maintenance


@pytest.fixture(autouse=True)
def same_retention(monkeypatch):
    monkeypatch.setattr(lifecycle, "retention", retention)
    monkeypatch.setattr(lifecycle, "target_use", lambda *_: None)


def inspect(resources):
    root, _, _, _, path, _ = resources
    return lifecycle.execute(root, str(path))


def remove(resources, token):
    root, _, _, _, path, _ = resources
    return lifecycle.execute(root, str(path), expected=token)


def test_confirmed_removal_preserves_refs_primary_task_scratch_and_aliases(resources):
    root, task, scratch, primary, path, _ = resources
    before = git(primary, "show-ref")
    remote = git(primary, "ls-remote", "--refs", "origin")
    result = inspect(resources)
    assert result['state'] == 'eligible', result
    assert path.exists()
    assert not (root / 'tmp/.pivan-maintenance/retention-v1.json').exists()
    removed = remove(resources, result['token'])
    assert removed['state'] == 'removed', removed
    assert not path.exists()
    assert str(path) not in git(primary, 'worktree', 'list', '--porcelain')
    assert git(primary, 'show-ref') == before
    assert git(primary, 'ls-remote', '--refs', 'origin') == remote
    assert (primary / 'source.txt').exists() and (task / 'checklist.md').exists()
    assert (scratch / 'evidence.log').exists() and (scratch / 'source-worktree').is_symlink()
    assert remove(resources, result['token'])['state'] == 'refused'


@pytest.mark.parametrize('condition', ['dirty', 'untracked', 'task-lock', 'git-lock', 'nonexclusive',
                                     'nonterminal', 'live', 'unavailable', 'shared'])
def test_refusal_preserves_everything(resources, monkeypatch, condition):
    root, task, scratch, primary, path, metadata = resources
    if condition == 'dirty':
        (path / 'source.txt').write_text('keep unsaved disk work')
    elif condition == 'untracked':
        (path / 'new.txt').write_text('keep')
    elif condition == 'task-lock':
        (task / '.lock').write_text('{}')
    elif condition == 'git-lock':
        (ownership.registration(path) / 'locked').write_text('keep')
    elif condition == 'nonexclusive':
        receipt = ownership.registration(path) / ownership.NAME
        data = json.loads(receipt.read_text())
        data['exclusive'] = False
        receipt.write_text(json.dumps(data))
    elif condition == 'nonterminal':
        (task / 'checklist.md').write_text('## Status: 🟡 In progress\n')
        git(root, 'add', '.')
        git(root, 'commit', '-m', 'reopen')
    elif condition == 'live':
        monkeypatch.setattr(lifecycle, 'target_use', lambda *_: 'live process')
    elif condition == 'unavailable':
        def unavailable(*_):
            raise ValueError('process probe unavailable')
        monkeypatch.setattr(lifecycle, 'target_use', unavailable)
    else:
        other = task.parent / 'T0002-other'
        other.mkdir()
        (other / 'checklist.md').write_text('## Status: 🟡 In progress\n')
        (other / 'kanban.json').write_text(json.dumps(metadata))
        git(root, 'add', '.')
        git(root, 'commit', '-m', 'shared')
    assert inspect(resources)['state'] == 'refused'
    assert remove(resources, 'not-a-permit')['state'] == 'refused'
    assert path.exists() and scratch.exists()


def test_stale_confirmation_and_reopened_task_are_refused(resources):
    root, task, _, _, path, metadata = resources
    token = inspect(resources)['token']
    metadata['handoffEvidence'] = 'changed lifecycle evidence'
    (task / 'kanban.json').write_text(json.dumps(metadata))
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'changed task')
    result = remove(resources, token)
    assert result['state'] == 'refused', result
    assert path.exists()


def test_admission_and_maintenance_are_not_bypassed(resources):
    root, _, _, _, path, _ = resources
    token = inspect(resources)['token']
    with admission(root, exclusive=True):
        assert remove(resources, token)['state'] == 'refused'
    with maintenance(root):
        assert remove(resources, token)['state'] == 'refused'
    assert path.exists()


def test_primary_alias_child_outside_and_traversal_refused(resources, tmp_path):
    root, _, _, primary, path, _ = resources
    alias = tmp_path / 'alias'
    alias.symlink_to(path, target_is_directory=True)
    for target in (primary, alias, path / 'source.txt', tmp_path, str(path) + '/../' + path.name):
        assert lifecycle.execute(root, str(target))['state'] == 'refused'
    assert path.exists()


def test_paths_with_spaces_use_exact_owning_git_argv(resources, monkeypatch):
    root, task, scratch, primary, path, metadata = resources
    new_root = path.parent.parent.with_name('worktrees with spaces')
    moved = new_root / path.parent.name / path.name
    moved.parent.mkdir(parents=True)
    git(primary, 'worktree', 'move', str(path), str(moved))
    monkeypatch.setenv('PIVAN_WORKTREE_ROOT', str(new_root))
    for alias in (scratch / 'source-worktree', scratch / 'source-worktrees/demo'):
        alias.unlink()
        alias.symlink_to(moved, target_is_directory=True)
    moved_resources = root, task, scratch, primary, moved, metadata
    result = inspect(moved_resources)
    assert result['state'] == 'eligible', result
    assert remove(moved_resources, result['token'])['state'] == 'removed'
    assert scratch.exists() and not moved.exists()


def test_workspace_cancellation_after_final_git_probe_refuses_mutation(resources, monkeypatch):
    token = inspect(resources)['token']
    real = lifecycle.worktrees.inspect
    calls = 0
    def cancel_after_probe(*args, **kwargs):
        nonlocal calls
        proof = real(*args, **kwargs)
        calls += 1
        if calls == 2:
            monkeypatch.setattr(retention, '_CANCELLED', True)
        return proof
    monkeypatch.setattr(lifecycle.worktrees, 'inspect', cancel_after_probe)
    result = remove(resources, token)
    assert result['state'] != 'removed'
    assert 'cancelled' in result['reason']
    assert resources[4].exists()


def test_squash_delivery_requires_exact_head_and_reachable_merge(resources, monkeypatch):
    _, _, _, primary, path, _ = resources
    (path / 'source.txt').write_text('squash delivered\n')
    git(path, 'commit', '-am', 'squash feature')
    head = git(path, 'rev-parse', 'HEAD')
    git(primary, 'merge', '--squash', 't0001-feature')
    git(primary, 'commit', '-m', 'squash merge')
    git(primary, 'push', 'origin', 'main')
    merge = git(primary, 'rev-parse', 'HEAD')
    real = subprocess.run
    def github(args, **kwargs):
        if args[0] == 'gh':
            return subprocess.CompletedProcess(args, 0, json.dumps([{
                'state': 'MERGED', 'headRefOid': head, 'baseRefName': 'main',
                'mergeCommit': {'oid': merge},
            }]), '')
        return real(args, **kwargs)
    monkeypatch.setattr(lifecycle.worktrees.subprocess, 'run', github)
    assert inspect(resources)['state'] == 'eligible'
    (path / 'source.txt').write_text('newer undelivered work\n')
    git(path, 'commit', '-am', 'new head')
    assert inspect(resources)['state'] == 'refused'
    assert path.exists()


def test_disk_change_during_final_admission_and_partial_failure_are_not_success(resources, monkeypatch):
    _, _, scratch, _, path, _ = resources
    token = inspect(resources)['token']
    calls = 0
    def race(*_):
        nonlocal calls
        calls += 1
        if calls == 2:
            (path / 'source.txt').write_text('concurrent external write')
        return None
    monkeypatch.setattr(lifecycle, 'target_use', race)
    result = remove(resources, token)
    assert result['state'] != 'removed', result
    assert (path / 'source.txt').read_text() == 'concurrent external write'
    assert scratch.exists()


def test_ordinary_git_failure_and_cancellation_preserve_truth(resources, monkeypatch):
    root, _, scratch, primary, path, _ = resources
    token = inspect(resources)['token']
    monkeypatch.setattr(retention, '_CANCELLED', True)
    assert remove(resources, token)['state'] == 'refused'
    monkeypatch.setattr(retention, '_CANCELLED', False)
    real = subprocess.run
    def refuse(args, **kwargs):
        if args[:5] == ['git', '-C', str(primary), 'worktree', 'remove']:
            assert '--force' not in args
            return subprocess.CompletedProcess(args, 1, '', 'ordinary Git refused')
        return real(args, **kwargs)
    monkeypatch.setattr(lifecycle.worktrees.subprocess, 'run', refuse)
    result = remove(resources, token)
    assert result['state'] == 'failed', result
    assert path.exists() and scratch.exists()
