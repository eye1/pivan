from pathlib import Path

import pytest

from remote_ci_attempts import precedes
import remote_ci_receipt_compat as records
from remote_ci_receipt_compat import deterministic_request_id

KANBAN = Path('/workspace/epics/E0001-demo/T1234-ci/kanban.json')
WORKFLOW = {'name': 'CI', 'path': '.github/workflows/ci.yaml', 'id': None}
PR = {'number': 42, 'url': 'https://github.com/acme/demo/pull/42'}


def request(**changes):
    fields = dict(kanban_path=KANBAN, owner='acme', name='demo', repo_label='source', kind='feature',
                  workflow=WORKFLOW, required_checks=['Z', 'A', 'Z'], target_branch='release/foo',
                  target_ref='refs/heads/release/foo', required_sha='a'*40, pull_request=PR,
                  registered_at='2026-07-22T11:00:00Z')
    return records.build_request(**(fields | changes))


@pytest.mark.parametrize('changes', [pytest.param({}, id='canonical'), pytest.param({'kind': 'base'}, id='base')])
def test_request_carries_canonical_identity_and_checks(changes):
    result = request(**changes)
    assert records.task_identity(KANBAN) == ('E0001', str(KANBAN.parents[1]), 'T1234', str(KANBAN.parent))
    assert result == dict(requestId=deterministic_request_id(result), epicId='E0001', epicPath=str(KANBAN.parents[1]),
                          taskId='T1234', taskPath=str(KANBAN.parent), repository={'label': 'source', 'owner': 'acme', 'name': 'demo'},
                          kind=changes.get('kind', 'feature'), workflow=WORKFLOW, requiredChecks=['A', 'Z'], targetBranch='release/foo',
                          targetRef='refs/heads/release/foo', requiredSha='a'*40, pullRequest=PR, registeredAt='2026-07-22T11:00:00Z',
                          state='pending', lastObservation=None)


@pytest.mark.parametrize('changes', [
    pytest.param({'workflow': {}}, id='missing-workflow'), pytest.param({'required_sha': ' '}, id='blank-sha'),
    pytest.param({'kanban_path': KANBAN.parents[1] / 'T0000-placeholder/kanban.json'}, id='invalid-task'),
    pytest.param({'kanban_path': Path('/workspace/epics/E1-demo/T1234-ci/kanban.json')}, id='invalid-epic'),
])
def test_request_refuses_incomplete_identity(changes):
    with pytest.raises(records.RecordRefusal):
        request(**changes)


@pytest.mark.parametrize('parse,value,expected', [
    (records.split_repository, ' acme/demo ', ('acme', 'demo')),
    (records.split_repository, 'acme/demo/third', None), (records.split_repository, 'acme/', None),
    (records.repository_from_pr_url, PR['url'], ('acme', 'demo')),
    (records.repository_from_pr_url, 'https://elsewhere.test/acme/demo/pull/42', None),
    (records.repository_from_pr_url, None, None),
    (records.workflow_name_from_pr, {'statusCheckRollup': {'nodes': [{'workflow': ' CI '}, 'invalid']}}, 'CI'),
    (records.workflow_name_from_pr, {'checks': [{'workflow': 'CI'}, {'workflowName': 'Nightly'}]}, None),
    (records.required_checks_from_pr, {'checks': [{'name': 'Z'}, {'context': 'A'}, {'title': 'Z'}]}, ['A', 'Z']),
    (records.merge_commit_sha, {'mergeCommit': {'sha': 'abc'}}, 'abc'),
    (records.merge_commit_sha, {'mergeCommitOid': 'abc'}, 'abc'),
])
def test_parse_pr_and_repository_facts(parse, value, expected):
    if expected is None:
        with pytest.raises(records.RecordRefusal):
            parse(value)
    else:
        assert parse(value) == expected


@pytest.mark.parametrize('right,expected', [
    ({'number': 42}, True), ({'url': PR['url']}, True), ({'number': 43, 'url': PR['url']}, False),
    ({'number': 42, 'url': PR['url'] + '0'}, False), ({}, False), (None, False),
])
def test_pr_equality(right, expected):
    assert records.pull_request_equal(PR, right) is expected


