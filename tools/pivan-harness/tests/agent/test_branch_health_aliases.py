"""Provider-bound canonical enrollment without task rewrites or lost negatives."""
import json

import pytest
import branch_health as health
from branch_health_provider import Provider
from branch_health_store import Store
from test_branch_health import Github, NOW, REPO, SHA, enroll, observe, reference, row, run, workspace


def test_archival_aliases_coalesce_before_branch_reads_and_keep_stable_task_context(workspace):
    alias = 'example/old'
    association = {'taskPath': 'epics/E0001-test/T0001-test', 'pr': 1,
                   'prUrl': f'https://github.com/{alias}/pull/1', 'base': 'main', 'kind': 'delivery'}
    reference(workspace, alias, 2)
    receipt = health.register(workspace, alias, association)
    enroll(workspace)
    github = Github()
    def query(endpoint):
        if endpoint == f'repos/{alias}':
            return {'id': 1, 'full_name': REPO}
        assert not endpoint.startswith(f'repos/{alias}/')
        return github(endpoint)
    result = health.observe(workspace, provider=Provider(query), now=NOW)
    assert len(result['repositories']) == 1 and result['summary']['branches'] == 1
    assert result['repositories'][0]['repository'] == REPO and result['repositories'][0]['aliases'] == [alias]
    assert sum('/branches?' in endpoint for endpoint in github.calls) == 2  # Monitoring plus independent finite proof.
    assert result['tasks'][0]['result']['relation'] == 'exact'
    canonical = health.register(workspace, REPO, {**association, 'prUrl': f'https://github.com/{REPO}/pull/1'})
    assert canonical['associationId'] == receipt['associationId'] and not canonical['changed']
    assert health.register(workspace, alias, association)['repository'] == REPO
    before = Store(workspace).load()
    with pytest.raises(ValueError, match='PR URL does not match'):
        health.register(workspace, REPO, {**association, 'prUrl': 'https://github.com/foreign/repo/pull/1'})
    assert Store(workspace).load() == before


def renamed_query(github, name, provider_id=1):
    def query(endpoint):
        if endpoint in {f'repos/{REPO}', f'repos/{name}'}:
            return {'id': provider_id, 'full_name': name}
        assert endpoint.startswith(f'repos/{name}/')
        raw = github(endpoint.replace(f'repos/{name}/', f'repos/{REPO}/', 1))
        return json.loads(json.dumps(raw).replace(REPO, name))
    return query


def test_proven_same_entity_rename_retains_failure_pending_then_recovers(workspace):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion='failure')]
    failed = row(observe(workspace, github))['failures']
    name = 'example/renamed'
    github.runs = [run(conclusion=None, attempt=2)]
    result = health.observe(workspace, provider=Provider(renamed_query(github, name)), now=NOW, refresh_metadata=True)
    assert result['repositories'][0]['repository'] == name
    assert row(result)['failures'] == failed and row(result)['recoveryPending']
    github.runs = [run(attempt=2)]
    recovered = health.observe(workspace, provider=Provider(renamed_query(github, name)), now=NOW)
    assert row(recovered)['state'] == 'passed' and not row(recovered)['failures']
    assert row(recovered)['history'][0]['url'] == next(iter(failed.values()))['url']


def test_protection_refusal_after_proven_rename_returns_retained_canonical_failure(workspace):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion='failure')]
    failed = row(observe(workspace, github))['failures']
    name = 'example/renamed'
    renamed = renamed_query(github, name)
    def refused(endpoint):
        if '/branches?' in endpoint:
            raise ValueError('HTTP 403 protection discovery refused')
        return renamed(endpoint)
    result = health.observe(workspace, provider=Provider(refused), now=NOW, refresh_metadata=True)
    assert result['repositories'][0]['repository'] == name
    assert result['summary']['attention'] == 1 and result['summary']['unavailable'] > 0
    assert row(result)['failures'] == failed and not row(result).get('detached')
    assert row(result)['state'] == 'unavailable'


def test_replaced_numeric_identity_never_moves_or_discards_known_failure(workspace):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion='failure')]
    failed = row(observe(workspace, github))['failures']
    result = health.observe(workspace, provider=Provider(renamed_query(github, 'example/renamed', 2)), now=NOW, refresh_metadata=True)
    assert result['repositories'][0]['repository'] == REPO
    assert row(result)['state'] == 'unavailable' and row(result)['failures'] == failed


def test_independent_observed_alias_contexts_refuse_lossy_merge(workspace):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion='failure')]
    observe(workspace, github)
    store = Store(workspace)
    original = store.load()
    def duplicate(value):
        health.enroll(value, 'example/other')
        other = value['repositories']['example/other']
        other['providerId'] = 1
        other['branches'] = json.loads(json.dumps(value['repositories'][REPO]['branches']))
        other['branches']['main']['repository'] = 'example/other'
    store.update(duplicate)
    current = store.load()
    try:
        health.canonical_enrollment(current, REPO, (1, 'example/other'))
    except ValueError as error:
        assert 'independent observed contexts' in str(error)
    else:
        raise AssertionError('lossy alias collapse accepted')
    assert current['repositories'][REPO] == original['repositories'][REPO]
    assert len(current['repositories']) == 2
