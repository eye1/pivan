"""Monitoring reuse is private; fresh finite/Repair/merge readers never borrow it."""
import pytest

from test_branch_health import Github, NOW, REPO, SHA, enroll, row, workspace
from test_branch_health_reuse import terminal
import branch_health as health
from branch_health_provider import Provider
from branch_health_store import Store


def check(root, github, now=NOW, **kwargs):
    return health.observe(root, provider=Provider(github), now=now, **kwargs)


def test_warm_new_provider_skips_scope_and_unchanged_detail_but_keeps_discovery(workspace):
    enroll(workspace)
    github = terminal(Github())
    first = check(workspace, github)
    github.calls.clear()
    second = check(workspace, github, '2026-11-05T20:03:00Z')
    assert row(first)['state'] == row(second)['state'] == 'passed'
    assert row(second)['checkedAt'] != row(first)['checkedAt']
    assert not any(call == f'repos/{REPO}' or '/branches?' in call or '/rules/' in call
                   or '/actions/workflows/' in call and '/runs?' not in call
                   or '/actions/runs/10' in call for call in github.calls)
    assert any('/actions/runs?' in call for call in github.calls)
    assert 'monitorMetadata' not in second['repositories'][0]
    assert Store(workspace).load()['repositories'][REPO]['monitorMetadata']


@pytest.mark.parametrize('invalidate', ['expiry', 'rollback', 'explicit', 'schema', 'size', 'identity', 'eligibility'])
def test_invalid_cache_is_refresh_not_evidence_reset(workspace, invalidate):
    enroll(workspace)
    github = terminal(Github())
    first = check(workspace, github)
    now = '2026-11-05T20:03:00Z'
    if invalidate == 'expiry':
        now = '2026-11-05T20:30:00Z'
    elif invalidate == 'rollback':
        now = '2026-11-05T19:59:59Z'
    elif invalidate not in {'explicit'}:
        def corrupt(value):
            repo = value['repositories'][REPO]
            cache = repo['monitorMetadata']
            if invalidate == 'schema':
                cache['schemaVersion'] = 99
            elif invalidate == 'size':
                cache['junk'] = 'x' * (256 * 1024)
            elif invalidate == 'identity':
                cache['providerId'] = 44
            else:
                repo['eligibility']['state'] = 'inactive'
        Store(workspace).update(corrupt)
    github.calls.clear()
    result = check(workspace, github, now, refresh_metadata=invalidate == 'explicit')
    assert row(result)['state'] == 'passed'
    assert f'repos/{REPO}' in github.calls
    assert any('/branches?' in call for call in github.calls)
    assert row(first)['revision'] == row(result)['revision']


def test_same_sha_attempt_new_failure_pending_refusal_ordered_recovery(workspace):
    enroll(workspace)
    github = terminal(Github())
    check(workspace, github)
    github.runs[0].update(run_attempt=2, conclusion='failure', updated_at='2026-11-05T19:06:00Z')
    failed = check(workspace, github)
    assert row(failed)['failures']['workflow:2']['attempt'] == 2
    github.calls.clear()
    repeated = check(workspace, github)
    assert row(repeated)['failures'] == row(failed)['failures']
    assert not any('/jobs?' in call for call in github.calls)
    github.runs[0].update(run_attempt=3, conclusion=None, status='in_progress', updated_at='2026-11-05T19:07:00Z')
    pending = check(workspace, github)
    assert row(pending)['recoveryPending']
    github.error = 'synthetic HTTP403'
    refused = check(workspace, github, '2026-11-05T20:03:00Z')
    assert row(refused)['state'] == 'unavailable'
    assert row(refused)['checkedAt'] == row(pending)['checkedAt']
    github.error = None
    github.runs[0].update(conclusion='success', status='completed', updated_at='2026-11-05T19:08:00Z')
    passed = check(workspace, github)
    assert row(passed)['state'] == 'passed' and not row(passed)['failures']
    assert any(item['state'] == 'failed' for item in row(passed)['history'])


def test_finite_result_uses_independent_fresh_scope_and_jobs(workspace):
    enroll(workspace)
    github = terminal(Github())
    check(workspace, github)
    Store(workspace).update(lambda value: health.enroll(value, REPO, {
        'taskPath': str(workspace / 'epics/E0001-test/T0001-reference'), 'base': 'main',
        'revision': SHA, 'kind': 'requested-revision'}))
    github.calls.clear()
    result = check(workspace, github)
    assert result['tasks'][0]['result']['state'] == 'passed'
    assert f'repos/{REPO}' in github.calls
    assert any('/branches?' in call for call in github.calls)
    assert any('/jobs?' in call for call in github.calls)
    assert any('/rules/' in call for call in github.calls)


def test_changed_monitor_identity_refuses_and_refreshes_next_opportunity(workspace):
    enroll(workspace)
    github = terminal(Github())
    first = check(workspace, github)
    github.runs[0]['repository']['id'] = 99
    result = check(workspace, github, '2026-11-05T20:03:00Z')
    assert row(result)['state'] == 'unavailable'
    assert row(result)['checkedAt'] == row(first)['checkedAt']
    assert 'monitorMetadata' not in Store(workspace).load()['repositories'][REPO]


def test_cache_proof_cannot_reuse_mutated_outcomes(workspace):
    enroll(workspace)
    github = terminal(Github())
    check(workspace, github)
    def mutate(value):
        value['repositories'][REPO]['branches']['main']['outcomes']['workflow:2']['checks'][0]['name'] = 'poisoned'
    Store(workspace).update(mutate)
    github.calls.clear()
    result = check(workspace, github)
    assert row(result)['outcomes']['workflow:2']['checks'][0]['name'] == 'tests'
    assert any('/jobs?' in call for call in github.calls)


