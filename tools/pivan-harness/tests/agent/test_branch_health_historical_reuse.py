import copy

import pytest
import branch_health as health
from branch_health_store import Store
from harness_kit import build_epic, build_task
from test_branch_health import Github, NOW, REPO, SHA, enroll, row, run, workspace
from test_branch_health_monitor import check
from test_branch_health_reuse import terminal

OLD = 'b'*40


def historical(*, recovered=True):
    github = terminal(Github())
    github.runs.append(run(sha=OLD, number=9, conclusion='failure', workflow=2 if recovered else 3,
                           created='2026-11-05T18:00:00Z'))
    return github


def stored_outcome(manifest, state):
    return {'scope': f"workflow:{manifest['workflow_id']}", 'name': manifest['name'], 'state': state,
            'revision': manifest['head_sha'], 'runId': manifest['id'], 'attempt': manifest['run_attempt'],
            'createdAt': manifest['created_at'], 'path': manifest['path'], 'url': manifest['html_url']}


@pytest.mark.parametrize('recovered', [True, False])
def test_latest_current_result_never_rewrites_original_audit_subtrees(workspace, recovered):
    enroll(workspace); github = historical(recovered=recovered)
    passed = stored_outcome(github.runs[0], 'passed')
    failed = stored_outcome(github.runs[1], 'failed')
    legacy = {'repository': REPO, 'branch': 'main', 'revision': SHA, 'checkedAt': NOW,
              'state': 'passed' if recovered else 'unavailable', 'outcomes': {passed['scope']: passed},
              'settled': {passed['scope']: passed}, 'failures': {} if recovered else {failed['scope']: failed},
              'history': [{**failed, 'disposition': 'recovered'}, {**passed, 'disposition': 'recovery'}] if recovered else []}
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


def test_legacy_result_entry_still_grants_eligibility_and_keeps_its_association_id(workspace):
    task = build_task(build_epic(workspace, 'E0001-test') / 'T0001-reference')
    association = {'taskPath': str(task), 'pr': 1, 'prUrl': f'https://github.com/{REPO}/pull/1',
                   'base': 'main', 'kind': 'delivery'}
    key = health.register(workspace, REPO, association)['associationId']
    passed = stored_outcome(run(), 'passed')
    old_fields = {'revision': SHA, 'diagnostic': 'historical note', 'result': {
        'state': 'passed', 'checkedAt': NOW, 'revision': SHA, 'deliveredRevision': SHA,
        'relation': 'exact', 'outcomes': {passed['scope']: passed},
    }}
    store = Store(workspace)
    store.update(lambda value: value['tasks'][key].update(old_fields))
    original = {**association, 'repository': REPO, **old_fields}
    assert store.load()['tasks'] == {key: original}

    report = check(workspace, Github())
    repo = report['repositories'][0]
    assert row(report)['state'] == 'passed'
    assert repo['eligibility']['state'] == 'active'
    assert [(ref['taskPath'], ref['base']) for ref in repo['eligibility']['references']] == [(str(task), 'main')]
    repeated = health.register(workspace, REPO, association)
    assert repeated['associationId'] == key and not repeated['changed']
    assert store.load()['tasks'] == {key: original}
