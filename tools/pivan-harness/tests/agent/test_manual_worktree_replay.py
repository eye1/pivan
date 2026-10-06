"""Selected-target replay: real disposable Git, controlled host process probes."""
import json
import os
import subprocess

import pytest

from test_task_retention import workspace, git, retention  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
import source_worktree_lifecycle as lifecycle
import task_retention_worktrees as worktrees
import task_worktree_owner as ownership
import task_manual_settlement as manual_settlement
from task_resource_fence import admission

REAL_USE = lifecycle.target_use


@pytest.fixture(autouse=True)
def isolate(monkeypatch):
    monkeypatch.setattr(lifecycle, 'retention', retention)
    monkeypatch.setattr(lifecycle, 'target_use', lambda *_: None)
    monkeypatch.setattr(manual_settlement, 'current_use', lambda *_: None)
    # Historical proof uses the same real provenance reader as the fixture.
    monkeypatch.setitem(__import__('sys').modules, 'task_retention', retention)


def check(resources, token=None):
    return lifecycle.execute(resources[0], str(resources[4]), expected=token)


def commit(root):
    git(root, 'add', '.')
    git(root, 'commit', '--allow-empty', '-m', 'manual replay fixture')


def other_task(resources, records, *, terminal=False):
    root, task, _, _, _, metadata = resources
    other = task.parent / 'T0002-other'
    other.mkdir()
    (other / 'checklist.md').write_text('## Status: ' + ('✅ Done' if terminal else '🟡 In progress') + '\n')
    data = {**metadata, 'repositories': records, 'currentLane': 'Done' if terminal else 'Coding'}
    (other / 'kanban.json').write_text(json.dumps(data))
    commit(root)
    return other, data


@pytest.mark.parametrize('legacy', [False, True])
def test_unrelated_participants_and_incomplete_other_repository_do_not_veto(resources, monkeypatch, legacy):
    root, _, scratch, primary, path, _ = resources
    if legacy:
        (ownership.registration(path) / ownership.NAME).unlink()
    other_task(resources, [{'name': 'different-repo', 'featureBranch': None, 'baseBranch': None}])
    monkeypatch.setattr(retention, 'participant_conflict', lambda *_: 'unrelated Pi still alive')
    before = git(primary, 'show-ref')
    with admission(root):
        result = check(resources)
        assert result['state'] == 'eligible', result
        assert check(resources, result['token'])['state'] == 'removed'
    assert not path.exists() and scratch.exists()
    assert git(primary, 'show-ref') == before


@pytest.mark.parametrize('record', [None, {}, {'name': 'demo'}, {'name': None, 'featureBranch': 'other'},
                                    {'name': 'demo', 'featureBranch': 42}])
def test_unknown_reference_stays_refused_with_document_and_field(resources, record):
    other, _ = other_task(resources, [record])
    result = check(resources)
    assert result['state'] == 'refused', result
    assert str(other.relative_to(resources[0])) in result['reason']
    assert 'repositories[0]' in result['reason'] and resources[4].exists()


@pytest.mark.parametrize('condition', ['unique', 'duplicate', 'branch', 'foreign', 'malformed-receipt', 'redirected-receipt'])
def test_legacy_requires_positive_git_association_and_absence(resources, condition, monkeypatch):
    root, task, scratch, primary, path, metadata = resources
    receipt = ownership.registration(path) / ownership.NAME
    receipt.unlink()
    if condition == 'duplicate':
        other_task(resources, metadata['repositories'])
    elif condition == 'branch':
        git(path, 'switch', '-c', 'actual-different')
    elif condition == 'foreign':
        monkeypatch.setattr(worktrees, 'repository_path', lambda _: root)
    elif condition == 'malformed-receipt':
        receipt.write_text('{')
    elif condition == 'redirected-receipt':
        receipt.symlink_to(scratch / 'missing-receipt')
    result = check(resources)
    if condition == 'unique':
        assert result['state'] == 'eligible', result
        # No receipt adoption and no automatic retention authorization.
        resource = worktrees.associated(root, task, metadata, scratch)[0]
        with pytest.raises((ValueError, FileNotFoundError)):
            worktrees.inspect(root, task, resource)
        assert not receipt.exists()
        assert check(resources, result['token'])['state'] == 'removed'
        assert git(primary, 'branch', '--list', 't0001-feature')
    else:
        assert result['state'] == 'refused' and path.exists(), result


@pytest.mark.parametrize('condition', ['stale', 'duplicate', 'undelivered', 'legacy'])
def test_branch_drift_uses_current_branch_and_never_deletes_stale_named_branch(resources, condition, monkeypatch):
    root, task, _, primary, path, metadata = resources
    git(primary, 'branch', 'stale-recorded', 'main')
    metadata['repositories'][0]['featureBranch'] = 'stale-recorded'
    if condition == 'duplicate':
        metadata['repositories'].append({**metadata['repositories'][0], 'featureBranch': 'another-stale'})
    (task / 'kanban.json').write_text(json.dumps(metadata))
    commit(root)
    if condition == 'legacy':
        (ownership.registration(path) / ownership.NAME).unlink()
    elif condition == 'undelivered':
        (path / 'source.txt').write_text('not delivered\n')
        git(path, 'commit', '-am', 'unmerged')
        real = subprocess.run
        monkeypatch.setattr(worktrees.subprocess, 'run', lambda args, **kw:
                            subprocess.CompletedProcess(args, 0, '[]', '') if args[0] == 'gh' else real(args, **kw))
    refs = git(primary, 'show-ref')
    result = check(resources)
    if condition == 'stale':
        assert result['state'] == 'eligible' and result['branch'] == 't0001-feature', result
        assert check(resources, result['token'])['state'] == 'removed'
    else:
        assert result['state'] == 'refused' and path.exists(), result
    assert git(primary, 'show-ref') == refs


