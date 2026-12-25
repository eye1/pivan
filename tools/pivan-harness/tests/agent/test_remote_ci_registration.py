import json
from pathlib import Path
from types import SimpleNamespace

import pytest

import branch_health
import pr_change_size_record
import remote_ci_observation as observation
import remote_ci_registration as registration
from remote_ci_receipt_compat import build_request
from harness_kit import build_task, build_workspace, write_raw
from remote_ci_fixture import make_task


def packet(tmp_path, *, kind='base', **changes):
    task = build_workspace(tmp_path, 'E0001-demo') / 'T1234-ci'
    path = task / 'kanban.json'
    request = build_request(kanban_path=path, owner='acme', name='demo', repo_label=None, kind=kind,
                            workflow={'name': 'CI', 'path': None, 'id': None}, required_checks=['CI'],
                            target_branch='main', target_ref='refs/heads/main', required_sha='a'*40,
                            pull_request=None, registered_at='2026-07-22T11:00:00Z')
    metadata = {'remoteCi': {'activeRequests': [], 'runHistory': []}} | changes
    build_task(task, status='🟡 In progress', metadata=metadata)
    return path, request


def validator(monkeypatch, calls):
    def validate(metadata, *, profile):
        calls.append(('validate', profile, list(metadata['remoteCi']['activeRequests'])))
    monkeypatch.setattr(registration, 'selected_validator', lambda: validate)


def test_register_validates_then_associates_before_writing_hosted_enrollment(tmp_path, monkeypatch):
    path, request = packet(tmp_path, stopConditions=['hosted-ci'])
    calls = []
    validator(monkeypatch, calls)

    def associate(root, repository, association):
        assert root == tmp_path and repository == 'acme/demo'
        assert association == dict(taskPath=str(path.parent), pr=None, prUrl=None, base='main',
                                   revision=request['requiredSha'], kind='requested-revision')
        calls.append('associate')
        return {'changed': False}

    def replace(target, before, metadata, *, expected_identity):
        assert target == path and before == path.read_text()
        assert expected_identity == (path.parent.stat().st_dev, path.parent.stat().st_ino)
        assert metadata['remoteCi']['activeRequests'] == [request]
        calls.append('write')
        return True

    monkeypatch.setattr(branch_health, 'register', associate)
    monkeypatch.setattr(registration, 'atomic_write_if_changed', replace)
    assert registration.register(task=path, kind='base', repository='acme/demo', repo_label=None, workflow=request['workflow'],
                                 required_checks=['CI'], target_branch='main', target_ref='refs/heads/main', required_sha=request['requiredSha'],
                                 pr_number=None, pr_url=None, registered_at=request['registeredAt'], state='pending') == {
                                     'changed': True, 'requestId': request['requestId'], 'kanban': str(path)}
    assert calls == [('validate', 'active', []), 'associate', ('validate', 'active', []), ('validate', 'active', [request]), 'write']


def test_explicit_hosted_gate_keeps_separate_legacy_coverage_contract(tmp_path):
    task = make_task(tmp_path, hosted_gate=True)
    result = registration.register(
        task=task, repository='example-org/repohub-gui', kind='feature', repo_label='repohub-gui',
        workflow={'name': 'CI', 'path': '.github/workflows/ci.yaml', 'id': None}, required_checks=['Required CI'],
        target_branch='feature', target_ref='refs/heads/feature', required_sha='abc123', pr_number=42,
        pr_url='https://github.com/example-org/repohub-gui/pull/42', registered_at='2026-07-22T11:00:00Z', state='pending',
    )
    metadata = json.loads((task / 'kanban.json').read_text())
    assert metadata['stopConditions'] == ['hosted-ci']
    active = metadata['remoteCi']['activeRequests']
    assert result['changed'] and len(active) == 1 and active[0]['requestId'] == result['requestId']


