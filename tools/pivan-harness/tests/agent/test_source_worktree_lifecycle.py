"""Manual removal uses real Git; only host live-use probes are fixture-controlled."""
import json
import subprocess
import sys
from pathlib import Path

import pytest

from test_task_retention import workspace, git, retention  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
import source_worktree_lifecycle as lifecycle
import task_worktree_owner as ownership
from task_resource_fence import admission, maintenance
from task_state_io import task_writer

REAL_TARGET_USE = lifecycle.target_use


# These bodies establish identical final ownership irrespective of the incoming
# receipt: collapse only that redundant setup axis, not the condition matrices.
RESET_OWNERSHIP_TESTS = {
    'test_existing_receipts_never_fall_back',
    'test_legacy_requires_unique_physical_association',
    'test_receipt_appearance_invalidates_manual_proof',
    'test_manual_inspection_does_not_authorize_automatic_retention',
}


def pytest_generate_tests(metafunc):
    if 'same_retention' not in metafunc.fixturenames:
        return
    if metafunc.function.__name__ in RESET_OWNERSHIP_TESTS:
        values = ['receipt']
    else:
        # Distinct legacy success and branch-drift behavior still run routinely;
        # other historical fixture permutations remain exhaustive, not deleted.
        legacy = 'legacy' if metafunc.function.__name__ in {
            'test_confirmed_removal_preserves_refs_primary_task_scratch_and_aliases',
            'test_receipt_backed_branch_drift_uses_current_verified_branch',
        } else pytest.param('legacy', marks=pytest.mark.qualification)
        values = ['receipt', legacy]
    metafunc.parametrize('same_retention', values, indirect=True)


@pytest.fixture(autouse=True)
def same_retention(monkeypatch, resources, request):
    monkeypatch.setattr(lifecycle, "retention", retention)
    monkeypatch.setattr(lifecycle, "target_use", lambda *_: None)
    if request.param == 'legacy':
        (ownership.registration(resources[4]) / ownership.NAME).unlink()


def inspect(resources):
    root, _, _, _, path, _ = resources
    return lifecycle.execute(root, str(path))


def remove(resources, token):
    root, _, _, _, path, _ = resources
    return lifecycle.execute(root, str(path), expected=token)


def historical_null_task(resources, *, after=False):
    root, task, _, _, _, metadata = resources
    parent = task.parent if after else root / 'epics/E0001-history'
    other = parent / 'T0108-unified-task-run-contract'
    other.mkdir(parents=True)
    (other / 'checklist.md').write_text('## Status: ✅ Done\n')
    historical = json.loads(json.dumps(metadata))
    historical['schemaVersion'] = 1
    historical['handoffEvidence'] = (
        't108-unified-task-run-contract; e0007-t108-unified-task-run-contract; '
        'association was not uniquely derivable')
    historical['repositories'] = [
        {'name': 'km-repo-tasks', 'baseBranch': None, 'featureBranch': None,
         'deployTarget': None, 'pullRequests': []},
        {'name': 'demo', 'baseBranch': None, 'featureBranch': None,
         'deployTarget': None, 'pullRequests': []},
    ]
    (other / 'kanban.json').write_text(json.dumps(historical))
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'historical null branches with ambiguous preserved text')
    return other, historical


@pytest.mark.parametrize('after', [False, pytest.param(True, marks=pytest.mark.qualification),
                                 pytest.param('multiple', marks=pytest.mark.qualification)])
def test_historical_null_reference_receipt_only_removal(resources, after):
    root, _, scratch, primary, path, _ = resources
    historical_null_task(resources, after=after)
    if after == 'multiple':
        historical_null_task(resources, after=False)
    receipt_exists = (ownership.registration(path) / ownership.NAME).exists()
    documents = {p: p.read_bytes() for p in root.glob('epics/*/*/*') if p.is_file()}
    refs = git(primary, 'show-ref')
    remote = git(primary, 'ls-remote', '--refs', 'origin')
    evidence = (scratch / 'evidence.log').read_bytes()
    result = inspect(resources)
    if not receipt_exists:
        assert result['state'] == 'refused', result
        assert 'repositories[1].featureBranch' in result['reason']
        assert path.exists()
        return
    assert result['state'] == 'eligible', result
    assert remove(resources, result['token'])['state'] == 'removed'
    assert str(path) not in git(primary, 'worktree', 'list', '--porcelain')
    assert git(primary, 'show-ref') == refs
    assert git(primary, 'ls-remote', '--refs', 'origin') == remote
    assert all(p.read_bytes() == content for p, content in documents.items())
    assert (scratch / 'evidence.log').read_bytes() == evidence


