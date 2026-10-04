"""All cheap association decisions; real removal remains in lifecycle tests."""
import json

import pytest
import task_retention_worktrees as worktrees


@pytest.fixture
def paths(tmp_path, monkeypatch):
    root = tmp_path / 'workspace'
    task = root / 'epics/E0005-demo/T0001-owner'
    task.mkdir(parents=True)
    trees = tmp_path / 'worktrees'
    target = trees / 'demo/t0001-feature'
    target.mkdir(parents=True)
    monkeypatch.setenv('PIVAN_WORKTREE_ROOT', str(trees))
    return root, task, target


@pytest.mark.parametrize('record', [
    {'name': 'other', 'featureBranch': None},
    {'name': 'DEMO', 'featureBranch': 'other-branch'},
    {'name': 'demo.git', 'featureBranch': 'other-branch', 'baseBranch': None},
])
def test_proven_unrelated_metadata_needs_no_git(paths, record):
    root, task, target = paths
    assert worktrees.manual_reference(root, task, record, 1, target) is False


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
def test_uncertain_metadata_refuses_at_decision_owner(paths, record, field):
    root, task, target = paths
    with pytest.raises(ValueError, match=field) as error:
        worktrees.manual_reference(root, task, record, 1, target)
    assert 'T0001-owner/kanban.json' in str(error.value) and 'Recheck' in str(error.value)


@pytest.mark.parametrize('name,branch', [('demo', 't0001-feature'), ('DEMO.git', 'T0001-FEATURE')])
def test_normalized_positive_claim_is_not_excluded(paths, name, branch):
    root, task, target = paths
    assert worktrees.manual_reference(root, task, {'name': name, 'featureBranch': branch}, 0, target) is True


@pytest.mark.parametrize('kind', ['repository', 'checkout'])
def test_physical_alias_never_becomes_negative_metadata(paths, kind):
    root, task, target = paths
    if kind == 'repository':
        (target.parent.parent / 'other').symlink_to(target.parent)
        record = {'name': 'other', 'featureBranch': target.name}
    else:
        (target.parent / 'other').symlink_to(target)
        record = {'name': 'demo', 'featureBranch': 'other'}
    with pytest.raises(ValueError, match='physical aliases'):
        worktrees.manual_reference(root, task, record, 0, target)
    assert target.is_dir()


@pytest.mark.parametrize('contents', ['{', '[]', '{"repositories": {}}'])
def test_malformed_catalog_is_not_empty_or_unrelated(paths, contents):
    root, task, _ = paths
    document = task / 'kanban.json'
    document.write_text(contents)
    with pytest.raises(ValueError, match='repositories'):
        worktrees.read_references(root, task)
    assert document.read_text() == contents


def test_decision_counterexamples_retain_distinctions(paths):
    root, task, target = paths
    record = {'name': 'demo', 'featureBranch': 'other'}
    assert worktrees.manual_reference(root, task, record, 0, target) is False
    record['featureBranch'] = target.name
    assert worktrees.manual_reference(root, task, record, 0, target) is True
    del record['featureBranch']
    with pytest.raises(ValueError, match='featureBranch'):
        worktrees.manual_reference(root, task, record, 0, target)
