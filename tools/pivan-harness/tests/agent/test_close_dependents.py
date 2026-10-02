"""Real deterministic dependency/index tails, crash points and replay."""
import json

import pytest

from test_rh_task_finalize import mod, make_delivery_workspace, add_dependent_task
import task_close


def fixture(tmp_path, monkeypatch):
    monkeypatch.delenv('PI_SESSION_FILE', raising=False)
    monkeypatch.delenv('PIVAN_TASK_PATH', raising=False)
    for channel in ('PIVAN_TASK_START_CHANNEL', 'PIVAN_TASK_SUCCESSOR_CHANNEL'):
        monkeypatch.delenv(channel, raising=False)
    return make_delivery_workspace(tmp_path)


def finish(task):
    return mod.finalize(mod.resolve_context(task), close_authorized=True, current_owner='tester')


def test_exact_canonical_dependents_only_and_foreign_lock_preserved(tmp_path, monkeypatch):
    task = fixture(tmp_path, monkeypatch)
    dependent = add_dependent_task(tmp_path, blockers=['E9999/T0999 — actual prerequisite', 'E9997/T0001 — independent prerequisite'],
        notes='Blocked by: E9999/T0999 — retained Notes example\n\n```md\n## Status: 🔴 Blocked\nBlocked by: E9999/T0999 — fenced example\n```')
    lock = dependent / '.lock'
    lock.write_text(json.dumps({'owner': 'another-worker', 'started': '2026-10-01T12:00:00Z'}))
    before_lock = lock.read_bytes()
    history = add_dependent_task(tmp_path, epic_slug='E9996-history', notes='Blocked by: E9999/T0999 — history, not a dependency')
    before_history = (history / 'checklist.md').read_bytes()
    assert finish(task).closure == 'closed'
    body = (dependent / 'checklist.md').read_text()
    assert 'actual prerequisite' not in body and 'independent prerequisite' in body
    assert '## Status: 🔴 Blocked' in body and 'retained Notes example' in body and 'fenced example' in body
    assert lock.read_bytes() == before_lock
    assert (history / 'checklist.md').read_bytes() == before_history
    snapshot = {p: p.read_bytes() for p in tmp_path.rglob('*') if p.is_file()}
    assert finish(task).closure == 'closed'
    assert {p: p.read_bytes() for p in snapshot} == snapshot


@pytest.mark.parametrize('stage', ['prepared', 'checklist', 'metadata', 'verify', 'dependents', 'index', 'receipt-incomplete', 'lock-release', 'operation-completed', 'receipt-closed'])
def test_crash_after_each_effect_retries_without_repeat_transition_or_launch(tmp_path, monkeypatch, stage):
    task = fixture(tmp_path, monkeypatch)
    dependent = add_dependent_task(tmp_path, blockers=['E9999/T0999 — actual prerequisite'])
    original_atomic = task_close.atomic_text
    original_remove = mod.remove_lock
    original_tail = {name: getattr(mod, name) for name in ('verify_checklist', 'sync_task_progress', 'run_index_row_sync')}
    tripped = False

    def crash():
        nonlocal tripped
        if not tripped:
            tripped = True
            raise OSError('injected process-loss boundary')

    def atomic(path, text):
        original_atomic(path, text)
        target = path.name
        record = json.loads(text) if target in (task_close.OPERATION, task_close.RECEIPT) else None
        match = ((stage == 'prepared' and target == task_close.OPERATION and record['effects'] == []) or
            (stage == 'checklist' and path == task / 'checklist.md') or
            (stage == 'metadata' and path == task / 'kanban.json') or
            (stage == 'receipt-incomplete' and target == task_close.RECEIPT and record['closure'] == 'incomplete') or
            (stage == 'operation-completed' and target == task_close.OPERATION and record['state'] == 'completed') or
            (stage == 'receipt-closed' and target == task_close.RECEIPT and record['closure'] == 'closed'))
        if match:
            crash()

    def remove(*args):
        original_remove(*args)
        if stage == 'lock-release':
            crash()

    monkeypatch.setattr(task_close, 'atomic_text', atomic)
    monkeypatch.setattr(mod, 'remove_lock', remove)
    name = {'verify': 'verify_checklist', 'dependents': 'sync_task_progress', 'index': 'run_index_row_sync'}.get(stage)
    if name:
        def tail(*args):
            value = original_tail[name](*args)
            assert value is not False
            crash()
            return value
        monkeypatch.setattr(mod, name, tail)
    if stage == 'lock-release':
        result = finish(task)
        assert result.outcome == 'closed-cleanup-pending'
        assert result.closure == 'closed' and result.cleanup == 'pending'
    else:
        with pytest.raises(OSError, match='process-loss boundary'):
            finish(task)
    assert tripped
    assert not (task / 'completion.json').exists() and not (task / 'start-completion.json').exists()
    if stage not in ('lock-release', 'operation-completed', 'receipt-closed'):
        assert (task / '.lock').exists()
    monkeypatch.setattr(task_close, 'atomic_text', original_atomic)
    monkeypatch.setattr(mod, 'remove_lock', original_remove)
    for name, value in original_tail.items():
        monkeypatch.setattr(mod, name, value)
    assert finish(task).closure == 'closed'
    metadata = json.loads((task / 'kanban.json').read_text())
    assert metadata['scheduler']['runState'] == 'running'
    assert len([v for v in metadata['transitions'] if v['toLane'] == 'Done']) == 1
    assert 'Blocked by: E9999/T0999' not in (dependent / 'checklist.md').read_text()
    assert '## Status: 🟡 Not started' in (dependent / 'checklist.md').read_text()
    assert not (task / '.lock').exists()
    before = {p: p.read_bytes() for p in tmp_path.rglob('*') if p.is_file()}
    assert finish(task).closure == 'closed'
    assert {p: p.read_bytes() for p in before} == before
