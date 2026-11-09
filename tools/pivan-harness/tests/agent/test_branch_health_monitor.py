"""T1678 persistent definition metadata and strict current facts, not job-proof caching."""
import copy
import json

import pytest
from test_branch_health import Github, NOW, REPO, SHA, enroll, row, workspace
from test_branch_health_reuse import terminal
import branch_health as health
from branch_health_provider import Provider
from branch_health_store import Store


def check(root, github, now=NOW, **kwargs):
    return health.observe(root, provider=Provider(github), now=now, **kwargs)


def test_warm_new_provider_reuses_definitions_only_and_freshens_current_manifest(workspace):
    enroll(workspace); github = terminal(Github()); first = check(workspace, github)
    before = copy.deepcopy(Store(workspace).load()['repositories'][REPO]['monitorMetadata'])
    github.calls.clear(); second = check(workspace, github, '2026-11-05T20:03:00Z')
    assert row(first)['state'] == row(second)['state'] == 'passed'
    assert row(second)['checkedAt'] != row(first)['checkedAt']
    assert len(github.calls) == 1 and '/actions/workflows/2/runs?' in github.calls[0]
    assert Store(workspace).load()['repositories'][REPO]['monitorMetadata'] == before  # Reads do not renew TTL.
    assert 'monitorMetadata' not in json.dumps(second) and 'latestResults' not in json.dumps(second)


@pytest.mark.parametrize('invalidate', ['expiry','rollback','explicit','schema','legacy-schema','size','identity','eligibility','integrity'])
def test_invalid_cache_refreshes_without_resetting_original_evidence(workspace, invalidate):
    enroll(workspace); github = terminal(Github()); first = check(workspace, github)
    original = copy.deepcopy(Store(workspace).load()['repositories'][REPO]['branches'])
    now = '2026-11-05T20:03:00Z'
    if invalidate == 'expiry': now = '2026-11-05T20:30:00Z'
    elif invalidate == 'rollback': now = '2026-11-05T19:59:59Z'
    elif invalidate != 'explicit':
        def corrupt(value):
            repo = value['repositories'][REPO]; cache = repo['monitorMetadata']
            if invalidate == 'schema': cache['schemaVersion'] = 99
            elif invalidate == 'legacy-schema': cache['schemaVersion'] = 1
            elif invalidate == 'size': cache['junk'] = 'x'*(256*1024)
            elif invalidate == 'identity': cache['providerId'] = 44
            elif invalidate == 'integrity': cache['workflows']['2']['name'] = 'unverified name'
            else: repo['eligibility']['state'] = 'inactive'
        Store(workspace).update(corrupt)
    github.calls.clear(); result = check(workspace, github, now, refresh_metadata=invalidate == 'explicit')
    assert row(result)['state'] == 'passed' and row(result)['revision'] == row(first)['revision']
    assert f'repos/{REPO}' in github.calls and any('/branches?' in call for call in github.calls)
    assert Store(workspace).load()['repositories'][REPO]['branches'] == original
    assert not any('/jobs?' in call or '/rules/' in call for call in github.calls)


def test_same_run_attempt_and_pending_replace_debt_but_refusal_keeps_check_time(workspace):
    enroll(workspace); github = terminal(Github()); check(workspace, github)
    github.runs[0].update(run_attempt=2, conclusion='failure'); failed = check(workspace, github)
    assert row(failed)['failures']['workflow:2']['attempt'] == 2
    github.runs[0].update(run_attempt=3, conclusion=None, status='in_progress'); pending = check(workspace, github)
    assert row(pending)['state'] == 'pending' and not row(pending)['failures'] and not row(pending)['recoveryPending']
    github.error = 'synthetic HTTP403'; refused = check(workspace, github, '2026-11-05T20:03:00Z')
    assert row(refused)['state'] == 'unavailable' and row(refused)['checkedAt'] == row(pending)['checkedAt']
    github.error = None; github.runs[0].update(conclusion='success', status='completed')
    passed = check(workspace, github, '2026-11-05T20:04:00Z')
    assert row(passed)['state'] == 'passed' and row(passed)['history'] == []


