"""Partial adverse receipts at independent exact-attempt/retained readers."""
import copy
import json
from unittest.mock import patch

import pytest
import remote_ci_attempts as attempts
import test_rh_kanban_remote_ci as remote
from fixtures import current_ci_cohort, real_ci_incidents, successful_reruns


def partial_dataset(label):
    data = successful_reruns.load()
    ci = data['contracts']['T1372']['remoteCi']
    for receipt in [*(r['lastObservation'] for r in ci['activeRequests']), *ci['runHistory']]:
        receipt.update(status='in_progress', conclusion=None, attempt=label)
        receipt['checks'] = copy.deepcopy(receipt['checks'][:2])
        receipt['checks'][1].update(status='in_progress', conclusion=None)
    return data


def reader_fixture(before):
    """Read-only test fixture from actual proof output, not a task alarm writer."""
    after = copy.deepcopy(before)
    for request in before['remoteCi']['activeRequests']:
        action, _, proof = remote.mod.observe_request(request, history=before['remoteCi']['runHistory'])
        assert action == 'success-cleared'
        after['remoteCi']['runHistory'].extend(proof if isinstance(proof, list) else [proof])
    return after


@pytest.mark.parametrize('label', [None, 1])
def test_partial_adverse_same_run_proof_preserves_original_history(tmp_path, label):
    data = partial_dataset(label)
    task = current_ci_cohort.setup(tmp_path, dataset=data)['T1372']
    path = task / 'kanban.json'
    original = path.read_bytes()
    before = json.loads(original)
    with patch.object(remote.mod, 'gh_json', side_effect=lambda args: real_ci_incidents.query(args, data['responses'])):
        after = reader_fixture(before)
        assert all(receipt in after['remoteCi']['runHistory'] for receipt in before['remoteCi']['runHistory'])
        for request in before['remoteCi']['activeRequests']:
            assert remote.mod.retained_contract_passed(after, request)
            later = copy.deepcopy(after)
            receipt = copy.deepcopy(next(h for h in before['remoteCi']['runHistory'] if request['requestId'] in h['requestIds']))
            receipt['attempt'] = 3
            later['remoteCi']['runHistory'].append(receipt)
            assert not remote.mod.retained_contract_passed(later, request)
    assert path.read_bytes() == original


@pytest.mark.parametrize('label', [None, 1])
@pytest.mark.parametrize('fault', [False, True])
def test_partial_adverse_distinct_run_requires_provider_binding(tmp_path, label, fault):
    from test_recovered_ci_alarms import sequence
    task, before, pr, runs, raw, job, query, success = sequence(tmp_path)
    request = before['remoteCi']['activeRequests'][0]
    raw['conclusion'] = job['conclusion'] = runs['feature'][0]['conclusion'] = 'failure'
    for receipt in [request['lastObservation'], before['remoteCi']['runHistory'][0]]:
        receipt.update(status='in_progress', conclusion=None, attempt=label)
        receipt['checks'][0]['conclusion'] = 'failure'
        if fault: receipt['checks'][0]['detailsUrl'] += 'foreign'
    before['remoteCi']['runHistory'] = before['remoteCi']['runHistory'][:1]
    runs['main'] = []
    pr['state'] = 'OPEN'
    path = task / 'kanban.json'
    path.write_text(json.dumps(before))
    original = path.read_bytes()
    def checks(repo, run, names):
        if remote.mod.run_id(run) == 100:
            return [{'name': job['name'], 'status': job['status'], 'conclusion': job['conclusion'], 'detailsUrl': job['html_url']}]
        return success['checks']
    with patch.object(remote.mod, 'candidate_runs', side_effect=lambda r: runs[r['targetBranch']]), patch.object(
        remote.mod, 'gh_json', side_effect=query
    ), patch.object(remote.mod, 'pr_view_for_request', return_value=pr), patch.object(remote.mod, 'relevant_checks', side_effect=checks):
        action, _, proof = remote.mod.observe_request(request, history=before['remoteCi']['runHistory'])
        assert (action == 'success-cleared') == (not fault)
        if not fault:
            after = copy.deepcopy(before)
            after['remoteCi']['runHistory'].extend(proof if isinstance(proof, list) else [proof])
            assert remote.mod.retained_contract_passed(after, request)
    assert path.read_bytes() == original


@pytest.mark.parametrize('label', [None, 1])
def test_original_t1569_same_repository_snapshot_proves_without_packet_writes(tmp_path, label):
    from fixtures import transient_adverse
    data = transient_adverse.dataset()
    ci = data['contracts']['T1569']['remoteCi']
    for receipt in [ci['activeRequests'][0]['lastObservation'], *ci['runHistory']]: receipt['attempt'] = label
    task = current_ci_cohort.setup(tmp_path, dataset=data)['T1569']
    path = task / 'kanban.json'
    original = path.read_bytes()
    before = json.loads(original)
    with patch.object(remote.mod, 'gh_json', side_effect=lambda args: real_ci_incidents.query(args, data['responses'])):
        after = reader_fixture(before)
        request = before['remoteCi']['activeRequests'][0]
        assert request['requestId'] == 'E0005-T1569-codexa-bh-pivan-base-c9b002d11e4fc4c0'
        assert remote.mod.retained_contract_passed(after, request)
    assert path.read_bytes() == original


@pytest.mark.parametrize('fault', ['missing-url', 'wrong-name', 'wrong-terminal', 'duplicate', 'foreign-url', 'invalid-attempt', 'contradictory-workflow', 'unfinished-conclusion'])
def test_partial_receipt_needs_unambiguous_consistent_job_identity(fault):
    data = partial_dataset(None)
    receipt = data['contracts']['T1372']['remoteCi']['runHistory'][0]
    checks = receipt['checks']
    if fault == 'missing-url': checks[0]['detailsUrl'] = None
    elif fault == 'wrong-name': checks[0]['name'] = 'other'
    elif fault == 'wrong-terminal': checks[0]['conclusion'] = 'success'
    elif fault == 'duplicate': checks.append(copy.deepcopy(checks[0]))
    elif fault == 'foreign-url': checks[0]['detailsUrl'] += 'foreign'
    elif fault == 'invalid-attempt': receipt['attempt'] = True
    elif fault == 'contradictory-workflow': receipt.update(status='completed', conclusion='success')
    elif fault == 'unfinished-conclusion': checks[1]['conclusion'] = 'failure'
    query = lambda args: real_ci_incidents.query(args, data['responses'])
    with pytest.raises(RuntimeError):
        attempts.associate(query, receipt['repository'], receipt, {'attempt': 2})
