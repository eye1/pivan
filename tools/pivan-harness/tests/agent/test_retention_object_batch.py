"""Immutable-read amplification and fail-closed framing on disposable real Git."""
import json
import subprocess
from datetime import timedelta

import pytest

from test_task_retention import workspace, retention, git, NOW, proven_close  # noqa: F401
import task_retention_provenance as provenance


def test_noisy_candidate_uses_one_object_child_not_one_per_revision(workspace, monkeypatch):
    root, task, _ = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    for index in range(12):
        path = task / 'checklist.md'
        path.write_text(path.read_text().split('\nNotes:')[0] + f'\nNotes: {index}\n')
        board = json.loads((task / 'kanban.json').read_text())
        board['handoffEvidence'] = f'noise {index}'
        (task / 'kanban.json').write_text(json.dumps(board))
        git(root, 'add', '.')
        git(root, 'commit', '-m', f'noise {index}')
    calls = []
    original = subprocess.Popen
    def launch(args, *a, **kw):
        calls.append(args)
        return original(args, *a, **kw)
    provenance.committed_file.cache_clear()
    with monkeypatch.context() as m:
        m.setattr(subprocess, 'Popen', launch)
        first = retention.read_task(root, task, NOW, scratch=True)
        second = retention.read_task(root, task, NOW, scratch=True)
    assert first == second
    objects = [args for args in calls if 'show' in args or 'cat-file' in args]
    assert len(objects) <= 2, objects  # One cold candidate batch; exact immutable warm reuse.
    assert git(root, 'status', '--porcelain') == ''


@pytest.mark.parametrize('warm', [False, True])
def test_head_change_during_batch_or_cached_snapshot_refuses(workspace, monkeypatch, warm):
    root, task, _ = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    provenance.committed_file.cache_clear()
    if warm:
        retention.read_task(root, task, NOW, scratch=True)
    original = provenance.prefetch
    def changed(root, requests):
        original(root, requests)
        # A same-bytes reopen/reclose can hide behind task-writer equality;
        # exact HEAD binding must catch commits during the immutable read too.
        git(root, 'commit', '--allow-empty', '-m', 'concurrent history change')
    monkeypatch.setattr(provenance, 'prefetch', changed)
    with pytest.raises(ValueError, match='history changed during snapshot'):
        retention.read_task(root, task, NOW, scratch=True)


def test_missing_optional_board_is_not_missing_history(workspace):
    root, task, _ = workspace
    from task_closure import record
    (task / 'checklist.md').write_text('## Status: 🟡 In progress\n')
    (task / 'kanban.json').unlink(missing_ok=True)
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'nonkanban open')
    (task / 'checklist.md').write_text(record('## Status: ✅ Done\n',
        ((NOW - timedelta(days=8)).isoformat(), '1' * 32)))
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'nonkanban close')
    result = retention.sweep(root, apply=True, now=NOW)
    assert result['counts']['deleted'] == 1, result


def test_stage_totals_survive_sample_eviction(workspace):
    from task_retention_progress import Progress
    from task_resource_fence import maintenance
    root, _, _ = workspace
    with maintenance(root) as fd:
        with Progress(root, fd, retention.read_ledger(root), retention) as observer:
            for _ in range(40):
                observer.stage('scratch-planning')
                observer.stage('scratch-effect')
        totals = observer.data['stageTotals']
    assert totals['scratch-planning']['count'] == 40
    assert totals['scratch-effect']['count'] == 40
    assert len(observer.data['stages']) == 32
    assert observer.data['omittedStages'] > 0
    assert all(value['seconds'] >= 0 for value in totals.values())


@pytest.mark.parametrize('damage', ['header', 'type', 'size', 'body', 'tail', 'stderr', 'missing'])
def test_batch_errors_never_become_absence(workspace, monkeypatch, damage):
    import task_retention_objects as objects
    root, _, _ = workspace
    oid = 'a' * 40
    calls = []
    def run(args, **kwargs):
        calls.append(args)
        if damage == 'stderr':
            return subprocess.CompletedProcess(args, 0, b'', b'object unavailable')
        if '--batch-check' in args:
            header = (b'broken\n' if damage == 'header' else
                      f'{oid} tree 3\n'.encode() if damage == 'type' else
                      f'{oid} blob 90000000\n'.encode() if damage == 'size' else
                      f'{oid} missing\n'.encode() if damage == 'missing' else
                      f'{oid} blob 3\n'.encode())
            return subprocess.CompletedProcess(args, 0, header, b'')
        raw = f'{oid} blob 3\n'.encode() + (b'ab' if damage == 'body' else b'abc\nextra')
        return subprocess.CompletedProcess(args, 0, raw, b'')
    monkeypatch.setattr(subprocess, 'run', run)
    with pytest.raises(ValueError):
        objects.read(root, [oid], lambda: 1)
    if damage in ('size', 'missing', 'stderr', 'header', 'type'):
        assert len(calls) == 1  # Oversized bodies are never requested.


