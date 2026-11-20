"""Canonical task eligibility and Actions-only latest scope; no trigger recovery debt."""
import copy
import json
import subprocess

import pytest
import branch_health as health
from branch_health_provider import Provider
from branch_health_store import Store
from test_branch_health import Github, NOW, REPO, SHA, enroll, observe, reference, row, run, workspace


def test_exact_72h_union_reopen_removed_reference_and_no_provider_when_inactive(workspace):
    task = reference(workspace, state='✅ Done', closed='2026-11-02T21:00:00+01:00'); github = Github()
    snapshot = observe(workspace, github)
    assert snapshot['repositories'][0]['eligibility']['state'] == 'inactive' and github.calls == []
    open_task = reference(workspace, number=2)
    assert row(observe(workspace, github))['state'] == 'passed'
    (open_task/'kanban.json').write_text('{"repositories": []}'); github.calls.clear()
    assert observe(workspace, github)['summary']['activeRepositories'] == 0 and not github.calls
    (task/'checklist.md').write_text('## Status: 🟡 In progress\n')
    assert observe(workspace, github)['summary']['activeRepositories'] == 1


@pytest.mark.parametrize('closed', ['bad','2026-11-05','2026-11-06T00:00:00Z'])
def test_invalid_or_absent_closed_date_is_not_a_candidate(workspace, closed):
    reference(workspace, state='✅ Done', closed=closed); github = Github(); result = observe(workspace, github)
    assert not github.calls and result['diagnostics'] and result['summary']['activeRepositories'] == 0


@pytest.mark.parametrize('state', ['🟡 Not started','🔴 Blocked','🔵 Proposed','🟡 In progress'])
def test_canonical_open_observation_never_mutates_pause_stop_or_task(workspace, state):
    task = reference(workspace, state=state); path = task/'kanban.json'; metadata = json.loads(path.read_text())
    metadata['scheduler'] = {'stopRequested':True,'pauseRequested':True,'runState':'failed'}; path.write_text(json.dumps(metadata))
    original = {file.name:file.read_bytes() for file in task.iterdir()}
    assert observe(workspace, Github())['summary']['activeRepositories'] == 1
    assert original == {file.name:file.read_bytes() for file in task.iterdir()}


def test_expiry_retains_actual_last_known_failure_and_pending_context_without_reads(workspace):
    task = reference(workspace)
    health.register(workspace, REPO, {'taskPath':str(task),'pr':1,'prUrl':f'https://github.com/{REPO}/pull/1','base':'main','kind':'delivery'})
    github = Github(); github.runs = [run(conclusion='failure')]; first = observe(workspace, github)
    failure = copy.deepcopy(row(first)['failures']); pending = copy.deepcopy(first['tasks'])
    github.error = 'HTTP404 does not prove deletion'; assert observe(workspace, github)['summary']['unavailable'] > 0
    (task/'checklist.md').write_text('## Status: ✅ Done\n**Closed at:** 2026-11-01T00:00:00Z\n'); github.calls.clear()
    expired = observe(workspace, github)
    assert not github.calls and expired['summary']['unavailable'] == expired['summary']['attention'] == 0
    assert expired['summary']['retained'] == 1 and row(expired)['failures'] == failure
    assert expired['tasks'] == pending and row(expired)['checkedAt'] == row(first)['checkedAt']


def test_unassociated_enrollment_cannot_bypass_selection_or_certify(workspace):
    health.register(workspace, REPO, {'taskPath':'missing-task','pr':1,'prUrl':f'https://github.com/{REPO}/pull/1','base':'main','kind':'delivery'})
    github = Github(); result = observe(workspace, github)
    assert github.calls == [] and result['tasks'][0]['result'] is None


def event(event='schedule', number=20, pr=None, **kwargs):
    result = dict(run(number=number, **kwargs), event=event)
    if pr: result['pull_requests'] = [{'number':pr,'url':f'https://api.github.com/repos/{REPO}/pulls/{pr}'}]
    return result