def test_retirement_observes_before_receipt_and_does_not_write(tmp_path, monkeypatch):
    path, request = packet(tmp_path)
    prior = dict(runId=101, status='completed', conclusion='success', headSha='b'*40, branch='main', requestIds=[request['requestId']],
                 epicId=request['epicId'], taskId=request['taskId'], repository=request['repository'], workflow=request['workflow'])
    write_raw(path, json.dumps({'remoteCi': {'activeRequests': [], 'runHistory': [prior]}}))
    before = path.read_bytes()
    calls = []
    validator(monkeypatch, calls)

    def observe(identity):
        assert identity == request and path.read_bytes() == before
        calls.append('observe')
        return 'success-cleared', None, [prior]

    monkeypatch.setattr(observation, 'observe_request', observe)
    assert registration.upsert_request(path, request) == {
        'changed': False, 'requestId': request['requestId'], 'kanban': str(path), 'resolved': True}
    assert calls == [('validate', 'active', []), 'observe']
    assert path.read_bytes() == before


def test_same_run_proof_is_read_before_rejecting_contract(monkeypatch):
    calls = []
    failed = {'runId': 7}
    success = {'runId': 7, 'status': 'completed', 'conclusion': 'success'}

    def verify_order(original, replacement):
        calls.append((original, replacement))
        return True

    monkeypatch.setattr(registration, 'same_run_history_order', verify_order)
    assert registration.history_success_covers_failure(failed, success, {'contract'}, {'main'}, ['CI']) is False
    assert calls == [(failed, success)]


@pytest.mark.parametrize('elapsed,after_size,size_budget,ci_budget', [(8, 30, 60, 60), (114, 150, 51, 15), (114, 156, 51, None), (156, 156, None, None)])
def test_observe_then_sweep_with_remaining_budget(monkeypatch, elapsed, after_size, size_budget, ci_budget):
    root = Path('/fixture/workspace')
    calls = []
    times = iter((0, elapsed, after_size))
    result = {'schemaVersion': 2}

    def observe(workspace, *, refresh_metadata):
        calls.append(('observe', workspace, refresh_metadata))
        return result

    def sweep(workspace, *, budget_seconds):
        calls.append(('sweep', workspace, budget_seconds))
        return ['receipt']

    monkeypatch.setattr(registration, 'time', SimpleNamespace(monotonic=lambda: next(times)))
    monkeypatch.setattr(branch_health, 'observe', observe)
    monkeypatch.setattr(pr_change_size_record, 'sweep_merged', sweep)
    monkeypatch.setattr(pr_change_size_record, 'warn', lambda outcome: calls.append(('warn', outcome)))
    import pr_ci_time_record
    monkeypatch.setattr(pr_ci_time_record, 'sweep', lambda workspace, *, budget_seconds:
                        calls.append(('ci time', workspace, budget_seconds)) or [])
    assert registration.observe_workspace_result(root, refresh_metadata=True) is result
    assert calls == ([('observe', root, True)]
                     + ([] if size_budget is None else [('sweep', root, size_budget), ('warn', 'receipt')])
                     + ([] if ci_budget is None else [('ci time', root, ci_budget)]))


@pytest.mark.parametrize('name', ['remote-ci-operation.lock', 'remote-ci-control.lock'])
def test_operation_and_control_locks_are_independent_verified_leases(tmp_path, name):
    path, _ = packet(tmp_path)
    other = 'remote-ci-control.lock' if name == 'remote-ci-operation.lock' else 'remote-ci-operation.lock'
    with registration.operation_lock(path, name=name):
        with pytest.raises(registration.RemoteCiBusy) as busy:
            with registration.operation_lock(path, name=name):
                pytest.fail('competing operation admitted')
        assert busy.value.diagnostic() == {'outcome': 'busy', 'reason': 'remote-ci-lock-held',
                                           'kanban': str(path.resolve()), 'lock': name}
        with registration.operation_lock(path, name=other):
            pass
    lock = tmp_path / 'scratch.noindex/E0001/T1234' / name
    target = tmp_path / 'outside'
    target.write_text('keep')
    lock.unlink()
    lock.symlink_to(target)
    with pytest.raises(ValueError, match='Unsafe lock target'):
        with registration.operation_lock(path, name=name):
            pytest.fail('symlinked lock admitted')
    assert target.read_text() == 'keep' and lock.is_symlink()