@pytest.mark.qualification
@pytest.mark.parametrize('condition', [
    'active', 'unknown-status', 'lane-conflict', 'malformed', 'dirty-state',
    'lock', 'session', 'scheduler', 'remote-ci', 'missing-name', 'missing-branch',
    'invalid-branch', 'concrete-claim', 'relative-alias', 'exact-alias',
    'nonexclusive', 'wrong-workspace', 'wrong-task-inode', 'redirected-receipt',
    'malformed-receipt', 'changed-registration', 'modern-schema', 'alias-file', 'alias-parent-file',
])
def test_historical_null_never_overrides_uncertain_or_positive_evidence(resources, condition):
    root, task, scratch, primary, path, _ = resources
    other, data = historical_null_task(resources)
    document = other / 'kanban.json'
    if condition == 'active':
        (other / 'checklist.md').write_text('## Status: 🟡 In progress\n')
        data['currentLane'] = 'Coding'
    elif condition == 'unknown-status':
        (other / 'checklist.md').write_text('## Status: unknown\n')
    elif condition == 'lane-conflict':
        data['currentLane'] = 'Coding'
    elif condition == 'modern-schema':
        data['schemaVersion'] = 2
        data['localValidation'] = {'version': 1, 'requirements': [], 'observations': []}
    elif condition in ('alias-file', 'alias-parent-file'):
        other_scratch = root / 'tmp/E0001/T0108'
        other_scratch.mkdir(parents=True)
        name = 'source-worktree' if condition == 'alias-file' else 'source-worktrees'
        (other_scratch / name).write_text('uncertain historical alias evidence')
    elif condition == 'lock':
        (other / '.lock').write_text('{}')
    elif condition == 'session':
        data['ownerSession'] = 'unresolved'
    elif condition == 'scheduler':
        data['scheduler'] = {'runState': 'running'}
    elif condition == 'remote-ci':
        data['remoteCi'] = {'activeRequests': [{}]}
    elif condition == 'missing-name':
        data['repositories'][1]['name'] = None
    elif condition == 'missing-branch':
        del data['repositories'][1]['featureBranch']
    elif condition == 'invalid-branch':
        data['repositories'][1]['featureBranch'] = 42
    elif condition == 'concrete-claim':
        data['repositories'].append({'name': 'DEMO.git', 'featureBranch': 'T0001-FEATURE',
                                     'baseBranch': None, 'deployTarget': None, 'pullRequests': []})
    elif condition in ('relative-alias', 'exact-alias'):
        other_scratch = root / 'tmp/E0001/T0108'
        other_scratch.mkdir(parents=True)
        target = path
        if condition == 'relative-alias':
            import os
            target = Path(os.path.relpath(path, other_scratch))
        (other_scratch / 'source-worktree').symlink_to(target)
    elif condition in ('nonexclusive', 'wrong-workspace', 'wrong-task-inode', 'redirected-receipt',
                       'malformed-receipt', 'changed-registration'):
        receipt_path = ownership.registration(path) / ownership.NAME
        if not receipt_path.exists():
            ownership.bind(path, root, task, created=True)
        receipt = json.loads(receipt_path.read_text())
        if condition == 'nonexclusive':
            receipt['exclusive'] = False
        elif condition == 'wrong-workspace':
            receipt['workspace'] = str(root / 'different')
        elif condition == 'wrong-task-inode':
            receipt['taskIdentity'] = [0, 0]
        elif condition == 'changed-registration':
            receipt['registration'] = [0, 0]
        elif condition == 'malformed-receipt':
            receipt_path.write_text('{')
        else:
            redirected = receipt_path.with_name('redirected.json')
            receipt_path.rename(redirected)
            receipt_path.symlink_to(redirected)
        if condition not in ('redirected-receipt', 'malformed-receipt'):
            receipt_path.write_text(json.dumps(receipt))
    document.write_text('{' if condition == 'malformed' else json.dumps(data))
    if condition != 'dirty-state':
        git(root, 'add', '.')
        git(root, 'commit', '--allow-empty', '-m', 'historical contradictory proof')
    else:
        document.write_text(json.dumps({**data, 'handoffEvidence': 'uncommitted historical change'}))
    refs = git(primary, 'show-ref')
    result = inspect(resources)
    assert result['state'] == 'refused', result
    assert not result['token'] and path.exists() and scratch.exists()
    assert git(primary, 'show-ref') == refs
    if condition != 'malformed-receipt':
        assert any(word in result['reason'] for word in ('Recheck', 'ownership', 'receipt', 'owned'))
    else:
        assert 'Expecting property name' in result['reason']