@pytest.mark.parametrize('condition', ['settled', 'active', 'dirty', 'locked', 'missing', 'invalid', 'alias', 'concrete', 'legacy', 'modern'])
def test_historical_null_needs_committed_settled_nonownership(resources, condition):
    root, _, scratch, primary, path, _ = resources
    other, data = other_task(resources, [{'name': 'demo', 'featureBranch': None, 'baseBranch': None,
                                         'deployTarget': None, 'pullRequests': []}], terminal=True)
    before = (other / 'kanban.json').read_bytes()
    if condition == 'active':
        (other / 'checklist.md').write_text('## Status: 🟡 In progress\n')
        data['currentLane'] = 'Coding'
    elif condition == 'locked':
        (other / '.lock').write_text('{}')
    elif condition == 'missing':
        del data['repositories'][0]['featureBranch']
    elif condition == 'invalid':
        data['repositories'][0]['featureBranch'] = 42
    elif condition == 'concrete':
        data['repositories'].append({'name': 'DEMO.git', 'featureBranch': 'T0001-FEATURE'})
    elif condition == 'legacy':
        (ownership.registration(path) / ownership.NAME).unlink()
    elif condition == 'modern':
        data['schemaVersion'] = 3
    elif condition == 'alias':
        other_scratch = root / 'tmp/E0005/T0002'
        other_scratch.mkdir(parents=True)
        (other_scratch / 'source-worktree').symlink_to(os.path.relpath(path, other_scratch))
    (other / 'kanban.json').write_text(json.dumps(data))
    if condition == 'dirty':
        (other / 'kanban.json').write_text(json.dumps({**data, 'handoffEvidence': 'not committed'}))
    else:
        commit(root)
    preserved = (other / 'kanban.json').read_bytes()
    refs = git(primary, 'show-ref')
    result = check(resources)
    if condition in {'settled', 'legacy'}:
        assert result['state'] == 'eligible', result
        if condition == 'legacy':
            # Approved manual-only association; no receipt is adopted.
            assert not (ownership.registration(path) / ownership.NAME).exists()
        assert check(resources, result['token'])['state'] == 'removed'
        assert preserved == before
    else:
        assert result['state'] == 'refused' and path.exists(), result
    assert (other / 'kanban.json').read_bytes() == preserved
    assert scratch.exists() and git(primary, 'show-ref') == refs


@pytest.mark.parametrize('mutation', ['claim', 'alias', 'receipt', 'head', 'historical'])
def test_changes_during_final_live_use_invalidate_confirmation(resources, monkeypatch, mutation):
    root, task, _, primary, path, _ = resources
    if mutation == 'historical':
        other, data = other_task(resources, [{'name': 'demo', 'featureBranch': None,
                                              'baseBranch': None, 'deployTarget': None, 'pullRequests': []}], terminal=True)
    token = check(resources)['token']
    assert token
    calls = 0
    def use(*_):
        nonlocal calls
        calls += 1
        if calls == 3:
            if mutation == 'claim':
                other_task(resources, [{'name': 'demo', 'featureBranch': path.name}])
            elif mutation == 'alias':
                other_task(resources, [])
                other_scratch = root / 'tmp/E0005/T0002'
                other_scratch.mkdir(parents=True)
                (other_scratch / 'source-worktree').symlink_to(path)
            elif mutation == 'receipt':
                receipt = ownership.registration(path) / ownership.NAME
                data = json.loads(receipt.read_text())
                data['exclusive'] = False
                receipt.write_text(json.dumps(data))
            elif mutation == 'head':
                (path / 'source.txt').write_text('clean new head\n')
                git(path, 'commit', '-am', 'new head')
            else:
                (other / 'checklist.md').write_text('## Status: 🟡 In progress\n')
        return None
    monkeypatch.setattr(lifecycle, 'target_use', use)
    result = check(resources, token)
    assert result['state'] != 'removed' and path.exists(), result


@pytest.mark.parametrize('use', ['cwd', 'child', 'other-process', 'pin', 'incomplete'])
def test_file_use_only_ignores_exact_own_numeric_task_pin(resources, monkeypatch, use):
    root, task, _, _, path, _ = resources
    lines = f'p{os.getpid()}\nf9\nn{task}\n'
    if use == 'cwd':
        lines += f'fcwd\nn{path}\n'
    elif use == 'child':
        lines += f'f10\nn{task}/checklist.md\n'
    elif use == 'other-process':
        lines += f'p99999\nf9\nn{task}\n'
    elif use == 'incomplete':
        lines = ''
    monkeypatch.setattr(retention, 'command', lambda _: lines)
    monkeypatch.setattr(lifecycle, 'target_use', REAL_USE)
    result = check(resources)
    assert result['state'] == ('eligible' if use == 'pin' else 'refused'), result
