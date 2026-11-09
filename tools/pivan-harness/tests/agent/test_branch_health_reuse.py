"""T1678 fresh latest manifests replace normal job-proof reuse, not fresh safety.

The old normal-monitor job-detail/cache assertions were prospectively retired by
T1678's explicit plan. Preserve the full-reader story separately below.
"""
import copy

import pytest
from test_branch_health import Github, NOW, Provider, SHA, enroll, observe, row, run, workspace


def terminal(github):
    for item in github.runs:
        item['updated_at'] = '2026-11-05T19:05:00Z'
    return github


def test_source_fixture_independent_full_reader_keeps_attempt_and_inclusion_proof(tmp_path, monkeypatch):
    import importlib.util
    from pathlib import Path
    import branch_health as health
    path = Path(__file__).parents[1] / 'fixtures/protected_branch_native.py'
    spec = importlib.util.spec_from_file_location('reuse_fixture', path)
    fixture = importlib.util.module_from_spec(spec); spec.loader.exec_module(fixture)
    root = tmp_path / 'fixture'; root.mkdir()
    monkeypatch.setenv('PIVAN_WORKSPACE_ROOT', str(root))
    fixture.setup(root, current_report=True)
    def check(branch, previous, scenario='healthy'):
        provider = Provider(fixture.Github(scenario, True, True, True))
        observed = provider.observe(fixture.REPOSITORY, branch, previous, NOW)
        return health.branch_result(fixture.REPOSITORY, branch, previous, observed, provider, NOW)
    current = check('main', {})
    assert current['state'] == 'passed' and len(current['outcomes']) == 7
    (root / 'provider-main-state').write_text('rerun')
    current = check('main', current)
    assert current['outcomes']['workflow:2']['attempt'] == 2
    (root / 'provider-main-state').write_text('new-run')
    current = check('main', current)
    assert current['outcomes']['workflow:2']['runId'] == 42084929394
    failed = check('release/foo', {}, 'failure')
    pending = check('release/foo', failed, 'recovery-pending')
    assert pending['recoveryPending'] and pending['failures']
    passed = check('release/foo', pending, 'recovery-passed')
    assert passed['state'] == 'passed' and not passed['failures']
    assert any(item['state'] == 'failed' for item in passed['history'])


def test_old_latest_execution_is_freshly_observed_across_new_providers(workspace):
    enroll(workspace); github = terminal(Github())
    github.runs[0]['created_at'] = '2026-08-17T13:51:48Z'
    first = observe(workspace, github)
    for now in ('2026-11-05T20:01:00Z', '2026-11-05T20:02:00Z'):
        github.calls.clear()
        second = observe(workspace, github, now)
        assert row(second)['state'] == 'passed' and row(second)['checkedAt'] == now
        assert row(first)['checkedAt'] != now
        assert len(github.calls) == 1 and '/actions/workflows/2/runs?' in github.calls[0]
        assert not any('created=' in call or '/jobs?' in call or '/compare/' in call for call in github.calls)


def test_new_same_sha_other_trigger_replaces_current_verdict_without_details(workspace):
    enroll(workspace); github = terminal(Github())
    observe(workspace, github)
    github.runs.append(dict(run(number=21, conclusion='failure', created='2026-11-05T19:10:00Z'), event='schedule'))
    github.calls.clear(); failed = observe(workspace, github)
    assert failed['summary']['attention'] == 1 and row(failed)['state'] == 'failed'
    assert len(failed['repositories'][0]['contexts']) == 1
    assert not any('/jobs?' in call or '/actions/runs/21' in call for call in github.calls)


@pytest.mark.parametrize('change,expected', [('updated','passed'), ('missing-update','unavailable'),
    ('invalid-update','unavailable'), ('future-update','unavailable'), ('before-creation','unavailable'),
    ('attempt','passed'), ('pending','pending'), ('failure','failed'), ('path','unavailable'), ('revision','unavailable')])
def test_changed_manifest_is_current_or_honest_refusal_never_job_audit(workspace, change, expected):
    enroll(workspace); github = terminal(Github()); first = observe(workspace, github)
    item = github.runs[0]
    if change == 'updated': item['updated_at'] = '2026-11-05T19:06:00Z'
    elif change == 'missing-update': item.pop('updated_at')
    elif change == 'invalid-update': item['updated_at'] = 'unknown'
    elif change == 'future-update': item['updated_at'] = '2099-11-05T19:06:00Z'
    elif change == 'before-creation': item['updated_at'] = '2020-11-05T19:06:00Z'
    elif change == 'attempt': item['run_attempt'] += 1
    elif change in {'pending','failure'}: item.update(run_attempt=2, status='in_progress' if change == 'pending' else 'completed', conclusion=None if change == 'pending' else 'failure')
    elif change == 'path': item['path'] = '.github/workflows/replaced.yml'
    elif change == 'revision': item['head_sha'] = 'b'*40
    github.calls.clear(); result = observe(workspace, github, '2026-11-05T20:02:00Z')
    assert row(result)['state'] == expected
    assert not any('/jobs?' in call or '/compare/' in call for call in github.calls)
    if expected == 'unavailable': assert row(result)['checkedAt'] == row(first)['checkedAt']


def test_manifest_refusal_retains_last_successful_check_time(workspace):
    import branch_health as health
    enroll(workspace); github = terminal(Github()); first = observe(workspace, github)
    def refused(endpoint):
        if '/runs?' in endpoint: raise ValueError('synthetic HTTP403 on current manifest')
        return github(endpoint)
    result = health.observe(workspace, provider=Provider(refused), now='2026-11-05T20:02:00Z')
    assert row(result)['state'] == 'unavailable' and row(result)['checkedAt'] == row(first)['checkedAt']


def test_independent_workflow_reader_still_reacquires_jobs_and_is_deep_copied(workspace):
    github = terminal(Github()); provider = Provider(github)
    old = provider.workflow('example/source', 'main', SHA, github.runs[0]); saved = copy.deepcopy(old)
    github.calls.clear()
    fresh = provider.fresh_reader().workflow('example/source', 'main', SHA, github.runs[0], previous=old, cold=False)
    fresh['checks'][0]['name'] = 'mutated'
    assert old == saved
    assert any('/jobs?' in call for call in github.calls)