@pytest.mark.qualification
@pytest.mark.parametrize('mutation', ['historical-edit', 'reopen', 'new-historical', 'alias', 'receipt'])
@pytest.mark.parametrize('moment', ['after-inspect', 'final-proof', 'final-live-use'])
def test_historical_supplement_cannot_survive_mutation(resources, monkeypatch, mutation, moment):
    root, task, scratch, primary, path, _ = resources
    if not (ownership.registration(path) / ownership.NAME).exists():
        ownership.bind(path, root, task, created=True)
    other, data = historical_null_task(resources)
    token = inspect(resources)['token']
    assert token
    refs = git(primary, 'show-ref')
    def change():
        if mutation == 'historical-edit':
            data['handoffEvidence'] = 'new committed historical observation'
            (other / 'kanban.json').write_text(json.dumps(data))
            git(root, 'add', '.')
            git(root, 'commit', '-m', 'changed history')
        elif mutation == 'reopen':
            (other / 'checklist.md').write_text('## Status: 🟡 In progress\n')
        elif mutation == 'new-historical':
            historical_null_task(resources, after=True)
        elif mutation == 'alias':
            other_scratch = root / 'tmp/E0001/T0108'
            other_scratch.mkdir(parents=True)
            (other_scratch / 'source-worktree').symlink_to(path)
        else:
            receipt_path = ownership.registration(path) / ownership.NAME
            receipt = json.loads(receipt_path.read_text())
            receipt['exclusive'] = False
            receipt_path.write_text(json.dumps(receipt))
    if moment == 'after-inspect':
        change()
    elif moment == 'final-proof':
        original = lifecycle.worktrees.merged_proof
        calls = 0
        def proof(*args):
            nonlocal calls
            value = original(*args)
            calls += 1
            if calls == 2:
                change()
            return value
        monkeypatch.setattr(lifecycle.worktrees, 'merged_proof', proof)
    else:
        calls = 0
        def use(*args):
            nonlocal calls
            calls += 1
            if calls == 3:
                change()
            return None
        monkeypatch.setattr(lifecycle, 'target_use', use)
    result = remove(resources, token)
    assert result['state'] in ('refused', 'failed'), result
    assert path.exists() and scratch.exists() and git(primary, 'show-ref') == refs


