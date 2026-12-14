import copy
import json
from pathlib import Path

import pytest

import ci_wait
from ci_wait_policy import BudgetExpired
import repo_ci_expectations as setup
import required_hosted_checks as gate
from saved_ci_fixtures import record, catalog, workspace
from test_required_hosted_checks import Provider, PR, HEAD
from test_task_ci_wait import cli
from test_rh_task_pr_merge import Fixture, SCRIPT
from harness_kit import git, load_module, pinned_cli_driver, recorded_calls, run as run_process, write_repo_catalog
import task_pr_merge_io as merge_io


# The CLI's own `--max-seconds` is the product bound. This is only a hang guard for the
# subprocess: every observation spawns ~10 Git reads, so a contended runner needs headroom.
HANG_GUARD_SECONDS = 60


def commit(task, value):
    write_repo_catalog(task.parent, json.loads(catalog(value)))
    root = task.parents[2]
    for args in (('add', '.'), ('commit', '--allow-empty', '-m', 'reviewed explicit setup')):
        git(root, *args)


@pytest.mark.parametrize('hosted', [True, False])
def test_parse_explicit_yes_no_and_provenance(hosted):
    value = record(hosted=hosted, checks=[dict(context='CI', appId=15368)] if hosted else [])
    assert setup.parse(catalog(value), 'EXAMPLE/fixture', 'main') == value
    legacy = {**value, 'acquiredAt': '2026-01-01T00:00:00Z', 'source': 'legacy', 'limitations': ''}
    with pytest.raises(RuntimeError, match='unsupported CI setup schema'):
        setup.parse(catalog(legacy).replace('"schemaVersion": 2', '"schemaVersion": 1'), 'example/fixture', 'main')


@pytest.mark.parametrize('hosted', [True, False])
def test_compact_record_and_evidence(hosted):
    value = record(hosted=hosted, checks=[dict(context='Required CI', appId=15368)] if hosted else [])
    value = {key: value[key] for key in ('repository', 'base', 'hostedCi', 'checks', 'origin')}
    text = catalog(value)
    assert setup.parse(text, 'example/fixture', 'main') == value
    provider = Provider('success' if hosted else 'empty', workflow=hosted)
    if not hosted:
        provider.checks = []
    result = gate.evaluate(provider.query, provider.repository, provider.pr, value)
    assert result['state'] == 'success', result
    assert result['setup'] == {'origin': value['origin']}
    with pytest.raises(RuntimeError):
        setup.parse(text.replace('"origin":', '"source": "extra", "origin":'), 'example/fixture', 'main')


@pytest.mark.parametrize('fault', ['missing', 'duplicate-block', 'duplicate-record', 'duplicate-key', 'unknown-field',
    'wrong-repo', 'wrong-base', 'implicit-no', 'empty-yes', 'checks-no', 'false-string', 'bad-time', 'unbound',
    'bool-producer', 'duplicate-context', 'unknown-version', 'malformed-json', 'oversized'])
def test_invalid_setup_refuses(fault):
    value = record()
    if fault == 'unknown-field': value['ttl'] = 60
    if fault == 'implicit-no': value.pop('hostedCi')
    if fault == 'empty-yes': value['checks'] = []
    if fault == 'checks-no': value['hostedCi'] = False
    if fault == 'false-string': value['hostedCi'] = 'false'
    if fault == 'bad-time': value['acquiredAt'] = '2026-11-05'
    if fault == 'unbound': value['checks'][0]['appId'] = None
    if fault == 'bool-producer': value['checks'][0]['appId'] = True
    if fault == 'duplicate-context': value['checks'] *= 2
    text = catalog(value)
    if fault == 'missing': text = '# no setup\n'
    if fault == 'duplicate-block': text += text
    if fault == 'duplicate-record': text = text.replace('"repositories": [', '"repositories": [' + json.dumps(value) + ',')
    if fault == 'duplicate-key': text = text.replace('"schemaVersion": 2', '"schemaVersion": 2, "schemaVersion": 2')
    if fault == 'unknown-version': text = text.replace('"schemaVersion": 2', '"schemaVersion": 3')
    if fault == 'malformed-json': text = text.replace('"schemaVersion"', 'schemaVersion')
    if fault == 'oversized': text += 'x' * setup.LIMIT
    with pytest.raises((RuntimeError, ValueError)):
        setup.parse(text, 'other/repo' if fault == 'wrong-repo' else 'example/fixture',
                    'develop' if fault == 'wrong-base' else 'main')