def contexts(snapshot):
    return list(snapshot['repositories'][0]['contexts'].values())


def test_non_pr_triggers_replace_each_other_but_forks_features_and_pr_targets_do_not(workspace):
    enroll(workspace); github = Github()
    github.runs += [event(conclusion='failure'), event('workflow_dispatch',21),
                    event('pull_request',22,7,branch='feature',conclusion='failure'),
                    event('pull_request_target',23,7,conclusion='failure'), run(number=24,branch='feature',conclusion='failure')]
    first = observe(workspace, github)
    assert len(contexts(first)) == 1 and row(first)['state'] == 'passed'
    assert row(first)['context']['event'] == 'workflow_dispatch' and first['summary']['attention'] == 0
    github.runs.append(event(number=26, conclusion='failure', created='2026-11-05T19:15:00Z'))
    assert observe(workspace, github)['summary']['attention'] == 1
    github.runs.append(event('workflow_dispatch',27,created='2026-11-05T19:20:00Z'))
    assert observe(workspace, github)['summary']['attention'] == 0


def test_same_attempt_terminal_conflict_and_lower_attempt_refuse_before_green(workspace):
    enroll(workspace); github = Github(); github.runs += [event(conclusion='failure',attempt=2)]
    failed = observe(workspace, github); github.runs[-1] = event(attempt=2)
    assert contexts(observe(workspace, github))[0]['state'] == 'unavailable'
    github.runs[-1] = event(attempt=1)
    stale = contexts(observe(workspace, github))[0]
    assert stale['state'] == 'unavailable' and stale['failures'] == contexts(failed)[0]['failures']


def test_only_current_manifest_refusal_keeps_last_check_not_obsolete_job_refusal(workspace):
    enroll(workspace); github = Github(); github.runs += [event()]
    checked = row(observe(workspace, github))['checkedAt']
    github.runs[-1] = event(conclusion='failure',attempt=2)
    def refused(endpoint):
        if '/actions/workflows/2/runs?' in endpoint: raise ValueError('current manifest refused')
        return github(endpoint)
    result = health.observe(workspace, provider=Provider(refused), now='2026-11-05T20:01:00Z')
    assert row(result)['state'] == 'unavailable' and row(result)['checkedAt'] == checked
    actual = observe(workspace, github, '2026-11-05T20:02:00Z')
    assert row(actual)['state'] == 'failed' and row(actual)['checkedAt'] == '2026-11-05T20:02:00Z'


def test_newer_pending_supersedes_older_adverse_without_recovery_debt(workspace):
    enroll(workspace); github = Github()
    github.runs += [event(conclusion='failure'),event(number=21,conclusion=None,created='2026-11-05T19:10:00Z')]
    selected = row(observe(workspace, github))
    assert selected['state'] == 'pending' and not selected['failures'] and not selected['recoveryPending']


def test_workflow_and_release_ref_winners_are_independent(workspace):
    enroll(workspace); github = Github(); github.branches['release/foo'] = SHA
    github.runs += [event(number=11,workflow=3,conclusion='failure'),run(number=12,branch='release/foo',conclusion='failure')]
    first = observe(workspace, github)
    assert first['summary']['attention'] == 2
    github.runs.append(event(number=13,workflow=3,created='2026-11-05T19:10:00Z'))
    result = observe(workspace, github)
    assert result['summary']['attention'] == 1 and row(result,'release/foo')['state'] == 'failed'
    assert len(contexts(result)) == 3  # No obligatory workflow3/release execution.


def test_incomplete_task_read_retains_last_good_view_and_another_open_reference_keeps_union(workspace):
    task = reference(workspace); observe(workspace, Github()); (task/'kanban.json').write_text('invalid')
    github = Github(); unknown = observe(workspace, github)
    assert unknown['repositories'][0]['eligibility']['state'] == 'unknown' and github.calls == []
    reference(workspace,number=2)
    assert observe(workspace,github)['summary']['activeRepositories'] == 1