@pytest.mark.qualification
@pytest.mark.parametrize('other_id', ['before', 'after'])
def test_unrelated_incomplete_catalog_does_not_veto_manual_removal(resources, other_id):
    root, task, scratch, primary, path, _ = resources
    parent = root / 'epics/E0004-before' if other_id == 'before' else task.parent
    other = parent / 'T0002-other'
    other.mkdir(parents=True)
    (other / 'checklist.md').write_text('## Status: 🟡 In progress\n')
    (other / 'kanban.json').write_text(json.dumps({
        'repositories': [{'name': 'other-repository', 'featureBranch': None}]
    }))
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'unrelated incomplete association')
    unrelated = path.parent / 'unrelated'
    git(primary, 'worktree', 'add', '-b', 'unrelated', str(unrelated), 'main')
    before = git(primary, 'show-ref')
    remote = git(primary, 'ls-remote', '--refs', 'origin')
    documents = {p: p.read_bytes() for p in root.glob('epics/*/*/*') if p.is_file()}
    evidence = (scratch / 'evidence.log').read_bytes()
    result = inspect(resources)
    assert result['state'] == 'eligible', result
    assert remove(resources, result['token'])['state'] == 'removed'
    assert git(primary, 'show-ref') == before
    assert git(primary, 'ls-remote', '--refs', 'origin') == remote
    assert unrelated.exists() and (unrelated / 'source.txt').is_file()
    assert str(unrelated) in git(primary, 'worktree', 'list', '--porcelain')
    assert all(p.read_bytes() == content for p, content in documents.items())
    assert (scratch / 'evidence.log').read_bytes() == evidence


@pytest.mark.qualification
@pytest.mark.parametrize('owning', [False, True])
@pytest.mark.parametrize('record', [
    {'name': 'other', 'featureBranch': None},
    {'name': 'DEMO', 'featureBranch': 'other-branch'},
    {'name': 'demo.git', 'featureBranch': 'other-branch', 'baseBranch': None},
])
def test_proven_unrelated_records_in_owning_and_other_tasks(resources, owning, record):
    root, task, _, _, _, metadata = resources
    if owning:
        # Canonical owning state still needs schema-valid records; nullable
        # branch/base values are the real incomplete-ownership case.
        metadata['repositories'].append({
            'baseBranch': None, 'featureBranch': None, 'deployTarget': None,
            'pullRequests': [], **record,
        })
        document = task / 'kanban.json'
    else:
        other = task.parent / 'T0002-other'
        other.mkdir()
        (other / 'checklist.md').write_text('## Status: 🟡 In progress\n')
        document = other / 'kanban.json'
        metadata = {'repositories': [record]}
    document.write_text(json.dumps(metadata))
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'mixed repository records')
    result = inspect(resources)
    assert result['state'] == 'eligible', result
    assert remove(resources, result['token'])['state'] == 'removed'


@pytest.mark.qualification
@pytest.mark.parametrize('owning', [False, True])
@pytest.mark.parametrize('record,field', [
    ({'name': 'demo'}, 'featureBranch'),
    ({'featureBranch': 't0001-feature'}, 'name'),
    ({'featureBranch': 'different-branch'}, 'name'),
    ({}, 'name'),
    ({'name': 'DEMO.git', 'featureBranch': None}, 'featureBranch'),
    ({'name': '.', 'featureBranch': 't0001-feature'}, 'name'),
    ({'name': 'demo', 'featureBranch': 42}, 'featureBranch'),
    ('not a repository', 'repositories'),
])
def test_unknown_claims_refuse_with_document_and_field(resources, owning, record, field):
    root, task, scratch, primary, path, metadata = resources
    if owning:
        # Reach the intended invalid identity, not an unrelated missing-key
        # schema error. Malformed non-object records remain malformed.
        canonical_record = ({'name': None, 'baseBranch': None, 'featureBranch': None,
                             'deployTarget': None, 'pullRequests': [], **record}
                            if isinstance(record, dict) else record)
        metadata['repositories'].append(canonical_record)
        document = task / 'kanban.json'
    else:
        other = task.parent / 'T0002-other'
        other.mkdir()
        (other / 'checklist.md').write_text('## Status: 🟡 In progress\n')
        document = other / 'kanban.json'
        metadata = {'repositories': [record]}
    document.write_text(json.dumps(metadata))
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'uncertain claim')
    before = git(primary, 'show-ref')
    result = inspect(resources)
    assert result['state'] == 'refused', result
    assert str(document.relative_to(root)) in result['reason']
    assert all(part in result['reason'] for part in field.split('/'))
    assert 'Recheck' in result['reason']
    assert not result['token'] and path.exists() and scratch.exists()
    assert git(primary, 'show-ref') == before


