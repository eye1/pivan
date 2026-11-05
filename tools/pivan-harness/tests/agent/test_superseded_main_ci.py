"""Alarm proof must not depend on recognized applicability bytes."""
import copy
import json
import subprocess
import sys
from unittest.mock import patch

import pytest
import test_rh_kanban_remote_ci as remote
from fixtures import async_ci_native, real_ci_incidents, superseded_main_ci as fixture
import incremental_ci_coverage

mod = remote.mod


def query_for(data):
    return lambda args: real_ci_incidents.query(args, data['responses'])


@pytest.mark.parametrize('stage,expected', [
    ('recovered', (3, 1, 2, 1)), ('cancelled-pending', (4, 1, 2, 0)),
    ('failure-pending', (4, 2, 2, 0)), ('later-regression', (3, 1, 2, 1)),
])
def test_incident_sequence_preserves_history_and_independent_obligations(tmp_path, stage, expected):
    data = fixture.dataset(stage)
    task = fixture.setup(tmp_path, data=data)['T1608']
    path = task / 'kanban.json'
    before = json.loads(path.read_text())
    with patch.object(mod, '_gh_json', side_effect=query_for(data)) as query:
        result = mod.observe_workspace_result(tmp_path)
    assert tuple(result[k] for k in ('active', 'failed', 'unavailable', 'resolved')) == expected, result
    after = json.loads(path.read_text())
    assert {k: v for k, v in before.items() if k != 'remoteCi'} == {k: v for k, v in after.items() if k != 'remoteCi'}
    assert all(receipt in after['remoteCi']['runHistory'] for receipt in before['remoteCi']['runHistory'])
    if stage == 'failure-pending':
        request = after['remoteCi']['activeRequests'][0]
        assert request['state'] == 'failed'
        assert request['lastObservation']['runId'] == fixture.FAILED
        assert request['lastObservation']['checks'][0]['conclusion'] == 'failure'
    elif stage == 'cancelled-pending':
        assert after['remoteCi']['activeRequests'][0]['state'] == 'pending'
    else:
        assert not after['remoteCi']['activeRequests']
        failed = next(h for h in after['remoteCi']['runHistory'] if h['runId'] == fixture.FAILED)
        assert failed['checks'][0]['conclusion'] == 'failure'
        success = next(h for h in after['remoteCi']['runHistory'] if h['conclusion'] == 'success')
        assert success['runId'] == fixture.SUCCESS
        assert [j['conclusion'] for j in success['checks']] == ['success', 'skipped']
    assert query.call_count < 35
    assert not any('/git/trees/' in ' '.join(call.args[0]) for call in query.call_args_list)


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
def test_unproven_empty_cancellation_never_retires(tmp_path, fault):
    data = fixture.dataset()
    request = data['contracts']['T1608']['remoteCi']['activeRequests'][0]
    if fault == 'unbound-path':
        request['workflow']['path'] = None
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
    with patch.object(mod, '_gh_json', side_effect=query_for(data)):
        result = mod.observe_kanban(task / 'kanban.json')
    assert result['resolved'] == 0 and result['active'] == 1, result
    assert (result['failed'], result['unavailable']) == ((0, 1) if fault == 'unbound-path' else (1, 0)), result
    after = json.loads((task / 'kanban.json').read_text())
    assert all(h in after['remoteCi']['runHistory'] for h in data['contracts']['T1608']['remoteCi']['runHistory'])


