import json

import pytest

from task_delivery import assess, record_facts
from test_rh_task_finalize import make_delivery_workspace
from test_task_evidence import fixture as source_fixture, run, task  # prerequisite fixture, not a live task


def prepare(tmp_path, monkeypatch):
    monkeypatch.delenv('PI_SESSION_FILE', raising=False)
    monkeypatch.delenv('PIVAN_TASK_PATH', raising=False)
    task = make_delivery_workspace(tmp_path)
    return task, json.loads((task / 'kanban.json').read_text())


@pytest.mark.parametrize('action', ['publication', 'merge', 'close'])
def test_v3_transport_with_historical_journal_cannot_create_delivery_authority(tmp_path, monkeypatch, action):
    task, value = prepare(tmp_path, monkeypatch)
    value['localValidation']['version'] = 1
    (task / 'kanban.json').write_text(json.dumps(value))
    answer = assess(value, task, action)
    assert answer['state'] != 'eligible'
    assert 'historical-journal' in [r['code'] for r in answer['reasons']]
    before = (task / 'delivery-facts.json').read_bytes()
    with pytest.raises(ValueError, match='historical journals'):
        record_facts(task, {'repositories': {}, 'noSource': 'Text-only checklist/helper scope; no repository or release surface.'})
    assert (task / 'delivery-facts.json').read_bytes() == before


@pytest.mark.parametrize('status,action', [('❌ Cancelled', 'publication'), ('❌ Cancelled', 'merge'), ('❌ Cancelled', 'close'), ('✅ Done', 'publication'), ('✅ Done', 'merge')])
def test_terminal_task_never_grants_a_new_delivery_action(tmp_path, monkeypatch, status, action):
    task, value = prepare(tmp_path, monkeypatch)
    path = task / 'checklist.md'
    path.write_text(path.read_text().replace('## Status: 🟡 In progress', '## Status: ' + status))
    if status == '❌ Cancelled':
        value['scheduler']['runState'] = 'cancelled'
        (task / 'kanban.json').write_text(json.dumps(value))
    assert assess(value, task, action)['state'] != 'eligible'
    assert not (task / 'closure.json').exists()


def test_no_source_scope_cannot_authorize_a_pr_source_target(tmp_path, monkeypatch):
    task, value = prepare(tmp_path, monkeypatch)
    assert assess(value, task, 'publication')['state'] == 'eligible'
    answer = assess(value, task, 'publication', publication_target=(tmp_path, 'main', 'feature'))
    assert answer['state'] == 'blocked'
    assert 'publication-target-mismatch' in [r['code'] for r in answer['reasons']]


def test_no_source_declaration_cannot_erase_actual_local_failure_or_registration(source_fixture):
    task, _, _ = source_fixture
    assert run(source_fixture, 'smoke', 'raise SystemExit(7)').returncode == 1
    path = task / 'kanban.json'
    value = json.loads(path.read_text())
    history = value['localValidation']['observations'][:]
    value['repositories'] = []
    path.write_text(json.dumps(value))
    facts = task / 'delivery-facts.json'
    before = path.read_bytes()
    with pytest.raises(ValueError):
        record_facts(task, {'repositories': {}, 'noSource': 'A declaration cannot unregister failed source checks.'})
    assert path.read_bytes() == before and not facts.exists()
    from task_delivery import identity
    facts.write_text(json.dumps({'version': 1, 'taskIdentity': identity(task), 'repositories': {},
                                'noSource': 'Untrusted declaration while source history remains.'}))
    answer = assess(value, task, 'close')
    assert answer['state'] != 'eligible'
    assert any(r['code'] in ('missing-source-registration', 'metadata-invalid') for r in answer['reasons'])
    assert json.loads(path.read_text())['localValidation']['observations'] == history
    assert history[-1]['outcome'] == 'failed'