@pytest.mark.qualification
@pytest.mark.parametrize('contents', ['{', '[]', '{"repositories": {}}'])
def test_unreadable_catalog_is_not_assumed_unrelated(resources, contents):
    root, task, _, _, path, _ = resources
    other = task.parent / 'T0002-other'
    other.mkdir()
    (other / 'checklist.md').write_text('## Status: 🟡 In progress\n')
    document = other / 'kanban.json'
    document.write_text(contents)
    result = inspect(resources)
    assert result['state'] == 'refused', result
    assert str(document.relative_to(root)) in result['reason']
    assert 'repositories' in result['reason'] and path.exists()


@pytest.mark.qualification
@pytest.mark.parametrize('condition', ['claim', 'unknown', 'alias'])
@pytest.mark.parametrize('moment', ['after-inspect', 'final-proof', 'final-live-use'])
def test_new_catalog_claims_and_aliases_cannot_reuse_eligibility(resources, monkeypatch, condition, moment):
    root, task, scratch, primary, path, metadata = resources
    token = inspect(resources)['token']
    assert token
    before = git(primary, 'show-ref')
    def introduce():
        other = task.parent / 'T0002-other'
        other.mkdir()
        (other / 'checklist.md').write_text('## Status: 🟡 In progress\n')
        record = {'name': 'DEMO.git', 'featureBranch': 'T0001-FEATURE'}
        if condition == 'unknown':
            record.pop('featureBranch')
        elif condition == 'alias':
            record = {'name': 'other'}
            other_scratch = scratch.parent / 'T0002'
            other_scratch.mkdir()
            (other_scratch / 'source-worktree').symlink_to(path)
        (other / 'kanban.json').write_text(json.dumps({'repositories': [record]}))
    if moment == 'after-inspect':
        introduce()
    elif moment == 'final-proof':
        real = lifecycle.worktrees.merged_proof
        calls = 0
        def proof(*args):
            nonlocal calls
            result = real(*args)
            calls += 1
            if calls == 2:
                introduce()
            return result
        monkeypatch.setattr(lifecycle.worktrees, 'merged_proof', proof)
    else:
        calls = 0
        def live_use(*args):
            nonlocal calls
            calls += 1
            if calls == 3:
                introduce()
            return None
        monkeypatch.setattr(lifecycle, 'target_use', live_use)
    result = remove(resources, token)
    assert result['state'] in ('refused', 'failed'), result
    assert 'T0002-other/kanban.json' in result['reason'] or 'unique' in result['reason']
    assert path.exists() and scratch.exists() and git(primary, 'show-ref') == before


@pytest.mark.parametrize('alias_kind', ['repository', 'checkout'])
def test_different_normalized_paths_cannot_hide_physical_aliases(resources, alias_kind):
    root, task, _, _, path, _ = resources
    other = task.parent / 'T0002-other'
    other.mkdir()
    (other / 'checklist.md').write_text('## Status: 🟡 In progress\n')
    if alias_kind == 'repository':
        (path.parent.parent / 'other').symlink_to(path.parent)
        record = {'name': 'other', 'featureBranch': path.name}
    else:
        (path.parent / 'other').symlink_to(path)
        record = {'name': 'demo', 'featureBranch': 'other'}
    (other / 'kanban.json').write_text(json.dumps({'repositories': [record]}))
    result = inspect(resources)
    assert result['state'] == 'refused', result
    assert 'physical aliases' in result['reason'] and 'T0002-other/kanban.json' in result['reason']
    assert path.exists()


def test_owning_multirepo_alias_preserved_without_unrelated_delivery_proof(resources):
    root, task, scratch, primary, path, metadata = resources
    other = path.parent / 'other'
    git(primary, 'worktree', 'add', '-b', 'other', str(other), 'main')
    (other / 'source.txt').write_text('unrelated dirty work must remain')
    (scratch / 'source-worktrees/other').symlink_to(other)
    metadata['repositories'].append({'name': 'demo', 'featureBranch': 'other',
                                    'baseBranch': None, 'deployTarget': None, 'pullRequests': []})
    (task / 'kanban.json').write_text(json.dumps(metadata))
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'unrelated owning checkout')
    result = inspect(resources)
    assert result['state'] == 'eligible', result
    assert remove(resources, result['token'])['state'] == 'removed'
    assert (other / 'source.txt').read_text() == 'unrelated dirty work must remain'
    assert (scratch / 'source-worktrees/other').is_symlink()


