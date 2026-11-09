"""T1678 keeps original audit history/frozen facts inert, never as latest debt.

Normal historical job-proof reuse and ancestry fanout were explicitly retired.
Independent full readers still require fresh jobs and their original inclusion proof.
"""
import copy

import pytest
import branch_health as health
from branch_health_provider import Provider
from branch_health_store import Store
from test_branch_health import Github, NOW, REPO, SHA, enroll, row, run, workspace
from test_branch_health_monitor import check
from test_branch_health_reuse import terminal

OLD = 'b'*40


def historical(*, recovered=True):
    github = terminal(Github())
    github.runs.append(run(sha=OLD, number=9, conclusion='failure', workflow=2 if recovered else 3,
                           created='2026-11-05T18:00:00Z'))
    return github


@pytest.mark.parametrize('recovered', [True, False])
def test_latest_current_result_never_rewrites_original_audit_subtrees(workspace, recovered):
    enroll(workspace); github = historical(recovered=recovered)
    provider = Provider(github)
    legacy = health.branch_result(REPO, 'main', {}, provider.observe(REPO, 'main', {}, NOW), provider, NOW)
    Store(workspace).update(lambda value: value['repositories'][REPO]['branches'].update(main=copy.deepcopy(legacy)))
    for now in (NOW, '2026-11-05T20:03:00Z', '2026-11-05T20:06:00Z'):
        github.calls.clear(); result = check(workspace, github, now)
        assert result['summary']['attention'] == (0 if recovered else 1)
        assert Store(workspace).load()['repositories'][REPO]['branches']['main'] == legacy
        assert row(result)['history'] == [] and row(result)['checkedAt'] == now
        assert not any('/compare/' in call or '/jobs?' in call or 'created=' in call or 'event=' in call for call in github.calls)


@pytest.mark.parametrize('change', ['updated','attempt','missing-update','future','before-creation','pending','success','revision'])
def test_obsolete_same_workflow_execution_is_not_an_audit_or_recovery_queue(workspace, change):
    enroll(workspace); github = historical(); first = check(workspace, github); old = github.runs[-1]
    if change == 'updated': old['updated_at'] = '2026-11-05T19:59:00Z'
    elif change == 'attempt': old['run_attempt'] = 9
    elif change == 'missing-update': old.pop('updated_at')
    elif change == 'future': old['updated_at'] = '2099-11-05T18:06:00Z'
    elif change == 'before-creation': old['updated_at'] = '2020-11-05T18:06:00Z'
    elif change == 'pending': old.update(status='in_progress', conclusion=None)
    elif change == 'success': old['conclusion'] = 'success'
    else: old['head_sha'] = 'f'*40
    github.calls.clear(); result = check(workspace, github, '2026-11-05T20:03:00Z')
    assert row(result)['state'] == 'passed'
    assert row(result)['outcomes']['workflow:2']['runId'] == row(first)['outcomes']['workflow:2']['runId'] == 10
    assert not any('/actions/runs/9' in call or '/compare/' in call for call in github.calls)


@pytest.mark.parametrize('field,value', [('run_attempt',0),('head_sha','invalid'),('path','.github/workflows/foreign.yml'),
    ('repository',{'id':1,'full_name':'foreign/repository'}),('updated_at','unknown')])
def test_actual_latest_other_workflow_refusal_retains_time_and_healthy_sibling(workspace, field, value):
    enroll(workspace); github = historical(recovered=False); first = check(workspace, github)
    old = github.runs[-1]; old[field] = value
    result = check(workspace, github, '2026-11-05T20:03:00Z')
    assert row(result)['state'] == 'passed'
    target = next(item for item in result['repositories'][0]['contexts'].values() if item['context']['workflowId'] == 3)
    assert target['state'] == 'unavailable' and target['checkedAt'] == NOW
    assert target['failures']['workflow:3']['runId'] == 9
    assert result['summary']['unavailable'] > 0
    assert first['summary']['attention'] == result['summary']['attention'] == 1


def test_legacy_frozen_finite_result_is_unchanged_by_new_current_failure(workspace):
    enroll(workspace); github = Github()
    task = {'taskPath':str(workspace/'epics/E0001-test/T0001-reference'), 'base':'main','revision':SHA,'kind':'requested-revision'}
    health.register(workspace, REPO, task)
    provider = Provider(github); observed = provider.observe(REPO, 'main', {}, NOW)
    frozen = {'state':'passed','checkedAt':NOW,'revision':SHA,'deliveredRevision':SHA,'relation':'exact','outcomes':observed['outcomes']}
    def settle_fixture(value): next(iter(value['tasks'].values()))['result'] = copy.deepcopy(frozen)
    Store(workspace).update(settle_fixture)
    github.runs = [run(number=11, conclusion='failure', created='2026-11-05T19:10:00Z')]
    result = check(workspace, github)
    assert result['summary']['attention'] == 1 and result['tasks'][0]['result'] == frozen


def test_independent_full_reader_does_not_borrow_latest_or_private_metadata(workspace):
    enroll(workspace); github = historical(); check(workspace, github)
    github.calls.clear(); Provider(github).observe(REPO, 'main', {}, NOW)
    assert any('/runs/9/attempts/1/jobs?' in call for call in github.calls)
    assert any('/actions/workflows/2' in call for call in github.calls)
    assert any(call.endswith('/actions/runs/9') for call in github.calls)
