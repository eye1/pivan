"""Real Git loss acceptance is separate from conservative/manual legacy retention."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

import pytest

from test_task_retention import workspace, git, retention  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
import source_worktree_destructive as destructive
import source_worktree_lifecycle as legacy
from task_resource_fence import admission, maintenance
from task_worktree_owner import registration, NAME


INCIDENT_LOCKS = ('pivan-release-packaging.lock', 'pivan-creation-mutation.lock')
COORDINATION_NAMES = ('pivan-primary-sync.lock', 'pivan-task-id-migration.lock', *INCIDENT_LOCKS)


@contextmanager
def incident_owner(primary, name):
    if name == 'pivan-creation-mutation.lock':
        # Exercise canonical creation's actual producer, without publishing a task.
        owner = runpy.run_path(str(Path(destructive.__file__).with_name('rh-create-task-stub.py')))
        owner['managed_creation_mutation'].__wrapped__.__globals__['WORKSPACE'] = primary
        with owner['managed_creation_mutation'](wait=False):
            yield
    else:
        # T1536's evidenced ad-hoc packaging protocol; no maintained API exists.
        with (primary / '.git' / name).open('a') as stream:
            destructive.fcntl.flock(stream.fileno(), destructive.fcntl.LOCK_EX | destructive.fcntl.LOCK_NB)
            yield


@pytest.fixture(autouse=True)
def cancellation(monkeypatch):
    monkeypatch.setattr(destructive, 'retention', retention)


def inspect(resources):
    return destructive.execute(resources[0], str(resources[4]))


def remove(resources, token, confirmation=destructive.CONFIRMATION):
    return destructive.execute(resources[0], str(resources[4]), expected=token, confirmation=confirmation)


@pytest.mark.parametrize('action', ['partial', 'timeout', 'contended'])
def test_confirmed_manual_effect_notifies_surviving_root_before_partial_or_lost_result(resources, monkeypatch, action):
    _, _, scratch, primary, path, _ = resources
    deep = path / 'content/nested/deep'
    deep.mkdir(parents=True)
    (deep / 'gone').write_bytes(b'x' * 65536)
    (deep / 'keep').write_bytes(b'y' * 8192)
    before = path.stat()
    child = (path / 'content').stat()
    token = inspect(resources)['token']
    observer = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    if action == 'contended':
        destructive.fcntl.flock(observer, destructive.fcntl.LOCK_SH | destructive.fcntl.LOCK_NB)
    real_run = subprocess.run
    effects = []

    def run(args, **kwargs):
        if args[:5] == ['git', '-C', str(primary), 'worktree', 'remove']:
            assert path.stat().st_mtime_ns > before.st_mtime_ns
            with pytest.raises(BlockingIOError):
                destructive.fcntl.flock(observer, destructive.fcntl.LOCK_SH | destructive.fcntl.LOCK_NB)
            effects.append(args)
            (deep / 'gone').unlink()
            if action == 'timeout':
                raise subprocess.TimeoutExpired(args, 60)
            return subprocess.CompletedProcess(args, 1, '', 'deterministic partial effect')
        return real_run(args, **kwargs)

    monkeypatch.setattr(destructive.subprocess, 'run', run)
    try:
        result = remove(resources, token)
        assert result['state'] == ('refused' if action == 'contended' else 'failed'), result
        assert path.stat().st_ino == before.st_ino
        assert (path / 'content').stat().st_mtime_ns == child.st_mtime_ns
        assert (deep / 'keep').read_bytes() == b'y' * 8192 and scratch.exists()
        if action == 'contended':
            assert not effects and (deep / 'gone').exists()
            assert path.stat().st_mtime_ns == before.st_mtime_ns
        else:
            assert len(effects) == 1 and not (deep / 'gone').exists()
            destructive.fcntl.flock(observer, destructive.fcntl.LOCK_SH | destructive.fcntl.LOCK_NB)
    finally:
        os.close(observer)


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
    root, task, _, primary, path, _ = resources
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
    common = primary / '.git'
    with SYNC_OWNER['sync_lock'](common):
        refused = call('source-worktree.inspect-destructive')
        assert refused['result']['state'] == 'refused', refused
    marker = common / 'pivan-primary-sync.lock'
    identity = marker.stat()
    migration = common / 'pivan-task-id-migration.lock'
    with migration.open('a') as owner:
        destructive.fcntl.flock(owner.fileno(), destructive.fcntl.LOCK_EX | destructive.fcntl.LOCK_NB)
        refused = call('source-worktree.inspect-destructive')
        assert refused['result']['state'] == 'refused', refused
        assert 'pivan-task-id-migration.lock' in refused['result']['reason']
    migration_identity = migration.stat()
    for name in INCIDENT_LOCKS:
        with incident_owner(primary, name):
            refused = call('source-worktree.inspect-destructive')
            assert refused['result']['state'] == 'refused', refused
            assert name in refused['result']['reason']
        (common / name).write_bytes(b'packaged process sentinel\n')
    incident_before = {name: ((common / name).stat().st_ino, (common / name).read_bytes())
                       for name in INCIDENT_LOCKS}
    inspected = call('source-worktree.inspect-destructive')
    assert inspected['result']['state'] == 'eligible', inspected
    with SYNC_OWNER['sync_lock'](common):
        refused = call('source-worktree.remove-destructive', expected=inspected['result']['token'],
                       confirmation='discard-worktree')
        assert refused['result']['state'] == 'refused', refused
        assert path.exists()
    for name in INCIDENT_LOCKS:
        with incident_owner(primary, name):
            refused = call('source-worktree.remove-destructive', expected=inspected['result']['token'],
                           confirmation='discard-worktree')
            assert refused['result']['state'] == 'refused' and name in refused['result']['reason'], refused
            assert path.is_dir()
        inspected = call('source-worktree.inspect-destructive')  # Fresh Recheck, not a held token lease.
        assert inspected['result']['state'] == 'eligible', inspected
    refs = git(primary, 'show-ref')
    task_bytes = (task / 'kanban.json').read_bytes()
    removed = call('source-worktree.remove-destructive', expected=inspected['result']['token'],
                   confirmation='discard-worktree')
    assert removed['result']['state'] == 'removed', removed
    assert removed['effects'] == ['destructive-worktree-only-removal']
    assert not path.exists()
    assert marker.stat().st_ino == identity.st_ino
    assert migration.stat().st_ino == migration_identity.st_ino
    assert {name: ((common / name).stat().st_ino, (common / name).read_bytes())
            for name in INCIDENT_LOCKS} == incident_before
    assert git(primary, 'show-ref') == refs
    assert (task / 'kanban.json').read_bytes() == task_bytes
    assert (resources[2] / 'evidence.log').exists()


def test_persistent_migration_and_primary_markers_preserved(resources):
    common = resources[3] / '.git'
    # The removed rh-migrate-task-ids.py producer used open('a') + flock;
    # closing deliberately left this persistent marker, just like primary sync.
    migration = common / 'pivan-task-id-migration.lock'
    with migration.open('a') as owner:
        destructive.fcntl.flock(owner.fileno(), destructive.fcntl.LOCK_EX | destructive.fcntl.LOCK_NB)
    with SYNC_OWNER['sync_lock'](common):
        pass
    markers = [migration, common / 'pivan-primary-sync.lock']
    before = [(p.stat().st_ino, p.read_bytes()) for p in markers]
    result = inspect(resources)
    assert result['state'] == 'eligible', result
    assert remove(resources, result['token'])['state'] == 'removed'
    assert [(p.stat().st_ino, p.read_bytes()) for p in markers] == before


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
    for name in COORDINATION_NAMES:
        with destructive.coordination_lock(primary / '.git', name):
            pass  # Release all descriptors on failure, residue and post-effect cancellation.
    if effect == 'residual':
        assert (path / 'recreated.txt').read_text() == 'external process residue'


SYNC_OWNER = runpy.run_path(str(Path(destructive.__file__).with_name('rh-task-pr-merge.py')))


@pytest.mark.parametrize('existing', [False, True])
def test_primary_sync_marker_is_preserved_and_cooperatively_locked(resources, existing):
    common = resources[3] / '.git'
    marker = common / 'pivan-primary-sync.lock'
    if existing:
        # Use the actual producer: its closed descriptor leaves a persistent file.
        with SYNC_OWNER['sync_lock'](common):
            pass
    before = marker.stat() if existing else None
    result = inspect(resources)
    assert result['state'] == 'eligible', result
    identity = marker.stat()
    if before:
        assert (identity.st_dev, identity.st_ino) == (before.st_dev, before.st_ino)
    refs = git(resources[3], 'show-ref')
    assert remove(resources, result['token'])['state'] == 'removed'
    assert marker.stat().st_ino == identity.st_ino
    assert marker.read_bytes() == b''
    assert git(resources[3], 'show-ref') == refs
    with SYNC_OWNER['sync_lock'](common):
        pass  # Both inspection and removal released their descriptors, never the file.


@pytest.mark.parametrize('after_inspection', [False, True])
def test_active_primary_sync_refuses_inspection_and_confirmed_removal(resources, after_inspection):
    token = inspect(resources)['token'] if after_inspection else None
    common = resources[3] / '.git'
    with SYNC_OWNER['sync_lock'](common):
        result = remove(resources, token) if after_inspection else inspect(resources)
        assert result['state'] == 'refused', result
        assert resources[4].exists()
    assert (common / 'pivan-primary-sync.lock').exists()
    assert inspect(resources)['state'] == 'eligible'


@pytest.mark.parametrize('name', COORDINATION_NAMES)
@pytest.mark.parametrize('kind', ['symlink', 'dangling', 'hardlink', 'directory', 'fifo'])
def test_unsafe_coordination_marker_refuses_without_repair(resources, kind, name):
    common = resources[3] / '.git'
    marker = common / name
    target = common / 'keep-marker-target'
    if kind == 'directory':
        marker.mkdir()
    elif kind == 'fifo':
        os.mkfifo(marker)
    elif kind == 'dangling':
        marker.symlink_to(target)
    else:
        target.write_text('preserve marker target')
        if kind == 'symlink':
            marker.symlink_to(target)
        else:
            os.link(target, marker)
    before = marker.lstat()
    assert inspect(resources)['state'] == 'refused'
    assert marker.lstat().st_ino == before.st_ino
    assert resources[4].exists()
    if kind in ('symlink', 'hardlink'):
        assert target.read_text() == 'preserve marker target'


@pytest.mark.parametrize('where,name', [
    ('common', 'index.lock'), ('common', 'HEAD.lock'),
    ('common', 'pivan-primary-sync-other.lock'), ('admin', 'index.lock'),
    ('admin', 'pivan-primary-sync.lock'), ('admin', 'pivan-task-id-migration.lock'),
    ('common', 'pivan-task-id-migration-other.lock'),
    ('common', 'pivan-release-packaging-other.lock'), ('common', 'pivan-creation-mutation-other.lock'),
    ('admin', 'pivan-release-packaging.lock'), ('admin', 'pivan-creation-mutation.lock'),
])
def test_only_exact_common_coordination_marker_is_special(resources, where, name):
    parent = resources[3] / '.git' if where == 'common' else registration(resources[4])
    marker = parent / name
    marker.write_text('real Git or unknown operation lock')
    result = inspect(resources)
    assert result['state'] == 'refused', result
    assert name in result['reason'] and not result['token']
    assert resources[4].exists()
    assert marker.read_text() == 'real Git or unknown operation lock'


@pytest.mark.parametrize('name', COORDINATION_NAMES)
@pytest.mark.parametrize('change', ['replace', 'hardlink', 'symlink'])
def test_coordination_marker_change_during_final_probe_refuses(resources, monkeypatch, change, name):
    token = inspect(resources)['token']
    marker = resources[3] / '.git' / name
    real = destructive.topology
    calls = 0
    def replace_after_final_probe(*args):
        nonlocal calls
        proof = real(*args)
        calls += 1
        if calls == 2:
            kept = marker.with_name('preserved-coordination-file')
            if change == 'hardlink':
                os.link(marker, kept)
            else:
                marker.rename(kept)
                if change == 'symlink':
                    marker.symlink_to(kept)
                else:
                    marker.touch()
        return proof
    monkeypatch.setattr(destructive, 'topology', replace_after_final_probe)
    result = remove(resources, token)
    assert result['state'] == 'refused', result
    assert resources[4].exists()
    assert marker.with_name('preserved-coordination-file').exists()


@pytest.mark.parametrize('after_inspection', [False, True])
def test_active_migration_refuses_and_recheck_recovers(resources, after_inspection):
    token = inspect(resources)['token'] if after_inspection else None
    marker = resources[3] / '.git/pivan-task-id-migration.lock'
    # Exact historical producer protocol; presence/age/lsof are not used.
    with marker.open('a') as owner:
        destructive.fcntl.flock(owner.fileno(), destructive.fcntl.LOCK_EX | destructive.fcntl.LOCK_NB)
        result = remove(resources, token) if after_inspection else inspect(resources)
        assert result['state'] == 'refused' and not result['token'], result
        assert 'Task ID migration is active' in result['reason']
        assert resources[4].exists()
        # Acquisition failure must also release the earlier primary-sync lock.
        with SYNC_OWNER['sync_lock'](resources[3] / '.git'):
            pass
    assert inspect(resources)['state'] == 'eligible'


@pytest.mark.parametrize('name', ['index.lock', 'pivan-unknown.lock', 'locked'])
def test_new_git_blocker_before_final_probe_refuses(resources, monkeypatch, name):
    token = inspect(resources)['token']
    marker = registration(resources[4]) / name
    real = destructive.topology
    calls = 0
    def block_before_probe(*args):
        nonlocal calls
        calls += 1
        if calls == 2:
            marker.write_text('new actual blocker')
        return real(*args)
    monkeypatch.setattr(destructive, 'topology', block_before_probe)
    result = remove(resources, token)
    assert result['state'] == 'refused' and name in result['reason'], result
    assert resources[4].exists() and marker.read_text() == 'new actual blocker'


def test_migration_cannot_enter_during_inspection_or_git_effect(resources, monkeypatch):
    marker = resources[3] / '.git/pivan-task-id-migration.lock'
    probes = []
    def probe():
        with marker.open('a') as owner:
            with pytest.raises(BlockingIOError):
                destructive.fcntl.flock(owner.fileno(), destructive.fcntl.LOCK_EX | destructive.fcntl.LOCK_NB)
        probes.append(True)
    real_fingerprint = destructive.fingerprint
    def fingerprint(proof):
        probe()
        return real_fingerprint(proof)
    monkeypatch.setattr(destructive, 'fingerprint', fingerprint)
    token = inspect(resources)['token']
    real_run = subprocess.run
    def run(args, **kwargs):
        if args[:5] == ['git', '-C', str(resources[3]), 'worktree', 'remove']:
            probe()
        return real_run(args, **kwargs)
    monkeypatch.setattr(destructive.subprocess, 'run', run)
    assert remove(resources, token)['state'] == 'removed'
    assert probes == [True, True, True]
    with marker.open('a') as owner:
        destructive.fcntl.flock(owner.fileno(), destructive.fcntl.LOCK_EX | destructive.fcntl.LOCK_NB)


def test_primary_sync_cannot_enter_during_git_removal(resources, monkeypatch):
    token = inspect(resources)['token']
    real = subprocess.run
    probed = []
    def run(args, **kwargs):
        if args[:5] == ['git', '-C', str(resources[3]), 'worktree', 'remove']:
            code = (
                'import runpy, sys; from pathlib import Path\n'
                'sys.path.insert(0, str(Path(sys.argv[1]).parent))\n'
                'owner = runpy.run_path(sys.argv[1])\n'
                'try:\n'
                '    with owner["sync_lock"](Path(sys.argv[2])): pass\n'
                'except owner["Refusal"]: sys.exit(23)\n'
            )
            attempt = real([sys.executable, '-c', code,
                            str(Path(destructive.__file__).with_name('rh-task-pr-merge.py')),
                            str(resources[3] / '.git')], capture_output=True, text=True, timeout=10)
            assert attempt.returncode == 23, attempt.stderr
            probed.append(True)
        return real(args, **kwargs)
    monkeypatch.setattr(destructive.subprocess, 'run', run)
    assert remove(resources, token)['state'] == 'removed'
    assert probed == [True]
    with SYNC_OWNER['sync_lock'](resources[3] / '.git'):
        pass


def test_inspection_holds_coordination_until_token_is_built(resources, monkeypatch):
    real = destructive.fingerprint
    def fingerprint(proof):
        with pytest.raises(SYNC_OWNER['Refusal'], match='another primary sync is active'):
            with SYNC_OWNER['sync_lock'](resources[3] / '.git'):
                pass
        return real(proof)
    monkeypatch.setattr(destructive, 'fingerprint', fingerprint)
    assert inspect(resources)['state'] == 'eligible'


@pytest.mark.parametrize('name', COORDINATION_NAMES)
@pytest.mark.parametrize('operation', ['open', 'flock'])
def test_coordination_io_errors_refuse_without_removal(resources, monkeypatch, operation, name):
    token = inspect(resources)['token']
    marker = resources[3] / '.git' / name
    identity = marker.stat()
    if operation == 'open':
        real = os.open
        def fail(path, *args, **kwargs):
            if Path(path) == marker:
                raise PermissionError('fixture coordination open denied')
            return real(path, *args, **kwargs)
        monkeypatch.setattr(destructive.os, 'open', fail)
    else:
        real = destructive.fcntl.flock
        def fail(fd, flags):
            if os.fstat(fd).st_ino == identity.st_ino:
                raise OSError('fixture coordination lock failed')
            return real(fd, flags)
        monkeypatch.setattr(destructive.fcntl, 'flock', fail)
    result = remove(resources, token)
    assert result['state'] == 'refused', result
    assert resources[4].exists()
    assert marker.stat().st_ino == identity.st_ino


@pytest.mark.parametrize('names', [(name,) for name in INCIDENT_LOCKS] + [INCIDENT_LOCKS])
@pytest.mark.parametrize('selected_primary', [False, True])
def test_incident_persistent_sentinels_allow_removal_and_preserve_resources(resources, names, selected_primary):
    root, task, scratch, primary, path, metadata = resources
    unrelated = path
    if selected_primary:
        path = path.parent.parent / root.name / 'workspace-feature'
        path.parent.mkdir()
        git(root, 'worktree', 'add', '-b', 'workspace-feature', str(path))
        primary = root
        resources = root, task, scratch, primary, path, metadata
    common = primary / '.git'
    for name in names:
        with incident_owner(primary, name):
            pass
        (common / name).write_bytes(b'persistent sentinel bytes\n')
    before = {name: ((common / name).stat().st_ino, (common / name).read_bytes()) for name in names}
    refs = git(primary, 'show-ref')
    task_bytes = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
    result = inspect(resources)
    assert result['state'] == 'eligible', result
    assert remove(resources, result['token'])['state'] == 'removed'
    assert {name: ((common / name).stat().st_ino, (common / name).read_bytes()) for name in names} == before
    assert git(primary, 'show-ref') == refs
    assert {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()} == task_bytes
    assert (scratch / 'evidence.log').exists()
    if selected_primary:
        assert unrelated.is_dir()


@pytest.mark.parametrize('name', INCIDENT_LOCKS)
@pytest.mark.parametrize('after_inspection', [False, True])
def test_incident_holder_refuses_then_fresh_recheck_recovers(resources, name, after_inspection):
    token = inspect(resources)['token'] if after_inspection else None
    with incident_owner(resources[3], name):
        result = remove(resources, token) if after_inspection else inspect(resources)
        assert result['state'] == 'refused' and name in result['reason'] and not result['token'], result
        assert resources[4].is_dir()
        # All earlier acquisitions must unwind on partial acquisition failure.
        for earlier in COORDINATION_NAMES[:COORDINATION_NAMES.index(name)]:
            with destructive.coordination_lock(resources[3] / '.git', earlier):
                pass
    assert inspect(resources)['state'] == 'eligible'


@pytest.mark.parametrize('name', INCIDENT_LOCKS)
def test_incident_absent_marker_excludes_late_holder_through_token_and_effect(resources, monkeypatch, name):
    marker = resources[3] / '.git' / name
    assert not marker.exists()
    probes = []
    def probe():
        with pytest.raises((BlockingIOError, RuntimeError), match='busy|temporarily unavailable|would block'):
            with incident_owner(resources[3], name):
                pytest.fail('producer entered a protected operation')
        probes.append(True)
    real_fingerprint = destructive.fingerprint
    def fingerprint(proof):
        probe()
        return real_fingerprint(proof)
    monkeypatch.setattr(destructive, 'fingerprint', fingerprint)
    token = inspect(resources)['token']
    identity = marker.stat().st_ino
    real_run = subprocess.run
    def run(args, **kwargs):
        if args[:5] == ['git', '-C', str(resources[3]), 'worktree', 'remove']:
            probe()
        return real_run(args, **kwargs)
    monkeypatch.setattr(destructive.subprocess, 'run', run)
    assert remove(resources, token)['state'] == 'removed'
    assert probes == [True, True, True]
    assert marker.stat().st_ino == identity
    with incident_owner(resources[3], name):
        pass


@pytest.mark.parametrize('name', INCIDENT_LOCKS)
@pytest.mark.parametrize('change', ['replace', 'unlink'])
def test_incident_marker_rebound_during_acquisition_refuses(resources, monkeypatch, name, change):
    marker = resources[3] / '.git' / name
    marker.write_bytes(b'keep original inode')
    original = marker.stat().st_ino
    real = destructive.fcntl.flock
    def flock(fd, flags):
        result = real(fd, flags)
        if os.fstat(fd).st_ino == original:
            marker.rename(marker.with_name('preserved-original'))
            if change == 'replace':
                marker.write_bytes(b'replacement')
        return result
    monkeypatch.setattr(destructive.fcntl, 'flock', flock)
    result = inspect(resources)
    assert result['state'] == 'refused' and name in result['reason'], result
    assert resources[4].is_dir()
    assert marker.with_name('preserved-original').read_bytes() == b'keep original inode'


@pytest.mark.parametrize('outcome', ['success', 'cancel', 'exception', 'stale-token'])
def test_coordination_has_stable_order_and_reverse_release(resources, monkeypatch, outcome):
    common = resources[3] / '.git'
    token = inspect(resources)['token']
    real_lock = destructive.coordination_lock
    events = []
    @contextmanager
    def lock(directory, name):
        with real_lock(directory, name) as fd:
            events.append(('acquire', name))
            try:
                yield fd
            finally:
                events.append(('release', name))
        # The descriptor is actually closed, not just recorded as released.
        with real_lock(directory, name):
            pass
    monkeypatch.setattr(destructive, 'coordination_lock', lock)
    if outcome == 'cancel':
        monkeypatch.setattr(retention, '_CANCELLED', True)
    elif outcome == 'exception':
        def fail(_):
            raise RuntimeError('fixture token construction failed')
        monkeypatch.setattr(destructive, 'fingerprint', fail)
    result = remove(resources, 'stale' if outcome == 'stale-token' else token)
    assert result['state'] == ('removed' if outcome == 'success' else 'refused'), result
    assert events == ([('acquire', name) for name in COORDINATION_NAMES]
                      + [('release', name) for name in reversed(COORDINATION_NAMES)])
    for name in COORDINATION_NAMES:
        with real_lock(common, name):
            pass


def test_missing_physical_path_is_not_an_absent_registration_api(resources):
    _, _, _, primary, path, _ = resources
    # Disposable fixture only: keep registration but remove physical identity via a move.
    admin = registration(path)
    path.rename(path.with_name('preserved-physical-checkout'))
    result = inspect(resources)
    assert result['state'] == 'refused' and not result['token'], result
    assert admin.is_dir()
    assert (primary / '.git').is_dir()