def test_target_missing_base_has_actionable_diagnostic(resources):
    root, task, _, _, path, metadata = resources
    metadata['repositories'][0]['baseBranch'] = None
    (task / 'kanban.json').write_text(json.dumps(metadata))
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'missing base')
    result = inspect(resources)
    assert result['state'] == 'refused', result
    assert 'repositories[0].baseBranch' in result['reason']
    assert str((task / 'kanban.json').relative_to(root)) in result['reason']
    assert path.exists()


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


def test_receipt_backed_branch_drift_uses_current_verified_branch(resources):
    root, task, scratch, primary, path, metadata = resources
    before = git(primary, "show-ref")
    remote = git(primary, "ls-remote", "--refs", "origin")
    receipt_exists = (ownership.registration(path) / ownership.NAME).exists()
    metadata['repositories'][0]['featureBranch'] = 't0001-stale-recorded-branch'
    (task / 'kanban.json').write_text(json.dumps(metadata))
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'stale recorded branch')
    result = inspect(resources)
    if not receipt_exists:
        assert result['state'] == 'refused', result
        assert path.exists() and scratch.exists()
        return
    assert result['state'] == 'eligible', result
    assert result['branch'] == 't0001-feature'
    assert result['repository'] == 'demo'
    assert result['token']
    removed = remove(resources, result['token'])
    assert removed['state'] == 'removed', removed
    assert git(primary, 'show-ref') == before
    assert git(primary, 'ls-remote', '--refs', 'origin') == remote
    assert (task / 'kanban.json').is_file() and scratch.exists()


def test_receipt_backed_branch_drift_requires_unique_repository_record(resources):
    root, task, scratch, primary, path, metadata = resources
    metadata['repositories'][0]['featureBranch'] = 't0001-stale-recorded-branch'
    metadata['repositories'].append({**metadata['repositories'][0], 'featureBranch': 'another-stale-branch'})
    (task / 'kanban.json').write_text(json.dumps(metadata))
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'ambiguous stale recorded branches')
    result = inspect(resources)
    assert result['state'] == 'refused', result
    assert 'unique canonical task repository association' in result['reason']
    assert path.exists() and scratch.exists()
    assert git(primary, 'branch', '--list', 't0001-feature')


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
        (ownership.registration(path) / ownership.NAME).unlink(missing_ok=True)
        ownership.bind(path, root, task, created=False)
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


@pytest.mark.parametrize('condition', ['malformed', 'redirected', 'identity', 'foreign-owner'])
def test_existing_receipts_never_fall_back(resources, condition):
    root, task, _, _, path, _ = resources
    receipt = ownership.registration(path) / ownership.NAME
    receipt.unlink(missing_ok=True)
    ownership.bind(path, root, task, created=True)
    if condition == 'malformed':
        receipt.write_text('{')
    elif condition == 'redirected':
        receipt.unlink()
        receipt.symlink_to(receipt.with_name('missing-receipt'))
    else:
        data = json.loads(receipt.read_text())
        data['identity' if condition == 'identity' else 'workspace'] = 'conflict'
        receipt.write_text(json.dumps(data))
    result = inspect(resources)
    assert result['state'] == 'refused', result
    assert not result['token'] and path.exists()


