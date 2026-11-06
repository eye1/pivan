"""Legacy empty-adverse binding and independent per-job coverage boundaries."""
import json
from unittest.mock import patch

import pytest
import test_rh_kanban_remote_ci as remote
from fixtures import real_ci_incidents, superseded_main_ci as fixture
import incremental_ci_coverage

mod = remote.mod


def query_for(data):
    return lambda args: real_ci_incidents.query(args, data['responses'])


@pytest.mark.parametrize('stage', ['recovered', 'cancelled-pending', 'failure-pending', 'later-regression'])
def test_legacy_incident_proof_preserves_history_without_task_alarm_writes(tmp_path, stage):
    data = fixture.dataset(stage)
    task = fixture.setup(tmp_path, data=data)['T1608']
    path = task / 'kanban.json'
    original = path.read_bytes()
    before = json.loads(original)
    request = before['remoteCi']['activeRequests'][0]
    with patch.object(mod, '_gh_json', side_effect=query_for(data)) as query:
        action, updated, proof = mod.observe_request(request, history=before['remoteCi']['runHistory'])
    if stage in {'recovered', 'later-regression'}:
        assert action == 'success-cleared'
        receipts = proof if isinstance(proof, list) else [proof]
        assert any(item['runId'] == fixture.SUCCESS for item in receipts)
    else:
        assert action != 'success-cleared'
        assert updated['state'] == ('failed' if stage == 'failure-pending' else 'pending')
    assert query.call_count < 35
    assert not any('/git/trees/' in ' '.join(call.args[0]) for call in query.call_args_list)
    assert path.read_bytes() == original


def test_alarm_zero_jobs_is_independent_of_coverage_fingerprints(tmp_path):
    data = fixture.dataset()
    request = data['contracts']['T1608']['remoteCi']['activeRequests'][0]
    runs = next(response['data'] for key, response in data['responses'].items()
                if json.loads(key)[:2] == ['run', 'list'] and len(response['data']) == 3)
    cancelled = runs[-1]
    with patch.object(mod, '_gh_json', side_effect=query_for(data)):
        assert mod.proven_empty_cancellation(request, cancelled, [])
    with pytest.raises(RuntimeError, match='unsupported workflow/classifier inputs'):
        incremental_ci_coverage.cancelled_before_jobs(query_for(data), request['repository'], cancelled)


@pytest.mark.parametrize('fault', ['repository', 'path', 'workflow-id', 'branch', 'head', 'attempt', 'bool-attempt',
    'unknown-attempt', 'binding-missing', 'binding-path', 'binding-name', 'count-missing', 'truncated',
    'jobs-error', 'nonempty', 'old-order', 'equal-order', 'missing-order', 'inclusion', 'unbound-path'])
def test_unproven_empty_cancellation_never_satisfies_legacy_proof(tmp_path, fault):
    data = fixture.dataset()
    request = data['contracts']['T1608']['remoteCi']['activeRequests'][0]
    if fault == 'unbound-path': request['workflow']['path'] = None
    for key, response in data['responses'].items():
        args, raw = json.loads(key), response['data']
        if args[:1] == ['api'] and f'/actions/runs/{fixture.CANCELLED}' in args[-1] and 'jobs?' not in args[-1]:
            fields = {'repository': ('repository', {'full_name': 'other/repo'}), 'path': ('path', 'other.yml'),
                      'workflow-id': ('workflow_id', 1), 'branch': ('head_branch', 'other'),
                      'head': ('head_sha', 'other'), 'attempt': ('run_attempt', 2),
                      'bool-attempt': ('run_attempt', True), 'unknown-attempt': ('run_attempt', None)}
            if fault in fields:
                field, value = fields[fault]; raw[field] = value
        if '/actions/workflows/' in args[-1]:
            if fault == 'binding-missing': response.clear(); response['error'] = 'binding unavailable'
            elif fault == 'binding-path': raw['path'] = 'other.yml'
            elif fault == 'binding-name': raw['name'] = 'Other'
        if f'/actions/runs/{fixture.CANCELLED}/attempts/1/jobs?' in args[-1]:
            if fault == 'count-missing': raw.pop('total_count')
            elif fault == 'truncated': raw['total_count'] = 1
            elif fault == 'jobs-error': response.clear(); response['error'] = 'jobs unavailable'
            elif fault == 'nonempty': raw['total_count'] = 1; raw['jobs'] = [{}]
        if args[:2] == ['run', 'list'] and isinstance(raw, list) and len(raw) == 3:
            if fault in ('old-order', 'equal-order', 'missing-order'):
                raw[0]['createdAt'] = {'old-order': '2026-10-19T00:00:00Z',
                    'equal-order': raw[-1]['createdAt'], 'missing-order': None}[fault]
        if '/compare/' in args[-1] and fault == 'inclusion': raw['status'] = 'diverged'
    task = fixture.setup(tmp_path, data=data)['T1608']
    path = task / 'kanban.json'
    original = path.read_bytes()
    metadata = json.loads(original)
    with patch.object(mod, '_gh_json', side_effect=query_for(data)):
        if fault == 'unbound-path':
            runs = next(response['data'] for key, response in data['responses'].items()
                        if json.loads(key)[:2] == ['run', 'list'] and len(response['data']) == 3)
            assert not mod.proven_empty_cancellation(metadata['remoteCi']['activeRequests'][0], runs[-1], [])
        else:
            action, _, _ = mod.observe_request(metadata['remoteCi']['activeRequests'][0], history=metadata['remoteCi']['runHistory'])
            assert action != 'success-cleared'
    assert path.read_bytes() == original