@pytest.mark.parametrize('fault', ['dirty', 'feature-primary', 'feature-worktree', 'outside-task', 'symlink-catalog', 'changed'])
def test_primary_catalog_trust_and_rebinding(tmp_path, monkeypatch, fault):
    task = workspace(tmp_path / 'workspace')
    root = task.parents[2]
    monkeypatch.setenv('PIVAN_WORKSPACE_ROOT', str(root))
    snapshot = setup.load(str(task), 'example/fixture', 'main')
    path = task.parent / 'repos.json'
    if fault == 'dirty': path.write_text(catalog(record(hosted=False, checks=[])))
    if fault == 'feature-primary': git(root, 'switch', '-c', 'feature')
    if fault == 'feature-worktree':
        feature = tmp_path / 'feature'
        git(root, 'worktree', 'add', '-b', 'feature', str(feature))
        monkeypatch.setenv('PIVAN_WORKSPACE_ROOT', str(feature))
        task = feature / task.relative_to(root)
    if fault == 'outside-task': task = tmp_path
    if fault == 'symlink-catalog':
        saved = tmp_path / 'external'
        path.rename(saved)
        path.symlink_to(saved)
    if fault == 'changed': commit(task, record(hosted=False, checks=[]))
    with pytest.raises(RuntimeError):
        if fault == 'changed': snapshot.recheck()
        else: setup.load(str(task), 'example/fixture', 'main')


def test_protected_repair_exact_binding(tmp_path, monkeypatch):
    import remote_ci_protected_repair as repair
    task = workspace(tmp_path / 'workspace')
    root = task.parents[2]
    epic = task.parent
    (epic / 'epic.md').write_text('**Status:** 🟡 In progress\n')
    commit(task, record())
    monkeypatch.setattr(repair, 'declared_clones', lambda *_: [('fixture', root)])
    result = repair.bind_epic(root, str(epic), 'example/fixture', 'main')
    assert result['hostedCi'] and result['baseBranch'] == 'main'
    with pytest.raises(RuntimeError, match='absent'):
        repair.bind_epic(root, str(epic), 'example/fixture', 'other')


def test_missing_context_does_not_read_provider_or_scan(monkeypatch):
    monkeypatch.delenv('PIVAN_WORKSPACE_ROOT', raising=False)
    with pytest.raises(RuntimeError, match='admitted selected workspace'):
        setup.load(None, 'example/fixture', 'main')
    provider = Provider()
    result = gate.evaluate(provider.query, provider.repository, provider.pr)
    assert result['state'] == 'unknown' and provider.calls == []


@pytest.mark.parametrize('mode,state', [('success', 'success'), ('missing', 'pending'), ('failure', 'failed'),
    ('wrong-app', 'unknown'), ('stale', 'unknown'), ('skipped', 'failed'), ('neutral', 'failed')])
def test_saved_setup_ignores_inaccessible_config_but_reads_live_results(mode, state):
    provider = Provider(mode, workflow=True)
    def transform(endpoint, raw):
        assert '/branches/' not in endpoint and '/protection' not in endpoint
        return raw
    provider.transform = transform
    result = provider.observe()
    assert result['state'] == state, result
    assert any('/check-runs?' in call for call in provider.calls)
    assert not any('/branches/' in call for call in provider.calls)


def test_explicit_acquisition_only_and_unavailable_configuration():
    provider = Provider(workflow=True)
    value = setup.discover(provider.query, provider.repository, 'main')
    assert value['origin'] == 'provider-discovered' and value['checks'] == [dict(context='Required CI', appId=15368)]
    config_calls = len(provider.calls)
    assert config_calls == 3
    for _ in range(2):
        assert gate.evaluate(provider.query, provider.repository, provider.pr, value)['state'] == 'success'
    assert sum('/branches/' in call for call in provider.calls) == config_calls
    for reason in ('HTTP 403 plan restriction', 'HTTP 403 auth', 'network unavailable'):
        def unavailable(_): raise RuntimeError(reason)
        with pytest.raises(RuntimeError, match=reason): setup.discover(unavailable, provider.repository, 'main')
    empty = Provider('empty')
    with pytest.raises(RuntimeError, match='operator must supply CI yes/no'):
        setup.discover(empty.query, empty.repository, 'main')