@pytest.mark.parametrize('override,expected', [
    ({'requiredChecks': ['Z', 'A', 'A'], 'targetBranch': None}, True),
    ({'repository': {'label': 'other', 'owner': 'acme', 'name': 'demo'}}, True),
    ({'requiredSha': 'b'*40}, False), ({'targetBranch': 'main'}, False),
    ({'pullRequest': {'number': 7}}, False), ({'requiredChecks': ['A']}, False),
])
def test_semantic_equality(override, expected):
    original = request()
    assert records.semantic_request_equal(original, original | override) is expected


@pytest.mark.parametrize('right,needs_provider,accepted', [
    (WORKFLOW, False, True), ({'path': WORKFLOW['path'], 'id': '17'}, False, True),
    ({'name': 'CI'}, True, True), ({'name': 'Other'}, False, False),
    ({'name': 'CI', 'unknown': True}, False, False),
])
def test_merge_workflow_contract(right, needs_provider, accepted):
    merged, query = records.merge_workflow_identity(WORKFLOW, right)
    assert query is needs_provider
    assert merged == (WORKFLOW | {'id': right.get('id')} if accepted else None)


@pytest.mark.parametrize('inventory,expected', [
    ([(17, 'CI', WORKFLOW['path'])], True),
    ([(17, 'CI', WORKFLOW['path']), (18, 'CI', '.github/workflows/other.yaml')], False),
    ([(17, 'CI', WORKFLOW['path']), (17, 'Other', '.github/workflows/other.yaml')], False),
    ([(17, 'CI', WORKFLOW['path']), (18, 'Other', WORKFLOW['path'])], False),
    ([(True, 'CI', WORKFLOW['path'])], False), ([], False),
])
def test_provider_workflow_identity(inventory, expected):
    raw = {'total_count': len(inventory), 'workflows': [dict(id=i, name=n, path=p) for i, n, p in inventory]}
    assert records.provider_binds_workflow_identity(raw, WORKFLOW, {'name': 'CI'}) is expected


@pytest.mark.parametrize('override,match', [({}, True), ({'requiredSha': 'b'*40}, False), ({'newField': 'unbound'}, False)])
def test_enrollment_preserves_original_id_and_proof(override, match):
    original = request(kind='base')
    incoming = request(kind='base', required_checks=['Other']) | override
    assert list(records.base_enrollment_candidates([original], incoming, records.task_identity(KANBAN))) == ([original] if match else [])
    if match:
        records.merge_base_enrollment(original, incoming, WORKFLOW)
        assert original['requiredChecks'] == ['A', 'Other', 'Z']
        assert original['enrollmentIdentity'] == dict(version=1, repository=original['repository'], workflow=WORKFLOW, requiredChecks=['A', 'Z'])
        assert original['requestId'] == request(kind='base')['requestId']


@pytest.mark.parametrize('feature_change,base_change,expected', [
    ({}, {}, True), ({'state': 'failed'}, {}, False), ({'lastObservation': {'status': 'queued'}}, {}, False),
    ({}, {'pullRequest': {'number': 7}}, False), ({}, {'workflow': {'name': 'Other'}}, False),
])
def test_base_enrollment_only_supersedes_matching_unobserved_feature(feature_change, base_change, expected):
    assert records.feature_superseded_by_enrollment(request() | feature_change, [request(kind='base') | base_change]) is expected


@pytest.mark.parametrize('change,orderable,matches', [
    ({}, True, True), ({'runId': None}, False, True), ({'status': 'queued'}, False, True),
    ({'headSha': ''}, True, False), ({'branch': 'other'}, True, False), ({'requestIds': ['wrong']}, True, False),
    ({'taskId': 'T0042'}, True, False), ({'conclusion': 'skipped'}, False, True),
])
def test_success_receipt_must_be_orderable_and_bound(change, orderable, matches):
    req = request()
    failed = dict(runId=1, repository=req['repository'], workflow=WORKFLOW, taskId=req['taskId'], epicId=req['epicId'])
    success = (failed | dict(runId=2, headSha='b'*40, branch='main', status='completed', conclusion='success', requestIds=[req['requestId']])) | change
    assert records.can_order_receipts(failed, success) is orderable
    assert records.success_matches_contract(failed, success, {req['requestId']}, {'main'}) is matches