def test_actual_process_restart_equivalent_registration_and_noop(tmp_path):
    data = fixture.dataset()
    task = fixture.setup(tmp_path, data=data)['T1608']
    path = task / 'kanban.json'
    before = json.loads(path.read_text())
    target = copy.deepcopy(before['remoteCi']['activeRequests'][0])
    command = [sys.executable, '-S', str(async_ci_native.__file__), '--provider-cli']
    def invoke(args):
        result = subprocess.run(command + args, cwd=tmp_path, env=async_ci_native.environment(tmp_path),
                                capture_output=True, text=True, timeout=60)
        assert result.returncode == 0, result.stdout + result.stderr
        return json.loads(result.stdout)
    first = invoke(['kanban-remote-ci', 'observe', '--workspace', str(tmp_path)])
    assert (first['active'], first['failed'], first['unavailable'], first['resolved']) == (3, 1, 2, 1), first
    settled = path.read_bytes()
    second = invoke(['kanban-remote-ci', 'observe', '--workspace', str(tmp_path)])
    assert second['changed'] == second['resolved'] == 0
    args = ['kanban-remote-ci', 'register', '--task', str(task), '--kind', 'base',
            '--repository', 'example-org/startup-fixture', '--repo-label', 'startup-fixture', '--workflow-name', 'CI',
            '--workflow-path', '.github/workflows/ci.yaml', '--target-ref', target['targetRef'], '--target-branch', 'main',
            '--required-sha', target['requiredSha'], '--registered-at', target['registeredAt'],
            '--pr-number', '1', '--pr-url', target['pullRequest']['url']]
    assert not invoke(args)['changed']
    after = json.loads(path.read_text())
    with patch.object(mod, '_gh_json', side_effect=query_for(data)):
        assert mod.retained_contract_passed(after, target)
        assert not mod.retained_contract_passed(after, target, require_job_coverage=True)
    assert path.read_bytes() == settled
    calls = [json.loads(line) for line in (tmp_path / 'queries.jsonl').read_text().splitlines()]
    assert len(calls) < 80
    assert not any('/git/trees/' in ' '.join(call) for call in calls)
    assert all(call[:2] not in (['run', 'rerun'], ['pr', 'merge']) for call in calls)


def test_staged_public_recovery_keeps_each_adverse_receipt_across_processes(tmp_path):
    import hashlib
    task = fixture.setup(tmp_path, data=fixture.dataset('cancelled-pending'))['T1608']
    path = task / 'kanban.json'
    original = json.loads(path.read_text())['remoteCi']['runHistory']
    command = [sys.executable, '-S', str(async_ci_native.__file__), '--provider-cli',
               'kanban-remote-ci', 'observe', '--workspace', str(tmp_path)]
    previous_history = original
    for stage, counts in [('cancelled-pending', (4, 1, 0)), ('failure-pending', (4, 2, 0)),
                          ('recovered', (3, 1, 1))]:
        # Change only disposable provider responses, never reset the enrolled task.
        for key, receipt in fixture.dataset(stage)['responses'].items():
            digest = hashlib.sha256(key.encode()).hexdigest()
            (tmp_path / 'responses' / (digest + '.json')).write_text(json.dumps({'key': key, 'receipt': receipt}))
            # The established cheap shell provider serves the exact .stdout file.
            if 'data' in receipt:
                (tmp_path / 'responses' / (digest + '.stdout')).write_text(json.dumps(receipt['data']) + '\n')
        process = subprocess.run(command, cwd=tmp_path, env=async_ci_native.environment(tmp_path),
                                 capture_output=True, text=True, timeout=60)
        assert process.returncode == 0, process.stderr
        result = json.loads(process.stdout)
        assert tuple(result[k] for k in ('active', 'failed', 'resolved')) == counts, result
        history = json.loads(path.read_text())['remoteCi']['runHistory']
        assert all(receipt in history for receipt in previous_history)
        previous_history = history
    assert any(h['runId'] == fixture.FAILED and h['checks'][0]['conclusion'] == 'failure' for h in history)
    assert any(h['runId'] == fixture.CANCELLED and h['conclusion'] == 'cancelled' for h in history)


def test_cancellation_proof_refuses_concurrent_control_change(tmp_path):
    data = fixture.dataset()
    task = fixture.setup(tmp_path, data=data)['T1608']
    path = task / 'kanban.json'
    changed = False
    def query(args):
        nonlocal changed
        if not changed and '/actions/workflows/' in args[-1]:
            current = json.loads(path.read_text()); current['handoffEvidence'] = 'concurrent control'
            path.write_text(json.dumps(current)); changed = True
        return query_for(data)(args)
    with patch.object(mod, 'gh_json', side_effect=query):
        with pytest.raises(SystemExit, match='refusing to overwrite concurrently changed'):
            mod.observe_kanban(path)
    assert json.loads(path.read_text())['handoffEvidence'] == 'concurrent control'