def test_validated_v1_upgrade_preserves_original_evidence(workspace):
    enroll(workspace); github = Github(); observe(workspace, github); store = Store(workspace); value = store.load()
    original = copy.deepcopy(value['repositories'][REPO]['branches']); value['schemaVersion'] = 1
    (store.git/'pivan-branch-health/state.json').write_text(json.dumps(value))
    assert observe(workspace, github)['schemaVersion'] == 2
    assert store.load()['repositories'][REPO]['branches'] == original


def save_no_ci(workspace, task):
    from saved_ci_fixtures import record, catalog
    value = record(hosted=False,checks=[]); value['repository'] = REPO
    (task.parent/'repos.json').write_text(catalog(value))
    for args in (('symbolic-ref','HEAD','refs/heads/main'),('add','.'),('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','reviewed no CI')):
        subprocess.run(['git','-C',str(workspace),*args],check=True,capture_output=True)


def test_exact_committed_no_ci_is_neutral_but_actions_contradiction_refuses(workspace):
    from test_branch_health_latest import LatestGithub
    task = reference(workspace); save_no_ci(workspace,task); github = LatestGithub(); github.runs = []
    result = observe(workspace,github)
    assert row(result)['state'] == 'not-configured' and result['summary']['notConfigured'] == 1
    github.runs = [run(conclusion='failure')]; contradiction = observe(workspace,github)
    assert contradiction['summary']['notConfigured'] == 0 and contradiction['summary']['unavailable'] > 0
    assert 'contradicts' in contradiction['repositories'][0]['error']
    github.runs = []; (task.parent/'repos.json').write_text('# unreviewed no CI')
    assert observe(workspace,github)['summary']['notConfigured'] == 0


@pytest.mark.parametrize('kind',['check','status','actions-unavailable'])
def test_normal_no_ci_never_reconstructs_external_checks_but_actions_refusal_is_honest(workspace,kind):
    from test_branch_health_latest import LatestGithub
    task = reference(workspace); save_no_ci(workspace,task); github = LatestGithub(); github.runs = []
    calls = []
    def query(endpoint):
        calls.append(endpoint)
        assert '/check-runs?' not in endpoint and '/statuses?' not in endpoint
        if kind == 'actions-unavailable' and '/actions/workflows/2/runs?' in endpoint: raise ValueError('HTTP403 is not no-CI proof')
        return github(endpoint)
    result = health.observe(workspace,provider=Provider(query),now=NOW)
    assert any('/actions/workflows/2/runs?' in endpoint for endpoint in calls)
    assert not any('/actions/runs?' in endpoint for endpoint in calls)
    if kind == 'actions-unavailable':
        assert result['summary']['notConfigured'] == 0 and result['summary']['unavailable'] > 0
    else:
        assert result['summary']['notConfigured'] == 1 and result['summary']['activeRepositories'] == 0


@pytest.mark.parametrize('head,unavailable', [({'id':9,'full_name':'foreign/fork'},False),
    ({'id':1,'full_name':'foreign/fork'},True),({'id':9,'full_name':REPO},True)])
def test_no_ci_requires_positive_consistent_head_identity(workspace,head,unavailable):
    task = reference(workspace); save_no_ci(workspace,task); github = Github()
    github.runs[0]['head_repository'] = head
    result = observe(workspace,github)
    assert (result['summary']['unavailable'] > 0) == unavailable
    assert result['summary']['notConfigured'] == (0 if unavailable else 1)


def test_no_execution_is_not_inferred_no_ci_or_passed(workspace):
    reference(workspace,state='❌ Cancelled',closed='2026-11-02T20:00:01Z'); github = Github(); github.runs = []
    result = observe(workspace,github)
    assert result['repositories'][0]['eligibility']['state'] == 'active'
    assert result['summary']['activeRepositories'] == result['summary']['branches'] == result['summary']['notConfigured'] == 0