@pytest.mark.parametrize('mode,state', [('empty', 'success'), ('success', 'unknown'), ('failure', 'failed')])
def test_no_ci_is_truthful_not_green_and_live_contradictions_refuse(mode, state):
    provider = Provider(mode)
    if mode == 'empty': provider.checks = []
    result = gate.evaluate(provider.query, provider.repository, provider.pr, record(hosted=False, checks=[]))
    assert result['state'] == state
    assert not any('/branches/' in call for call in provider.calls)
    if state == 'success':
        assert result['hostedNotApplicable'] and 'not evaluated or certified' in result['reason']
        assert result['checks'] == []


def test_operator_legacy_creator_pin_and_provider_any_source():
    p = Provider('legacy')
    assert p.observe()['state'] == 'success'
    p.statuses[0]['creator']['id'] = 8
    assert p.observe()['state'] == 'unknown'
    value = record(checks=[dict(context='Required CI', appId=None)], origin='provider-discovered')
    assert setup.parse(catalog(value), p.repository, 'main') == value
    p.statuses[0]['creator']['id'] = 7
    assert gate.evaluate(p.query, p.repository, p.pr, value)['state'] == 'success'


@pytest.mark.parametrize('mode,outcome', [('yes', 'ready'), ('no', 'ready'), ('missing', 'pending-timeout'),
    ('failed', 'failed'), ('skipped', 'failed'), ('neutral', 'failed'), ('wrong-app', 'unknown-scope'),
    ('absent', 'unknown-scope'), ('contradiction', 'unknown-scope')])
def test_actual_public_cli_saved_setup_smoke(cli, mode, outcome):
    command, _, env, root = cli
    task = Path(env['PIVAN_TASK_PATH'])
    if mode in {'no', 'contradiction'}:
        commit(task, record(hosted=False, checks=[]))
    if mode == 'no':
        (root / 'provider/checks.json').write_text(json.dumps(dict(total_count=0, check_runs=[])))
    if mode == 'absent':
        (task.parent / 'repos.json').write_text('# no setup\n')
        git(env['PIVAN_WORKSPACE_ROOT'], 'commit', '-am', 'reviewed absence')
    if mode == 'missing':
        (root / 'provider/checks.json').write_text(json.dumps(dict(total_count=0, check_runs=[])))
    if mode in {'failed', 'skipped', 'neutral', 'wrong-app'}:
        for name in ('checks', 'check-detail'):
            path = root / f'provider/{name}.json'
            data = json.loads(path.read_text())
            check = data['check_runs'][0] if name == 'checks' else data
            if mode == 'wrong-app':
                check['app']['id'] = 999
            else:
                check['conclusion'] = 'failure' if mode == 'failed' else mode
            path.write_text(json.dumps(data))
    for name in ('branch', 'protection', 'rules'):
        (root / f'provider/{name}.json').unlink()
    result = run_process([*command, '--max-seconds', '3', '--interval-seconds', '1'], env=env, timeout=HANG_GUARD_SECONDS)
    report = json.loads(result.stdout)
    assert report['outcome'] == outcome, (result.returncode, report, result.stderr)
    calls = '\n'.join(' '.join(call) for call in recorded_calls(root / 'calls'))
    assert 'pr merge' not in calls and '/branches/' not in calls
    if mode == 'no': assert report['checks']['hostedNotApplicable']


def test_catalog_git_reads_honor_the_wait_deadline(tmp_path, monkeypatch):
    # Regression for CI run 49300652139: unbounded catalog reads let a slow runner overrun `--max-seconds`.
    task = workspace(tmp_path / 'workspace')
    monkeypatch.setenv('PIVAN_WORKSPACE_ROOT', str(task.parents[2]))
    snapshot = setup.load(str(task), 'example/fixture', 'main')
    timeouts = []
    def slow(root, *args, timeout=None, **kwargs):
        timeouts.append(timeout)
        raise setup.subprocess.TimeoutExpired(args, timeout)
    monkeypatch.setattr(setup, 'run_git_probe', slow)
    with pytest.raises(RuntimeError, match='read timed out'):
        snapshot.recheck()
    assert timeouts == [10]
    snapshot.deadline = setup.time.monotonic() + 2
    with pytest.raises(BudgetExpired):
        snapshot.recheck()
    assert 0 < timeouts[-1] <= 2
    snapshot.deadline = setup.time.monotonic() - 1
    before = len(timeouts)
    with pytest.raises(BudgetExpired):
        snapshot.recheck()
    assert len(timeouts) == before


