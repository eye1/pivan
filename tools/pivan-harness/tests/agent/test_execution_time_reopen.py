"""Retained lifecycle history is data, not a command to repeat close effects."""
import json
from test_rh_task_finalize import mod as finalizer, make_delivery_workspace


def test_retained_reopen_history_preserved_by_durable_close_without_replay(tmp_path, monkeypatch):
    monkeypatch.delenv('PI_SESSION_FILE', raising=False)
    monkeypatch.delenv('PIVAN_TASK_PATH', raising=False)
    task = make_delivery_workspace(tmp_path)
    path = task / 'kanban.json'
    ctx = finalizer.resolve_context(task)
    first = {'at': '2026-07-10T08:00:00Z', 'fromLane': 'Review/PR', 'toLane': 'Done', 'reason': 'finalize helper — task closed'}
    reopen = {'at': '2026-07-10T09:00:00Z', 'fromLane': 'Done', 'toLane': 'Coding', 'reason': 'Operator reopened'}
    metadata = json.loads(path.read_text())
    metadata.update(transitions=[first, reopen], implementationStartedAt='2026-07-10T07:00:00Z')
    path.write_text(json.dumps(metadata))
    assert finalizer.finalize(ctx, close_authorized=True, current_owner='tester').closure == 'closed'
    result = json.loads(path.read_text())
    assert result['transitions'][:2] == [first, reopen]
    assert len(result['transitions']) == 3
    assert result['transitions'][-1]['toLane'] == 'Done'
    assert result['transitions'][-1]['at'] > reopen['at']
    assert result['implementationStartedAt'] == metadata['implementationStartedAt']
    assert result['scheduler']['runState'] == 'running'
    before = path.read_bytes()
    assert finalizer.finalize(ctx, close_authorized=True, current_owner='tester').closure == 'closed'
    assert path.read_bytes() == before
    # Late historical events do not form a new lifecycle or launch grant.
    result['transitions'].append({'at': '2026-07-10T07:00:00Z', 'fromLane': None, 'toLane': 'Coding', 'reason': 'reviewed historical start recovery'})
    result['transitions'].insert(0, {'at': None, 'toLane': 'Coding', 'reason': 'legacy undated activity'})
    path.write_text(json.dumps(result, indent=2, ensure_ascii=False) + '\n')
    before = path.read_bytes()
    assert finalizer.finalize(ctx, close_authorized=True, current_owner='tester').closure == 'closed'
    assert path.read_bytes() == before
