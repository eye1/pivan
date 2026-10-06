"""Real Git loss acceptance is separate from conservative/manual legacy retention."""
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

from test_task_retention import workspace, git, retention  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
import source_worktree_destructive as destructive
import source_worktree_lifecycle as legacy
from task_resource_fence import admission, maintenance
from task_worktree_owner import registration, NAME


@pytest.fixture(autouse=True)
def cancellation(monkeypatch):
    monkeypatch.setattr(destructive, 'retention', retention)


def inspect(resources):
    return destructive.execute(resources[0], str(resources[4]))


def remove(resources, token, confirmation=destructive.CONFIRMATION):
    return destructive.execute(resources[0], str(resources[4]), expected=token, confirmation=confirmation)


@pytest.mark.parametrize('condition', ['dirty', 'untracked', 'nonterminal', 'malformed', 'missing',
                                     'unordered', 'task-lock', 'receiptless', 'corrupt-receipt', 'undelivered'])
def test_explicit_loss_acceptance_ignores_task_history_and_preserves_resources(resources, condition):
    root, task, scratch, primary, path, metadata = resources
    if condition == 'dirty':
        (path / 'source.txt').write_text('uncommitted lost with confirmation')
    elif condition == 'untracked':
        (path / 'untracked.txt').write_text('untracked lost with confirmation')
    elif condition == 'nonterminal':
        (task / 'checklist.md').write_text('## Status: 🟡 In progress\n')
    elif condition == 'malformed':
        (task / 'kanban.json').write_text('{broken')
    elif condition == 'missing':
        (task / 'kanban.json').unlink()
        (task / 'checklist.md').unlink()
    elif condition == 'unordered':
        metadata['transitions'] = [
            dict(at='2026-09-30T10:00:00Z', phase='done', fromLane='Review/PR', toLane='Done'),
            dict(at='2026-09-29T10:00:00Z', phase='done', fromLane='Review/PR', toLane='Done')]
        metadata['scheduler'] = {'runState': 'failed'}
        (task / 'kanban.json').write_text(json.dumps(metadata))
    elif condition == 'task-lock':
        (task / '.lock').write_text('active task claim')
    elif condition == 'receiptless':
        (registration(path) / NAME).unlink()
    elif condition == 'corrupt-receipt':
        (registration(path) / NAME).write_text('{broken')
    else:
        (path / 'source.txt').write_text('undelivered branch work')
        git(path, 'commit', '-am', 'undelivered')
    git(primary, 'worktree', 'add', '--detach', str(path.parent / 'unrelated'), 'main')
    before_refs = git(primary, 'show-ref')
    remote_refs = git(primary, 'ls-remote', '--refs', 'origin')
    task_bytes = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
    primary_bytes = (primary / 'source.txt').read_bytes()
    result = inspect(resources)
    assert result['state'] == 'eligible', result
    assert remove(resources, result['token'], None)['state'] == 'refused'
    assert remove(resources, result['token'], 'yes')['state'] == 'refused'
    assert path.exists()
    # An active task inode lease is not a physical-cleanup lock.
    with admission(task, exclusive=True):
        result = remove(resources, result['token'])
    assert result['state'] == 'removed', result
    assert not path.exists()
    assert git(primary, 'show-ref') == before_refs
    assert git(primary, 'ls-remote', '--refs', 'origin') == remote_refs
    assert (primary / 'source.txt').read_bytes() == primary_bytes
    assert (path.parent / 'unrelated/source.txt').exists()
    assert {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()} == task_bytes
    assert (scratch / 'evidence.log').exists() and (scratch / 'source-worktree').is_symlink()
    assert remove(resources, result['token'])['state'] == 'refused'


def test_fresh_packaged_cli_process_inspects_and_removes_without_test_import_paths(resources):
    root, task, _, _, path, _ = resources
    (root / 'AGENTS.md').write_text('# Packaged operation fixture\n')
    (root / 'README.md').write_text('# Workspace\n')
    (task / 'kanban.json').write_text('{malformed historical task}')
    duplicate = task.with_name(task.name[:5] + '-duplicate-history')
    duplicate.mkdir()
    (duplicate / 'checklist.md').write_text('invalid unrelated history')
    (path / 'untracked.txt').write_text('explicitly discarded')
    cli = Path(__file__).resolve().parents[2] / 'cli.py'
    env = {key: value for key, value in os.environ.items() if key != 'PYTHONPATH'}
    def call(operation, **intent):
        request = dict(version=1, id='fresh-process', operation=operation, workspace=str(root),
                       payload=dict(parentPid=str(os.getpid()), checkout=str(path), **intent))
        result = subprocess.run([sys.executable, '-E', '-s', '-B', str(cli), 'app'], input=json.dumps(request),
                                env=env, text=True, capture_output=True, timeout=30)
        assert result.returncode == 0, result.stderr + result.stdout
        return json.loads(result.stdout)
    inspected = call('source-worktree.inspect-destructive')
    assert inspected['result']['state'] == 'eligible', inspected
    removed = call('source-worktree.remove-destructive', expected=inspected['result']['token'],
                   confirmation='discard-worktree')
    assert removed['result']['state'] == 'removed', removed
    assert removed['effects'] == ['destructive-worktree-only-removal']
    assert not path.exists()