def test_wait_reports_pending_timeout_when_final_setup_recheck_runs_out_of_budget():
    p = Provider('missing')
    p.rebind_head(HEAD)
    now = [0.0]
    class Snapshot:
        record = p.setup()
        def recheck(self):
            if now[0] >= 2.5: raise BudgetExpired('CI catalog observation budget exhausted')
    result = ci_wait.wait(p.repository, 42, HEAD, 'main', setup=Snapshot(), max_seconds=3, interval=1,
                          clock=lambda: now[0], pause=lambda seconds: now.__setitem__(0, now[0] + seconds),
                          provider_factory=lambda *_: type('P', (), {'error': None, 'query': lambda self, args: p.query(args) if args[0] == 'api' else p.pr})())
    assert result['outcome'] == 'pending-timeout', result


def test_actual_public_wait_refuses_v1_without_provider_calls(cli):
    command, _, env, root = cli
    task = Path(env['PIVAN_TASK_PATH'])
    value = {**record(), 'acquiredAt': '2026-01-01T00:00:00Z', 'source': 'legacy', 'limitations': ''}
    (task.parent / 'repos.json').write_text(catalog(value).replace('"schemaVersion": 2', '"schemaVersion": 1'))
    git(env['PIVAN_WORKSPACE_ROOT'], 'commit', '-am', 'reviewed legacy setup')
    result = run_process([*command, '--max-seconds', '3', '--interval-seconds', '1'], env=env, timeout=HANG_GUARD_SECONDS)
    report = json.loads(result.stdout)
    assert report['outcome'] == 'unknown-scope' and 'unsupported CI setup schema' in report['reason']
    calls = '\n'.join(' '.join(call) for call in recorded_calls(root / 'calls'))
    assert '/branches/' not in calls and '/check-runs' not in calls and 'pr merge' not in calls


def test_actual_public_explicit_acquisition_success_and_refusal(cli):
    command, _, env, root = cli
    command = [*command[:5], '--repository', 'example/fixture', '--base', 'main', '--discover-setup']
    before = (Path(env['PIVAN_TASK_PATH']).parent / 'repos.json').read_bytes()
    result = run_process(command, env=env, timeout=HANG_GUARD_SECONDS)
    report = json.loads(result.stdout)
    assert result.returncode == 0 and report['candidate']['hostedCi'] is True and not report['persisted']
    assert report['candidate']['origin'] == 'provider-discovered'
    assert report['schemaVersion'] == 2
    assert set(report['candidate']) == {'repository', 'base', 'hostedCi', 'checks', 'origin'}
    (root / 'provider/protection.json').unlink()
    failed = run_process(command, env=env, timeout=HANG_GUARD_SECONDS)
    report = json.loads(failed.stdout)
    assert failed.returncode == 5 and report['outcome'] == 'setup-unavailable' and not report['persisted']
    assert 'candidate' not in report and all(call[0] != 'pr' for call in recorded_calls(root / 'calls'))
    assert (Path(env['PIVAN_TASK_PATH']).parent / 'repos.json').read_bytes() == before


def test_wait_ready_is_not_merge_approval_and_final_setup_recheck(tmp_path, monkeypatch, capsys):
    fixture = Fixture(tmp_path)
    p = Provider()
    p.rebind_head(fixture.head)
    snapshots = []
    class Snapshot:
        record = p.setup()
        def recheck(self): snapshots.append('rechecked')
    result = ci_wait.wait(p.repository, 42, fixture.head, 'main', setup=Snapshot(),
                         clock=lambda: 0, pause=lambda _: pytest.fail('ready must not pause'),
                         provider_factory=lambda *_: type('P', (), {'error': None,
                             'query': lambda self, args: p.query(args) if args[0] == 'api' else p.pr})())
    assert result['outcome'] == 'ready'
    p.checks[0].update(status='completed', conclusion='failure')
    from types import SimpleNamespace
    actual = merge_io.run
    merges = []
    def run(args, cwd, **kwargs):
        if args[0] != 'gh': return actual(args, cwd, **kwargs)
        if args[1:3] == ['pr', 'merge']: merges.append(args)
        return SimpleNamespace(stdout=json.dumps(p.query(args[1:]) if args[1] == 'api' else p.pr), returncode=0)
    monkeypatch.setattr(merge_io, 'run', run)
    monkeypatch.setattr(setup, 'load', lambda *_: Snapshot())
    assert load_module(SCRIPT, "foreground_merge_shell").main(['--repo', str(fixture.feature), '--pr', '42', '--head', fixture.head, '--squash']) == 1
    report = json.loads(capsys.readouterr().out)
    assert report['merge']['hostedChecks']['state'] == 'failed' and not merges
    assert len(snapshots) >= 4


