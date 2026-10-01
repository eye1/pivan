"""Effective coverage is separate from raw provider history and lifecycle authority."""
import copy
import importlib.util
import sys
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[4]
AGENT = ROOT / 'tools/pivan-harness/runtime/agent'
sys.path.insert(0, str(AGENT))


def observer():
    spec = importlib.util.spec_from_file_location('supersession_observer', AGENT / 'rh-kanban-remote-ci.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_new_pending_coverage_does_not_lose_to_historical_cancellation():
    mod = observer()
    request = {'kind': 'feature', 'requiredSha': 'abc', 'targetBranch': 'feature',
               'repository': {'owner': 'fixture', 'name': 'repo'}, 'workflow': {'name': 'CI'},
               'requiredChecks': ['test'], 'requestId': 'fixture', 'epicId': 'E0005', 'taskId': 'T0001'}
    runs = [{'databaseId': 2, 'headSha': 'abc', 'headBranch': 'feature', 'status': 'in_progress', 'conclusion': None,
             'createdAt': '2026-09-28T10:01:00Z'},
            {'databaseId': 1, 'headSha': 'abc', 'headBranch': 'feature', 'status': 'completed', 'conclusion': 'cancelled',
             'createdAt': '2026-09-28T10:00:00Z'}]
    with patch.object(mod, 'candidate_runs', return_value=runs), patch.object(mod, 'relevant_checks', return_value=[{'name': 'test', 'status': 'in_progress', 'conclusion': None}]):
        _, updated, _ = mod.observe_request(request)
    assert updated['state'] == 'pending'
    assert updated['lastObservation']['runId'] == 2


def history(run, status, conclusion, created='2026-09-28T10:00:00Z'):
    return dict(runId=run, attempt=1, repository={'owner': 'a', 'name': 'b'}, workflow={'name': 'CI'},
                branch='feature', headSha='abc', status=status, conclusion=conclusion,
                requestIds=['request'], epicId='E0005', taskId='T0001',
                checks=[{'name': 'test', 'status': status, 'conclusion': conclusion}],
                coverage={'version': 1, 'requiredSha': 'abc', 'createdAt': created, 'requiredChecks': ['test']})


def test_effective_history_preserves_raw_failure_and_independent_workflows():
    from remote_ci_evidence import supersedes, effective_history
    old = history(1, 'completed', 'cancelled')
    new = history(2, 'in_progress', None, '2026-09-28T10:01:00Z')
    raw = [old, new]
    original = copy.deepcopy(raw)
    assert supersedes(new, old)
    assert effective_history(raw) == [new]
    assert raw == original
    for field, value in [('repository', {'owner': 'foreign', 'name': 'b'}), ('workflow', {'name': 'Other'}),
                         ('branch', 'other'), ('taskId', 'T0002'), ('requestIds', ['foreign'])]:
        different = copy.deepcopy(new)
        different[field] = value
        assert not supersedes(different, old), field
    for field, value in [('requiredSha', 'foreign'), ('createdAt', ''), ('requiredChecks', [])]:
        different = copy.deepcopy(new)
        different['coverage'][field] = value
        assert not supersedes(different, old), field
    different = copy.deepcopy(new)
    different['checks'] = []
    assert not supersedes(different, old)
    different = copy.deepcopy(new)
    different.pop('coverage')
    assert not supersedes(different, old)


def base_history(run, status, conclusion, head, created='2026-09-28T10:00:00Z'):
    return dict(runId=run, attempt=1, repository={'owner': 'a', 'name': 'b'}, workflow={'name': 'CI'},
                branch='main', headSha=head, status=status, conclusion=conclusion,
                requestIds=['base-request'], epicId='E0005', taskId='T0001',
                checks=[{'name': 'test', 'status': status, 'conclusion': conclusion}],
                coverage={'version': 1, 'requiredSha': 'merge-sha', 'createdAt': created, 'requiredChecks': ['test']})


def test_exact_base_success_clears_stale_descendant_cancellation_without_mutating_history():
    from remote_ci_evidence import exact_success_clears_stale_base_cancellation, supersedes, effective_history
    success = base_history(1, 'completed', 'success', 'merge-sha')
    cancelled = base_history(2, 'completed', 'cancelled', 'descendant', '2026-09-28T10:05:00Z')
    raw = [success, cancelled]
    original = copy.deepcopy(raw)
    assert exact_success_clears_stale_base_cancellation(success, cancelled)
    assert not supersedes(cancelled, success)
    assert effective_history(raw) == [success]
    assert raw == original
    failed = copy.deepcopy(cancelled)
    failed.update(conclusion='failure')
    failed['checks'][0]['conclusion'] = 'failure'
    assert not exact_success_clears_stale_base_cancellation(success, failed)
    assert effective_history([success, failed]) == [failed]


def test_same_run_requires_positive_increasing_attempt_and_latest_failure_wins():
    from remote_ci_evidence import supersedes, effective_history
    old = history(1, 'completed', 'failure')
    new = history(1, 'in_progress', None)
    assert not supersedes(new, old)
    new['attempt'] = 2
    assert supersedes(new, old)
    old['attempt'] = None
    assert not supersedes(new, old)
    old['attempt'] = 1
    failed = copy.deepcopy(new)
    failed.update(status='completed', conclusion='failure')
    failed['checks'][0].update(status='completed', conclusion='failure')
    assert effective_history([old, failed]) == [failed]


def test_terminal_projects_replacement_without_mutating_rollup_or_history():
    spec = importlib.util.spec_from_file_location('supersession_terminal', AGENT / 'rh-kanban-terminal-state.py')
    terminal = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = terminal
    spec.loader.exec_module(terminal)
    path = Path('/fixture/epics/E0005-test/T0001-task/kanban.json')
    old = history(1, 'completed', 'cancelled')
    new = history(2, 'in_progress', None, '2026-09-28T10:01:00Z')
    metadata = {'remoteCi': {'runHistory': [old, new]}}
    pr = terminal.PrState(number='1', merged=True, url='https://github.com/a/b/pull/1',
                          head_ref_name='feature', head_ref_oid='abc', checks_failed=['test'],
                          failed_check_runs=[terminal.CheckRunRef('test', '1')])
    projected = terminal.effective_pr_checks(path, metadata, pr)
    assert projected.checks_failed == []
    assert projected.checks_pending == ['test']
    assert pr.checks_failed == ['test']
    assert metadata['remoteCi']['runHistory'] == [old, new]
    new.update(status='completed', conclusion='failure')
    assert terminal.effective_pr_checks(path, metadata, pr).checks_failed == ['test']
    new.update(status='completed', conclusion='success')
    new['checks'][0].update(status='completed', conclusion='success')
    assert terminal.effective_pr_checks(path, metadata, pr).checks_failed == []
    assert terminal.effective_pr_checks(path, metadata, pr).checks_pending == []
    new['taskId'] = 'T0002'
    assert terminal.effective_pr_checks(path, metadata, pr).checks_failed == ['test']


def test_late_update_of_old_run_is_not_newer_coverage():
    mod = observer()
    older = {'databaseId': 1, 'createdAt': '2026-09-28T10:00:00Z', 'updatedAt': '2026-09-28T11:00:00Z'}
    newer = {'databaseId': 2, 'createdAt': '2026-09-28T10:01:00Z', 'updatedAt': '2026-09-28T10:01:00Z'}
    assert mod.run_sort_key(newer) > mod.run_sort_key(older)


def test_retained_completed_success_does_not_regress_or_crash_on_stale_pending_snapshot():
    mod = observer()
    prior = history(2, 'completed', 'success')
    request = {'kind': 'feature', 'requiredSha': 'abc', 'targetBranch': 'feature',
               'repository': prior['repository'], 'workflow': prior['workflow'],
               'requiredChecks': ['test'], 'requestId': 'request', 'epicId': 'E0005', 'taskId': 'T0001'}
    run = {'databaseId': 2, 'attempt': 1, 'headSha': 'abc', 'headBranch': 'feature',
           'status': 'in_progress', 'conclusion': None, 'createdAt': prior['coverage']['createdAt']}
    with patch.object(mod, 'candidate_runs', return_value=[run]), patch.object(mod, 'relevant_checks', return_value=[{'name': 'test', 'status': 'in_progress', 'conclusion': None}]):
        action, updated, entry = mod.observe_request(request, previous=[prior])
    assert action == 'success-cleared'
    assert updated is None
    assert entry == prior


def test_merge_receipt_requires_exact_feature_and_merge_contract_and_check_coverage():
    from remote_ci_evidence import supersedes
    old = history(1, 'completed', 'cancelled')
    new = history(2, 'in_progress', None, '2026-09-28T10:01:00Z')
    new.update(branch='main', headSha='merged', requestIds=['base-request'])
    new['coverage']['requiredSha'] = 'merged'
    assert not supersedes(new, old)
    new['coverage']['merge'] = {'featureRequestId': 'request', 'featureSha': 'abc',
                                'featureBranch': 'feature', 'mergeSha': 'merged', 'prUrl': 'https://github.com/a/b/pull/1'}
    assert supersedes(new, old)
    for field in new['coverage']['merge']:
        bad = copy.deepcopy(new)
        bad['coverage']['merge'][field] = ''
        assert not supersedes(bad, old), field
    new['checks'] = []
    assert not supersedes(new, old)


def test_same_run_rollup_without_attempt_proof_cannot_clear_a_newer_failure():
    spec = importlib.util.spec_from_file_location('attempt_terminal', AGENT / 'rh-kanban-terminal-state.py')
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    path = Path('/fixture/epics/E0005-test/T0001-task/kanban.json')
    old = history(1, 'completed', 'cancelled')
    new = history(1, 'completed', 'success')
    new['attempt'] = 2
    metadata = {'remoteCi': {'runHistory': [old, new]}}
    pr = mod.PrState(number='1', merged=True, url='https://github.com/a/b/pull/1',
                     head_ref_name='feature', head_ref_oid='abc', checks_failed=['test'],
                     failed_check_runs=[mod.CheckRunRef('test', '1')])
    assert mod.effective_pr_checks(path, metadata, pr).checks_failed == ['test']
    pr.failed_check_runs = [mod.CheckRunRef('test', '1', 1)]
    assert mod.effective_pr_checks(path, metadata, pr).checks_failed == []
    pr.failed_check_runs = [mod.CheckRunRef('test', '1', 3)]
    assert mod.effective_pr_checks(path, metadata, pr).checks_failed == ['test']
    parsed = mod.parse_pr_item({'url': 'https://github.com/a/b/pull/1',
                              'statusCheckRollup': [{'name': 'test', 'conclusion': 'failure',
                              'detailsUrl': 'https://github.com/a/b/actions/runs/1/attempts/3'}]})
    assert parsed.failed_check_runs == [mod.CheckRunRef('test', '1', 3)]


def test_canonical_validator_accepts_merge_receipts_and_rejects_unknown_proof_fields():
    import pytest
    from test_rh_kanban_remote_ci import canonical
    mod = observer()
    row = history(1, 'completed', 'success')
    row.update(runUrl='https://github.com/a/b/actions/runs/1', observedAt='2026-09-28T10:00:00Z')
    row['repository']['label'] = 'b'
    row['workflow'].update(path=None, id=None)
    row['checks'][0]['detailsUrl'] = None
    row['coverage']['merge'] = {'featureRequestId': 'request', 'featureSha': 'abc',
                                'featureBranch': 'feature', 'mergeSha': 'merged', 'prUrl': 'https://github.com/a/b/pull/1'}
    metadata = canonical()
    metadata['remoteCi'] = {'activeRequests': [], 'runHistory': [row]}
    validator = mod.load_validator()
    validator.validate(metadata, profile='active')
    row['coverage']['merge']['grant'] = True
    with pytest.raises(validator.ValidationError):
        validator.validate(metadata, profile='active')