@pytest.mark.parametrize('status,conclusion,pending,success,failure', [
    ('completed', 'success', False, True, False), ('COMPLETED', 'neutral', False, True, False),
    ('completed', 'cancelled', False, False, True), ('queued', None, True, False, False),
    ('in progress', 'failure', True, False, False), ('unknown', None, False, False, False),
])
def test_run_classification(status, conclusion, pending, success, failure):
    facts = dict(status=status, conclusion=conclusion)
    assert records.run_pending(facts) is pending
    assert records.run_terminal_success(facts) is success
    assert records.run_terminal_failure(facts) is failure


@pytest.mark.parametrize('newer,expected', [
    ({'createdAt': '2026-07-22T13:00:00Z'}, True), ({'createdAt': '2026-07-22T12:00:00Z'}, False),
    ({'createdAt': '2026-07-22T13:00:00'}, False), ({'createdAt': 'not-a-time'}, False),
    ({'updatedAt': '2026-07-23T12:00:00Z'}, False),
    ({'databaseId': 1, 'attempt': 2, '_attemptIdentity': 'provider-bound'}, True),
    ({'databaseId': 1, 'attempt': 2}, False), ({'databaseId': 1}, False),
])
def test_provider_order_does_not_promote_old_reruns_by_update_time(newer, expected):
    older = dict(databaseId=1, attempt=1, createdAt='2026-07-22T12:00:00Z', _attemptIdentity='provider-bound')
    assert records.provider_creation_precedes(older, {'databaseId': 2} | newer, same_run_precedes=precedes) is expected


@pytest.mark.parametrize('target,expected', [
    ({'targetRef': 'refs/heads/release/foo'}, 'release/foo'),
    ({'targetBranch': ' release/foo ', 'targetRef': 'refs/heads/main'}, 'release/foo'), ({}, None),
])
def test_target_branch_is_not_truncated(target, expected):
    assert records.request_target_branch(target) == expected


@pytest.mark.parametrize('cancelled,queued,pending_checks,old_checks,expected', [
    ({}, {}, [], [], True), ({'conclusion': 'failure'}, {}, [], [], False), ({}, {'databaseId': 1}, [], [], False),
    ({}, {}, [{'conclusion': 'failure'}], [], False), ({}, {}, [], [{'conclusion': 'timed_out'}], False),
    ({}, {}, [], [{'conclusion': 'cancelled'}], True),
])
def test_candidate_to_replace_cancelled_run(cancelled, queued, pending_checks, old_checks, expected):
    old = dict(databaseId=1, status='completed', conclusion='cancelled') | cancelled
    new = dict(databaseId=2, status='queued') | queued
    assert records.pending_replacement_candidate(old, new, pending_checks, old_checks) is expected


@pytest.mark.parametrize('run,has_coverage', [
    ({'databaseId': 17, 'createdAt': '2026-07-22T11:00:00Z', 'attempt': 2}, True),
    ({'databaseId': 18, 'createdAt': '2026-07-22T11:00:00Z'}, False),
    ({'databaseId': 17, 'createdAt': '2026-07-22T11:00:00'}, False),
])
def test_history_records_only_bound_coverage(run, has_coverage):
    req = request()
    observed = dict(runId=17, runUrl='https://github.com/acme/demo/actions/runs/17', branch='release/foo',
                    headSha=req['requiredSha'], status='completed', conclusion='success', observedAt='2026-07-22T12:00:00Z', checks=[])
    history = records.history_from_observation(req, observed, run=run, run_attempt=run.get('attempt'))
    assert history['requestIds'] == [req['requestId']] and history['attempt'] == run.get('attempt')
    assert {key: history[key] for key in observed} == observed
    assert history.get('coverage') == (dict(version=1, requiredSha=req['requiredSha'], requiredChecks=['A', 'Z'], createdAt=run['createdAt']) if has_coverage else None)