@pytest.mark.parametrize('mode,allowed', [('yes', True), ('no', True), ('missing', False),
    ('failed', False), ('review', False), ('protection', False), ('contradiction', False), ('legacy', False)])
def test_actual_public_merge_smoke_zero_negative_effects(tmp_path, mode, allowed):
    fixture = Fixture(tmp_path)
    fixture.script = pinned_cli_driver(tmp_path / 'public_merge.py', fixture.root / 'bin/gh',
                                       '--workspace', fixture.task.parents[2], 'task-pr-merge')
    value = record(checks=[dict(context='Fixture CI', appId=1)])
    env = {}
    if mode in {'no', 'contradiction'}: value = record(hosted=False, checks=[])
    if mode in {'no', 'missing'}: env['CI_EMPTY'] = '1'
    if mode == 'failed':
        env['PR_OVERRIDES'] = json.dumps(dict(statusCheckRollup=[dict(name='Fixture CI', status='completed', conclusion='failure')]))
    if mode == 'review': env['PR_OVERRIDES'] = json.dumps(dict(reviewDecision='REVIEW_REQUIRED'))
    if mode == 'protection': env['PR_OVERRIDES'] = json.dumps(dict(mergeStateStatus='BLOCKED'))
    if mode == 'legacy': env['SAVED_SETUP_LEGACY'] = '1'
    code, report = fixture.invoke('--skip-main-sync', SAVED_SETUP=json.dumps(value), **env)
    assert (code == 0) == allowed, report
    assert len(fixture.merges()) == int(allowed)
    if mode == 'legacy': assert 'unsupported CI setup schema' in report['merge']['reason']
    assert not any('/branches/' in ' '.join(call['args']) for call in fixture.calls('gh'))
    if mode == 'no': assert report['merge']['hostedChecks']['hostedNotApplicable']


@pytest.mark.parametrize('race', ['catalog', 'no-ci-rollup'])
def test_final_mutation_boundary_rechecks_setup_and_no_ci_guardrails(tmp_path, monkeypatch, capsys, race):
    from types import SimpleNamespace
    fixture = Fixture(tmp_path)
    p = Provider()
    p.rebind_head(fixture.head)
    no_ci = race == 'no-ci-rollup'
    value = record(hosted=False, checks=[]) if no_ci else p.setup()
    commit(fixture.task, value)
    if no_ci: p.checks = []
    monkeypatch.setenv('PIVAN_WORKSPACE_ROOT', str(fixture.task.parents[2]))
    monkeypatch.setenv('PIVAN_TASK_PATH', str(fixture.task))
    actual, views, merges = merge_io.run, [], []
    def run(args, cwd, **kwargs):
        if args[0] != 'gh': return actual(args, cwd, **kwargs)
        if args[1] == 'api': return SimpleNamespace(stdout=json.dumps(p.query(args[1:])), returncode=0)
        if args[1:3] == ['pr', 'merge']: merges.append(args)
        views.append(args)
        response = copy.deepcopy(p.pr)
        if len(views) == 3:
            if no_ci: response['statusCheckRollup'] = [dict(name='Guardrail', conclusion='FAILURE')]
            else: commit(fixture.task, record(hosted=False, checks=[]))
        return SimpleNamespace(stdout=json.dumps(response), stderr='', returncode=0)
    monkeypatch.setattr(merge_io, 'run', run)
    assert load_module(SCRIPT, "foreground_merge_shell").main(['--repo', str(fixture.feature), '--pr', '42', '--head', fixture.head, '--squash']) == 1
    report = json.loads(capsys.readouterr().out)
    assert report['merge']['hostedChecks']['state'] == 'success' and not merges
    assert ('contradicts saved CI=no' if no_ci else 'setup changed') in report['merge']['reason']