def test_legacy_caller_stays_conservative(resources, monkeypatch):
    monkeypatch.setattr(legacy, 'target_use', lambda *_: None)
    (resources[4] / 'source.txt').write_text('dirty')
    assert legacy.execute(resources[0], str(resources[4]))['state'] == 'refused'
    assert inspect(resources)['state'] == 'eligible'


def test_dirty_edits_and_task_changes_do_not_stale_physical_confirmation(resources):
    token = inspect(resources)['token']
    (resources[4] / 'source.txt').write_text('edit after inspection')
    (resources[1] / 'kanban.json').write_text('broken after inspection')
    assert remove(resources, token)['state'] == 'removed'


def test_detached_and_exact_punctuation_path(resources, monkeypatch):
    root, task, scratch, primary, path, metadata = resources
    moved = path.with_name("detached space; ' $(not-a-shell)")
    git(primary, 'worktree', 'move', str(path), str(moved))
    git(moved, 'checkout', '--detach')
    changed = root, task, scratch, primary, moved, metadata
    result = inspect(changed)
    assert 'Detached HEAD' in result['branch']
    assert remove(changed, result['token'])['state'] == 'removed'


def test_primary_child_alias_foreign_and_registration_redirect_refused(resources, tmp_path):
    root, _, _, primary, path, _ = resources
    alias = path.with_name('alias')
    alias.symlink_to(path, target_is_directory=True)
    for target in (primary, path.parent, path / 'source.txt', alias, str(path) + '/../' + path.name):
        result = destructive.execute(root, str(target))
        assert result['state'] == 'refused', result
    # A linked checkout under the wrong configured repository group is not admitted.
    foreign = path.parent.parent / 'foreign' / path.name
    foreign.parent.mkdir()
    git(primary, 'worktree', 'move', str(path), str(foreign))
    assert destructive.execute(root, str(foreign))['state'] == 'refused'
    git(primary, 'worktree', 'move', str(foreign), str(path))
    (registration(path) / 'gitdir').write_text(str(primary / '.git'))
    assert inspect(resources)['state'] == 'refused'
    assert path.exists()


def test_changed_physical_identity_during_final_probe_preserves_both_worktrees(resources, monkeypatch):
    _, _, _, primary, path, _ = resources
    token = inspect(resources)['token']
    real = destructive.topology
    calls = 0
    def replace_before_final_probe(*args):
        nonlocal calls
        calls += 1
        if calls == 2:
            git(primary, 'worktree', 'move', str(path), str(path.with_name('keep-original')))
            git(primary, 'worktree', 'add', '--detach', str(path), 'main')
        return real(*args)
    monkeypatch.setattr(destructive, 'topology', replace_before_final_probe)
    assert remove(resources, token)['state'] == 'refused'
    assert path.exists() and path.with_name('keep-original').exists()


def test_registration_replacement_stales_confirmation(resources):
    root, _, _, primary, path, _ = resources
    token = inspect(resources)['token']
    moved = path.with_name('original-preserved')
    git(primary, 'worktree', 'move', str(path), str(moved))
    git(primary, 'worktree', 'add', '--detach', str(path), 'main')
    assert remove(resources, token)['state'] == 'refused'
    assert path.exists() and moved.exists()


def test_cleanup_locks_cancellation_and_final_identity_race(resources, monkeypatch):
    root, _, _, _, path, _ = resources
    token = inspect(resources)['token']
    with maintenance(root):
        assert remove(resources, token)['state'] == 'refused'
    with admission(root, exclusive=True):
        assert remove(resources, token)['state'] == 'refused'
    admin = registration(path)
    (admin / 'locked').write_text('keep actual Git lock')
    assert remove(resources, token)['state'] == 'refused'
    assert (admin / 'locked').read_text() == 'keep actual Git lock'
    (admin / 'locked').unlink()  # fixture teardown, never production recovery
    real = destructive.topology
    calls = 0
    def cancel_after_final_probe(*args):
        nonlocal calls
        proof = real(*args)
        calls += 1
        if calls == 2:
            monkeypatch.setattr(retention, '_CANCELLED', True)
        return proof
    monkeypatch.setattr(destructive, 'topology', cancel_after_final_probe)
    assert 'cancelled' in remove(resources, token)['reason']
    assert path.exists()


@pytest.mark.parametrize('effect', ['failure', 'residual', 'cancel-after-effect'])
def test_git_effect_truth_and_exact_single_force(resources, monkeypatch, effect):
    _, _, scratch, primary, path, _ = resources
    token = inspect(resources)['token']
    real = subprocess.run
    def run(args, **kwargs):
        if args[:5] == ['git', '-C', str(primary), 'worktree', 'remove']:
            assert args == ['git', '-C', str(primary), 'worktree', 'remove', '--force', '--', str(path)]
            if effect == 'failure':
                return subprocess.CompletedProcess(args, 1, '', 'fixture Git refusal')
            result = real(args, **kwargs)
            if effect == 'residual':
                path.mkdir()
                (path / 'recreated.txt').write_text('external process residue')
            else:
                monkeypatch.setattr(retention, '_CANCELLED', True)
            return result
        return real(args, **kwargs)
    monkeypatch.setattr(destructive.subprocess, 'run', run)
    result = remove(resources, token)
    assert result['state'] == ('removed' if effect == 'cancel-after-effect' else 'failed'), result
    assert scratch.exists()
    if effect == 'residual':
        assert (path / 'recreated.txt').read_text() == 'external process residue'