def test_batch_missing_path_requires_valid_revision_and_tree(workspace):
    from task_retention_objects import read
    root, _, _ = workspace
    head = git(root, 'rev-parse', 'HEAD')
    assert read(root, [head + ':absent'], lambda: 2) == {head + ':absent': None}
    with pytest.raises(ValueError, match='proof unavailable'):
        read(root, ['a' * 40 + ':absent'], lambda: 2)
    with pytest.raises(ValueError, match='missing immutable'):
        read(root, ['a' * 40], lambda: 2)


def test_batch_request_bound_and_cancellation(workspace, monkeypatch):
    from task_retention_objects import read
    root, _, _ = workspace
    head = git(root, 'rev-parse', 'HEAD')
    with pytest.raises(ValueError, match='safety bound'):
        read(root, [head + ':path' + str(n) for n in range(513)], lambda: 1)
    calls = []
    def cancelled():
        calls.append(1)
        raise ValueError('cancelled at batch boundary')
    with pytest.raises(ValueError, match='cancelled'):
        read(root, [head + ':README.md'], cancelled)
    assert len(calls) == 1


def test_exact_immutable_file_cache_is_bounded_and_head_changes_invalidate(workspace):
    root, task, _ = workspace
    path = str(task.relative_to(root)) + '/checklist.md'
    head = git(root, 'rev-parse', 'HEAD')
    old = provenance.committed_file(root, head, path)
    for n in range(600):
        provenance.remember((str(root), str(n), 'fixture'), 'bounded')
    assert len(provenance._FILES) == 512
    assert provenance.committed_file(root, head, path) == old
    (task / 'checklist.md').write_text('## Status: 🟡 In progress\n')
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'reopen')
    new = git(root, 'rev-parse', 'HEAD')
    provenance.prefetch(root, [(new, path)])
    assert provenance.committed_file(root, new, path) != old
    assert provenance.committed_file(root, head, path) == old
    with pytest.raises(ValueError, match='safety bound'):
        provenance.remember(('fixture', 'large', 'file'), 'x' * (64 * 1024 * 1024 + 1))


def test_pure_ref_grammar_reused_but_deadline_stays_current(workspace, monkeypatch):
    import task_retention_branches as branches
    root, _, _ = workspace
    budget = branches.Budget(retention)
    calls = []
    original = branches.git
    def git_probe(*args, **kwargs):
        calls.append(args[2:])
        return original(*args, **kwargs)
    monkeypatch.setattr(branches, 'git', git_probe)
    for _ in range(10):
        assert branches.valid_ref(budget, root, 't0001-safe') == 'refs/heads/t0001-safe'
    assert len(calls) == 1
    budget.candidate_deadline = 0
    with pytest.raises(ValueError, match='budget exhausted'):
        branches.valid_ref(budget, root, 't0001-safe')


@pytest.mark.parametrize('row', [{'count': -1, 'seconds': 0}, {'count': 1, 'seconds': float('nan')},
                                 {'count': True, 'seconds': 1}, {'count': 1, 'seconds': -1}])
def test_malformed_aggregate_refuses_without_rewriting(workspace, row):
    from task_retention_progress import Progress, validate
    from task_resource_fence import maintenance
    root, _, _ = workspace
    with maintenance(root) as fd:
        with Progress(root, fd, retention.read_ledger(root), retention) as observer:
            pass
    original = json.loads(json.dumps(observer.data))
    legacy = {key: value for key, value in original.items() if key != 'stageTotals'}
    validate(legacy)
    original['stageTotals'] = {'scratch-effect': row}
    with pytest.raises(ValueError, match='stage totals'):
        validate(original)