def test_undetectable_rules_change_has_bounded_lag_then_fresh_missing_proof(workspace):
    enroll(workspace)
    github = terminal(Github())
    check(workspace, github)
    def changed(endpoint):
        if '/rules/branches/' in endpoint:
            github.calls.append(endpoint)
            return [{'type': 'required_status_checks', 'parameters': {'required_status_checks': [
                {'context': 'new completion', 'integration_id': 15368}]}}]
        return github(endpoint)
    github.calls.clear()
    warm = check(workspace, changed, '2026-11-05T20:29:59Z')
    assert row(warm)['state'] == 'passed'
    assert not any('/rules/' in call for call in github.calls)
    expired = check(workspace, changed, '2026-11-05T20:30:00Z')
    assert row(expired)['state'] == 'unavailable'
    assert any('/rules/' in call for call in github.calls)
    assert row(expired)['outcomes']['required:new completion:15368']['state'] == 'unavailable'


def test_failed_discovery_cannot_leave_unvisited_event_context_fresh_passed(workspace):
    enroll(workspace)
    github = terminal(Github())
    from test_branch_health_selection import event
    github.runs.append(dict(event(), updated_at='2026-11-05T19:05:00Z'))
    first = check(workspace, github)
    old = next(iter(first['repositories'][0]['contexts'].values()))['checkedAt']
    github.error = 'synthetic HTTP403'
    failed = check(workspace, github, '2026-11-05T20:03:00Z')
    scoped = next(iter(failed['repositories'][0]['contexts'].values()))
    assert scoped['state'] == 'unavailable' and scoped['checkedAt'] == old
    assert scoped['attemptedAt'] == '2026-11-05T20:03:00Z'


@pytest.mark.parametrize('damage', [None, 'identity', 'producer', 'ref', 'event'])
def test_known_old_created_higher_attempt_behind_flood_is_rebound(workspace, damage):
    enroll(workspace)
    github = terminal(Github())
    from test_branch_health_selection import event
    old = dict(event(conclusion='failure', created='2026-10-01T00:00:00Z'), updated_at='2026-11-05T19:05:00Z')
    github.runs.append(old)
    first = check(workspace, github)
    assert first['summary']['attention'] == 1
    old.update(run_attempt=2, status='in_progress', conclusion=None, updated_at='2026-11-05T19:06:00Z')
    def flooded(endpoint):
        if '/actions/runs?' in endpoint and 'event=schedule' in endpoint and 'created=' in endpoint:
            return {'total_count': 0, 'workflow_runs': []}
        if '/actions/workflows/2/runs?' in endpoint and 'event=schedule' in endpoint:
            rows = [dict(old, id=1000+n, workflow_id=2, status='completed', conclusion='success',
                         created_at=f'2026-09-{1+n//24:02d}T{n%24:02d}:00:00Z', updated_at=f'2026-09-{1+n//24:02d}T{n%24:02d}:01:00Z',
                         html_url=f'https://github.com/{REPO}/actions/runs/{1000+n}') for n in range(100)]
            return {'total_count': 101, 'workflow_runs': rows}
        result = github(endpoint)
        if endpoint.endswith('/actions/runs/20') and damage:
            result[{'identity': 'id', 'producer': 'workflow_id', 'ref': 'head_branch', 'event': 'event'}[damage]] = {
                'identity': 99, 'producer': 99, 'ref': 'foreign', 'event': 'push'}[damage]
        return result
    second = check(workspace, flooded)
    scoped = next(item for item in second['repositories'][0]['contexts'].values() if item['context']['workflowId'] == 2)
    if damage:
        assert scoped['state'] == 'unavailable' and scoped['failures']
        assert scoped['checkedAt'] == next(iter(first['repositories'][0]['contexts'].values()))['checkedAt']
        assert 'another identity/scope' in second['repositories'][0]['eventError']
    else:
        assert scoped['recoveryPending'] and scoped['outcomes']['workflow:2']['attempt'] == 2
    assert any(call.endswith('/actions/runs/20') for call in github.calls)
    assert 'incomplete' in second['repositories'][0]['eventError']


def test_initial_tip_batch_is_consumed_once_final_tip_must_be_fresh(workspace):
    enroll(workspace)
    github = terminal(Github())
    groups = []
    def batch(endpoints):
        groups.append(endpoints)
        return {endpoint: github(endpoint) for endpoint in endpoints}
    result = health.observe(workspace, provider=Provider(github, batch_query=batch), now=NOW)
    assert row(result)['state'] == 'passed'
    assert any(group == [f'repos/{REPO}/branches/main'] for group in groups)
    assert github.calls.count(f'repos/{REPO}/branches/main') == 2


def test_cache_capacity_never_truncates_real_protected_scope(workspace):
    enroll(workspace)
    github = terminal(Github())
    github.branches.update({f'z-{number:02d}': SHA for number in range(64)})
    result = check(workspace, github)
    assert len(result['repositories'][0]['branches']) == 65
    assert row(result)['state'] == 'passed'
    assert 'monitorMetadata' not in Store(workspace).load()['repositories'][REPO]


def test_schema_valid_metadata_corruption_is_an_integrity_miss(workspace):
    enroll(workspace)
    github = terminal(Github())
    check(workspace, github)
    def corrupt(value):
        value['repositories'][REPO]['monitorMetadata']['refs']['main']['requirements'] = [['unproven', 15368]]
    Store(workspace).update(corrupt)
    github.calls.clear()
    result = check(workspace, github)
    assert row(result)['state'] == 'passed'
    assert f'repos/{REPO}' in github.calls
    assert 'required:unproven:15368' not in row(result)['outcomes']