@pytest.mark.parametrize('condition', ['missing', 'duplicate', 'branch', 'relative-alias', 'normalized-reference'])
def test_legacy_requires_unique_physical_association(resources, condition):
    root, task, scratch, primary, path, metadata = resources
    (ownership.registration(path) / ownership.NAME).unlink(missing_ok=True)
    if condition == 'missing':
        metadata['repositories'] = []
    elif condition == 'duplicate':
        metadata['repositories'] *= 2
    elif condition == 'branch':
        git(path, 'switch', '-c', 'other-branch')
    else:
        other = task.parent / 'T0002-other'
        other.mkdir()
        (other / 'checklist.md').write_text('## Status: 🟡 In progress\n')
        if condition == 'relative-alias':
            import os
            other_scratch = scratch.parent / 'T0002'
            other_scratch.mkdir()
            (other_scratch / 'source-worktree').symlink_to(os.path.relpath(path, other_scratch))
        else:
            conflicting = json.loads(json.dumps(metadata))
            conflicting['repositories'][0]['name'] = 'DEMO'
            (other / 'kanban.json').write_text(json.dumps(conflicting))
    (task / 'kanban.json').write_text(json.dumps(metadata))
    git(root, 'add', '.')
    git(root, 'commit', '--allow-empty', '-m', 'association condition')
    result = inspect(resources)
    assert result['state'] == 'refused', result
    assert result['reason'] and 'No such file' not in result['reason']
    assert path.exists() and scratch.exists() and not result['token']


@pytest.mark.parametrize('moment', ['after-inspect', 'final-probe'])
def test_receipt_appearance_invalidates_manual_proof(resources, monkeypatch, moment):
    root, task, _, _, path, _ = resources
    receipt = ownership.registration(path) / ownership.NAME
    receipt.unlink(missing_ok=True)
    token = inspect(resources)['token']
    assert token and not receipt.exists()
    if moment == 'after-inspect':
        ownership.bind(path, root, task, created=True)
    else:
        real = lifecycle.worktrees.merged_proof
        calls = 0
        def appear(*args):
            nonlocal calls
            proof = real(*args)
            calls += 1
            if calls == 2:
                ownership.bind(path, root, task, created=True)
            return proof
        monkeypatch.setattr(lifecycle.worktrees, 'merged_proof', appear)
    result = remove(resources, token)
    assert result['state'] != 'removed', result
    assert path.exists() and receipt.exists()
    # A changed proof needs a new explicit inspection/confirmation, not adoption.
    fresh = inspect(resources)
    assert fresh['state'] == 'eligible', fresh
    assert fresh['token'] != token


def test_manual_inspection_does_not_authorize_automatic_retention(resources):
    from datetime import timedelta
    from test_task_retention import NOW
    root, _, scratch, _, path, _ = resources
    receipt = ownership.registration(path) / ownership.NAME
    receipt.unlink(missing_ok=True)
    assert inspect(resources)['state'] == 'eligible'
    assert not receipt.exists()
    retention.sweep(root, apply=True, now=NOW)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert result['counts']['deleted'] == 0, result
    assert path.exists() and scratch.exists() and not receipt.exists()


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