def test_pending_finite_context_never_triggers_automatic_fresh_full_reader(workspace):
    enroll(workspace); github = terminal(Github()); check(workspace, github)
    Store(workspace).update(lambda value: health.enroll(value, REPO, {'taskPath': str(workspace/'epics/E0001-test/T0001-reference'),
        'base':'main', 'revision':SHA, 'kind':'requested-revision'}))
    before = copy.deepcopy(Store(workspace).load()['tasks']); github.calls.clear(); check(workspace, github)
    assert Store(workspace).load()['tasks'] == before
    assert len(github.calls) == 1 and '/runs?' in github.calls[0]


def test_identity_contradiction_invalidates_metadata_without_advancing_check(workspace):
    enroll(workspace); github = terminal(Github()); first = check(workspace, github)
    github.runs[0]['repository']['id'] = 99
    result = check(workspace, github, '2026-11-05T20:03:00Z')
    assert row(result)['state'] == 'unavailable' and row(result)['checkedAt'] == row(first)['checkedAt']
    assert 'monitorMetadata' not in Store(workspace).load()['repositories'][REPO]


@pytest.mark.parametrize('damage', ['revision','workflow','ref','attempt','url','empty','duplicate-key'])
def test_private_current_map_rejects_forged_or_contradictory_rows_without_writing(workspace, damage):
    enroll(workspace); github = terminal(Github()); check(workspace, github)
    store = Store(workspace); before = store.load()
    def corrupt(value):
        rows = value['repositories'][REPO]['latestResults']['rows']; entry = next(iter(rows.values())); item = entry['row']['outcomes']['workflow:2']
        if damage == 'revision': item['revision'] = 'b'*40
        elif damage == 'workflow': entry['row']['context']['workflowId'] = 3
        elif damage == 'ref': entry['row']['context']['ref'] = 'foreign'
        elif damage == 'attempt': item['attempt'] = 0
        elif damage == 'url': item['url'] = 'https://github.com/foreign/repo/actions/runs/10'
        elif damage == 'empty': entry['row']['outcomes'] = {}
        else: rows['another-key'] = copy.deepcopy(entry)
    with pytest.raises(ValueError): store.update(corrupt)
    assert store.load() == before


def test_fresh_manifest_overwrites_private_display_mutation_not_job_proof(workspace):
    enroll(workspace); github = terminal(Github()); check(workspace, github)
    def corrupt(value):
        next(iter(value['repositories'][REPO]['latestResults']['rows'].values()))['row']['outcomes']['workflow:2']['name'] = 'poisoned'
    Store(workspace).update(corrupt); github.calls.clear(); result = check(workspace, github)
    assert row(result)['outcomes']['workflow:2']['name'] == 'workflow 2'
    assert not any('/jobs?' in call for call in github.calls)


def test_normal_monitor_does_not_discover_required_rules_even_after_metadata_expiry(workspace):
    enroll(workspace); github = terminal(Github()); check(workspace, github)
    def refused_rules(endpoint):
        if '/rules/' in endpoint: pytest.fail('Actions-only reporting must not reconstruct required rules')
        return github(endpoint)
    assert row(check(workspace, refused_rules, '2026-11-05T20:30:00Z'))['state'] == 'passed'


def test_oversize_inventory_refuses_honestly_without_truncation_or_full_audit_fallback(workspace):
    enroll(workspace); github = terminal(Github()); github.branches.update({f'z-{n:02d}':SHA for n in range(64)})
    result = check(workspace, github)
    assert result['summary']['unavailable'] > 0
    assert 'capacity' in result['repositories'][0]['error']
    assert 'monitorMetadata' not in Store(workspace).load()['repositories'][REPO]
    assert not any('/jobs?' in call or '/compare/' in call or 'created=' in call for call in github.calls)