def test_unrelated_shared_lease_allows_inspection_and_real_removal(resources, monkeypatch):
    monkeypatch.setattr(lifecycle, 'target_use', REAL_TARGET_USE)
    root, task, scratch, primary, path, _ = resources
    local_refs = git(primary, 'show-ref')
    remote_refs = git(primary, 'ls-remote', '--refs', 'origin')
    checklist = (task / 'checklist.md').read_bytes()
    metadata = (task / 'kanban.json').read_bytes()
    evidence = (scratch / 'evidence.log').read_bytes()
    holder = subprocess.Popen([sys.executable, '-c', '''
import sys
sys.path.insert(0, sys.argv[1])
from task_resource_fence import admission
with admission(sys.argv[2]):
    print('held', flush=True)
    sys.stdin.read()
''', str(Path(lifecycle.__file__).parent), str(root)],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        import select
        assert select.select([holder.stdout], [], [], 5)[0], 'holder did not acquire admission'
        assert holder.stdout.readline().strip() == 'held'
        fresh = inspect(resources)
        assert fresh['state'] == 'eligible', fresh
        automatic = retention.sweep(root, apply=True)
        assert automatic['counts']['skipped'] == 1, automatic
        assert 'admission busy' in automatic['items'][0]['reason']
        assert path.exists() and scratch.exists()
        assert remove(resources, 'a' * 64)['state'] == 'refused'
        assert remove(resources, fresh['token'])['state'] == 'removed'
        assert holder.poll() is None, 'manual removal must not stop unrelated lease holders'
        from task_resource_fence import AdmissionBusy
        with pytest.raises(AdmissionBusy):
            with admission(root, exclusive=True):
                pytest.fail('automatic destructive admission must remain exclusive')
    finally:
        try:
            holder.communicate('', timeout=5)
        except subprocess.TimeoutExpired:
            holder.kill()
            holder.communicate(timeout=5)
            raise
    assert holder.returncode == 0
    assert not path.exists()
    assert git(primary, 'show-ref') == local_refs
    assert git(primary, 'ls-remote', '--refs', 'origin') == remote_refs
    assert (task / 'checklist.md').read_bytes() == checklist
    assert (task / 'kanban.json').read_bytes() == metadata
    assert (scratch / 'evidence.log').read_bytes() == evidence
    assert (scratch / 'source-worktree').is_symlink()


def test_unrelated_participant_does_not_veto_manual_removal(resources, monkeypatch):
    monkeypatch.setattr(retention, 'participant_conflict', lambda *_: 'unknown unrelated participant')
    result = inspect(resources)
    assert result['state'] == 'eligible', result
    assert remove(resources, result['token'])['state'] == 'removed'


def test_target_task_writer_serializes_confirmed_removal(resources):
    task = resources[1]
    token = inspect(resources)['token']
    with task_writer(task):
        result = remove(resources, token)
        assert result['state'] == 'refused', result
        assert 'Task state writer busy' in result['reason']
        assert resources[4].exists()
    assert remove(resources, inspect(resources)['token'])['state'] == 'removed'


@pytest.mark.qualification
@pytest.mark.parametrize('use', ['file', 'cwd'])
def test_real_target_use_refuses_until_normal_release(resources, monkeypatch, use):
    import select
    monkeypatch.setattr(lifecycle, 'target_use', REAL_TARGET_USE)
    path = resources[4]
    token = inspect(resources)['token']
    holder = subprocess.Popen([sys.executable, '-c', '''
import os, sys
if sys.argv[2] == 'cwd':
    os.chdir(sys.argv[1])
else:
    resource = open(os.path.join(sys.argv[1], 'source.txt'))
print('held', flush=True)
sys.stdin.read()
''', str(path), use], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, text=True)
    try:
        assert select.select([holder.stdout], [], [], 5)[0]
        assert holder.stdout.readline().strip() == 'held'
        for result in (inspect(resources), remove(resources, token)):
            assert result['state'] == 'refused', result
            assert 'file/cwd use' in result['reason']
        assert path.exists()
    finally:
        try:
            holder.communicate('', timeout=5)
        except subprocess.TimeoutExpired:
            holder.kill()
            holder.communicate(timeout=5)
            raise
    assert holder.returncode == 0
    fresh = inspect(resources)
    assert fresh['state'] == 'eligible', fresh
    assert remove(resources, fresh['token'])['state'] == 'removed'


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


def test_clean_new_head_during_final_admission_is_preserved(resources, monkeypatch):
    path = resources[4]
    token = inspect(resources)['token']
    calls = 0
    def commit_during_admission(*_):
        nonlocal calls
        calls += 1
        if calls == 3:
            (path / 'source.txt').write_text('new undelivered committed content')
            git(path, 'commit', '-am', 'concurrent clean head')
        return None
    monkeypatch.setattr(lifecycle, 'target_use', commit_during_admission)
    result = remove(resources, token)
    assert result['state'] == 'failed', result
    assert 'HEAD changed' in result['reason']
    assert (path / 'source.txt').read_text() == 'new undelivered committed content'


def test_foreign_primary_is_not_legacy_ownership(resources, monkeypatch):
    _, _, _, primary, path, _ = resources
    (ownership.registration(path) / ownership.NAME).unlink(missing_ok=True)
    # The registered linked worktree is real, but its catalog primary is not.
    monkeypatch.setattr(lifecycle.worktrees, 'repository_path', lambda _: path)
    # A linked checkout is not a primary even when it shares the Git common dir.
    result = inspect(resources)
    assert result['state'] == 'refused', result
    assert path.exists() and primary.exists()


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
