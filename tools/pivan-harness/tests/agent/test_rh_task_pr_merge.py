from datetime import datetime
import fcntl
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
from time import sleep, time
from unittest import mock

import pytest
import task_pr_merge as workflow
import task_pr_merge_check as RESULT_CHECK
import task_pr_merge_rules as POLICY
from kanban_writer import PR_RECORD_FAILURE
from harness_kit import (
    AGENT, build_task, build_workspace, cli, git, init_repository, isolated_env, pull_request_record,
    recorded_calls, recording_proxy, repo_catalog_data, repository_record, run, saved_ci_record as record,
    seeded_remote_checkout, task_metadata, write_kanban, write_raw, write_repo_catalog,
)
from hosted_check_fixtures import no_workflows

SCRIPT = AGENT / "rh-task-pr-merge.py"

SHA = "a" * 40
GH_FIELDS = ("GH_REPO", "GH_HOST")

FAKE_GH = r'''mode=${MODE:-}
merged=false
if [[ -f $FIXTURE/merged || $mode == already ]]; then merged=true; fi
if [[ $1 == pr && $2 == merge ]]; then
    case $mode in
        rejected) echo 'protection refused' >&2; exit 1 ;;
    esac
    touch "$FIXTURE/merged"
    if [[ $mode == change-origin ]]; then
        "$REAL_GIT" -C "$FIXTURE/primary with spaces" remote set-url origin https://github.com/other/repo.git || exit $?
    fi
    if [[ $mode == transport ]]; then echo 'transport failed after merge' >&2; exit 1; fi
    exit 0
fi
if [[ $1 == api ]]; then
    if [[ ${CI_TIME_FIXTURE:-} == yes ]] && $merged; then
        case ${*: -1} in
            */pulls/42) exec /bin/cat "$FIXTURE/provider-ci-time-pull.json" ;;
            */pulls\?state=*) echo '[[]]'; exit 0 ;;
            */actions/runs\?*) echo '[{"total_count":0,"workflow_runs":[]}]'; exit 0 ;;
        esac
    fi
    case $2 in
        */git/ref/heads/*)
            tip=$("$REAL_GIT" -C "$FIXTURE/remote.git" rev-parse "refs/heads/${2##*/git/ref/heads/}") || exit 1
            printf '{"object":{"sha":"%s"}}\n' "$tip"; exit 0 ;;
        */contents/*)
            file=${2#*/contents/}
            "$REAL_GIT" -C "$FIXTURE/remote.git" cat-file -e "${file#*=}:${file%%\?*}" 2>/dev/null && exit 0
            echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
        */branches/*) echo 'HTTP 403 configuration unavailable' >&2; exit 1 ;;
        */pulls/*) response=pull ;;
        */check-suites/*) response=suite ;;
        */check-runs/[0-9]*) response="check-${2##*/}" ;;
        */check-runs*) response=checks ;;
        */statuses*) response=statuses ;;
        *) echo 'unexpected provider API' >&2; exit 1 ;;
    esac
    exec /bin/cat "$FIXTURE/provider-$response.json"
fi
if [[ $1 == pr && $2 == view ]]; then
    if [[ $mode == query-failed ]] || { [[ $mode == post-query-failed ]] && $merged; }; then
        echo 'provider query unavailable' >&2; exit 1
    fi
    count=0
    if [[ -f $FIXTURE/views ]]; then read -r count < "$FIXTURE/views"; fi
    count=$((count + 1))
    printf '%s\n' "$count" > "$FIXTURE/views"
    response=open
    if $merged; then response=merged; fi
    if [[ $mode == move-on-recheck && $count -eq 1 ]]; then response=initial; fi
    if [[ $count -eq 3 ]] && ! $merged; then response=final; fi
    exec /bin/cat "$FIXTURE/pr-$response.json"
fi
echo 'unexpected gh call' >&2
exit 1
'''

FAKE_GIT = r'''args=("$@")
fetch=false
for ((i=0; i<${#args[@]}; i++)); do
    if [[ ${args[i]} == fetch ]]; then fetch=true; fi
    if $fetch && [[ ${args[i]} == origin ]]; then args[i]="$FIXTURE/remote.git"; fi
done
p="$FIXTURE/primary with spaces"
if $fetch && [[ -n ${FETCH_STALL:-} ]]; then
    sleep 60 &
    printf '%s %s\n' $$ $! > "$FIXTURE/pids"
    wait
fi
if $fetch && [[ $2 == "$p" ]]; then
    [[ -n ${FETCH_FAIL:-} ]] && { echo 'fetch failed' >&2; exit 1; }
    [[ -n ${DIRTY_DURING_FETCH:-} ]] && printf 'preserve\n' > "$p/concurrent"
    [[ ${DIRTY_TASK_DURING:-} == fetch ]] && printf 'concurrent task update\n' > "$p/$TASK_CHECKLIST"
fi
if [[ " $* " == *' merge '* ]]; then
    [[ -n ${UPDATE_FAIL:-} ]] && { echo 'update failed' >&2; exit 1; }
    if [[ ${DIRTY_TASK_DURING:-} == post-update ]]; then
        "$REAL_GIT" "$@" || exit $?
        printf 'concurrent task update\n' > "$p/$TASK_CHECKLIST"
        exit
    fi
fi
"$REAL_GIT" "${args[@]}"
status=$?
$fetch && [[ -n ${OVERWRITE_FETCH_HEAD:-} ]] && printf '%s\n' ffffffffffffffffffffffffffffffffffffffff > "$p/.git/FETCH_HEAD"
exit "$status"
'''


PRIMARY_PACKET = Path('epics/E0005-fixture/T1975-example')


def seed_primary(primary):
    write_raw(primary / 'file', 'before\n')


def seed_workspace_primary(primary):
    seed_primary(primary)
    build_workspace(primary, PRIMARY_PACKET.parent.name)
    build_task(primary / PRIMARY_PACKET, status='🟡 In progress')


class Fixture:
    packet = PRIMARY_PACKET

    def __init__(self, root, *, workspace_primary=False):
        self.root, self.real_git, self.script = root, shutil.which("git"), SCRIPT
        p, self.remote = seeded_remote_checkout(root, "primary with spaces",
            seed_workspace_primary if workspace_primary else seed_primary)
        self.primary, self.feature = p, root / "task worktree with spaces"
        self.before = self.git(p, "rev-parse", "HEAD")
        self.git(p, "worktree", "add", "-b", "task", str(self.feature))
        (self.feature / "file").write_text("merged\n")
        self.git(self.feature, "commit", "-am", "merged")
        self.head = self.git(self.feature, "rev-parse", "HEAD")
        self.git(self.feature, "push", "origin", "HEAD:main")
        self.git(p, "remote", "set-url", "origin", "https://github.com/example/fixture.git")
        recording_proxy(root / "bin", "gh", FAKE_GH, root / "gh.log", GH_FIELDS)
        recording_proxy(root / "bin", "git", FAKE_GIT, root / "git.log")
        workspace = root / 'workspace'
        epic = build_workspace(workspace, 'E0005-fixture', catalog=repo_catalog_data(
            ci_expectations=[record(checks=[dict(context='Fixture CI', appId=1)])]))
        self.task = build_task(epic / 'T1618-fixture', status='🟡 In progress')
        (self.task / 'kanban.json').unlink()
        init_repository(workspace, name='Fixture', email='fixture@example.invalid')
        self.git(workspace, 'add', '.')
        self.git(workspace, 'commit', '-m', 'reviewed fixture setup')
        self.env = isolated_env(dict(FIXTURE=str(root), REAL_GIT=self.real_git, MERGE_SHA=self.head,
                                     TASK_CHECKLIST=str(self.packet / 'checklist.md'), PIVAN_TASK_PATH=str(self.task)),
                                workspace=workspace, bin_dir=root / 'bin', drop_prefixes=('GIT_', 'GH_'))

    def git(self, repo, *args):
        return git(repo, *args).stdout.strip()

    def invoke(self, *args, **env):
        environment = {**self.env, **env}
        initial = open_pr(headRefOid=self.head, headRefName='task', mergeCommit=None, mergedAt=None)
        overrides = json.loads(environment.get('PR_OVERRIDES', '{}'))
        opened = {**initial, **overrides}
        merged = {**initial, 'state': 'MERGED', 'mergeCommit': {'oid': environment['MERGE_SHA']},
                  'mergedAt': '2026-10-14T10:00:00Z', **overrides}
        final = {**opened, **json.loads(environment.get('FINAL_PR_OVERRIDES', '{}'))}
        for name, response in [('initial', initial), ('open', opened), ('final', final), ('merged', merged)]:
            (self.root / f'pr-{name}.json').write_text(json.dumps(response))
        names = [item.get('name') or item.get('context') or 'test' for item in
                 (overrides.get('statusCheckRollup', []) or [{'name': 'Fixture CI'}])]
        value = (json.loads(environment['SAVED_SETUP']) if 'SAVED_SETUP' in environment else
                 record(base=overrides.get('baseRefName', 'main'), checks=[dict(context=name, appId=1) for name in names]))
        catalog = repo_catalog_data(ci_expectations=[value])
        if environment.get('SAVED_SETUP_LEGACY') == '1':
            value.update(acquiredAt='2026-01-01T00:00:00Z', source='legacy', limitations='')
            catalog['ciExpectations']['schemaVersion'] = 1
            write_raw(self.task.parent / 'repos.json', json.dumps(catalog))
        else:
            write_repo_catalog(self.task.parent, catalog)
        self.git(self.task.parents[2], 'add', '.')
        self.git(self.task.parents[2], 'commit', '--allow-empty', '-m', 'reviewed fixture expectations')
        provider, commit = no_workflows(opened), f'commits/{self.head}/'
        endpoints = {'pull': 'pulls/42', 'suite': 'check-suites/10', 'statuses': commit + 'statuses?per_page=100&page=1',
                     'checks': commit + 'check-runs?filter=latest&per_page=100&page=1'}
        checks = provider(['api', 'repos/x/' + endpoints['checks']])['check_runs']
        endpoints.update({f"check-{c['id']}": f"check-runs/{c['id']}" for c in checks})
        for name, endpoint in endpoints.items():
            (self.root / f'provider-{name}.json').write_text(json.dumps(provider(['api', 'repos/example/fixture/' + endpoint])))
        if environment.get('CI_EMPTY'):
            (self.root / 'provider-checks.json').write_text(json.dumps(dict(total_count=0, check_runs=[])))
        result = cli(self.script, "--repo", self.feature, "--pr", "42", "--head", self.head, "--squash", *args,
                     env=environment)
        assert result.json is not None, result.stderr
        self.stderr = result.stderr
        return result.returncode, result.json

    def kanban(self, *, existing=False):
        self.recorded_pr = pull_request_record('https://github.com/example/fixture/pull/42', state='OPEN',
                                               ci='pending', task=self.task)
        row = repository_record('local-label', feature='task', pull_requests=[self.recorded_pr] if existing else [])
        return write_kanban(self.task, task_metadata(currentLane='Coding', substate='Running', repositories=[row]))

    def calls(self, name):
        return recorded_calls(self.root / f"{name}.log", GH_FIELDS if name == 'gh' else ())

    def merges(self):
        return [call['args'] for call in self.calls('gh') if call['args'][:2] == ['pr', 'merge']]

    def views(self):
        return [call for call in self.calls('gh') if call['args'][:2] == ['pr', 'view']]

    def unmoved(self):
        return self.git(self.primary, 'rev-parse', 'HEAD') == self.before

    def fetched_or_updated(self):
        return any(str(self.primary) in call and ('fetch' in call or 'merge' in call) for call in self.calls('git'))

    def commit_files(self, files):
        for name, text in files.items():
            path = self.feature / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
            if text.startswith('#!'):
                path.chmod(0o755)
        self.git(self.feature, 'add', '-A')
        self.git(self.feature, 'commit', '--allow-empty', '-m', 'fixture change')
        return self.git(self.feature, 'rev-parse', 'HEAD')

    def diverge(self, *, shared, head, base):
        self.git(self.feature, 'reset', '--hard', self.before)
        start = self.commit_files(shared)
        self.head = self.commit_files(head)
        self.git(self.feature, 'checkout', '--detach', start)
        moved = self.commit_files(base) if base else start
        self.git(self.feature, 'push', '--force', str(self.remote), f'{moved}:refs/heads/main')
        self.git(self.feature, 'checkout', 'task')
        self.env['MERGE_SHA'] = self.head
        (self.root / 'tmp').mkdir(exist_ok=True)
        self.env['TMPDIR'] = str(self.root / 'tmp')

    def push_from_elsewhere(self, files):
        other = self.root / 'other'
        self.git(self.root, 'clone', str(self.remote), str(other))
        for name, text in files.items():
            (other / name).parent.mkdir(parents=True, exist_ok=True)
            (other / name).write_text(text)
        self.git(other, 'add', '-A')
        self.git(other, '-c', 'user.name=Other', '-c', 'user.email=other@example.invalid', 'commit', '-m', 'elsewhere')
        self.git(other, 'push', 'origin', 'HEAD:main')

    def fetches(self):
        return [call for call in self.calls('git') if 'fetch' in call]

    def checkouts(self):
        return [self.git(checkout, *args) for checkout in (self.primary, self.feature)
                for args in (('show-ref',), ('worktree', 'list'), ('status', '--porcelain'), ('rev-parse', 'HEAD'))]

    def leftovers(self):
        return list((self.root / 'tmp').glob('pivan-merge-check-*'))


@pytest.fixture
def fixture(tmp_path):
    return Fixture(tmp_path)


@pytest.fixture
def workspace_primary(tmp_path):
    return Fixture(tmp_path, workspace_primary=True)


def open_pr(**overrides):
    return {**dict(number=42, url='https://github.com/example/fixture/pull/42', state='OPEN', headRefOid=SHA,
                   baseRefName='main', isDraft=False, reviewDecision='', mergeStateStatus='CLEAN',
                   statusCheckRollup=[]), **overrides}


MERGED = dict(state='MERGED', mergeCommit={'oid': SHA}, mergedAt='2026-10-14T10:00:00Z')
REFUSED = 'refused'


def outcome(decide, *args):
    try:
        return decide(*args)
    except POLICY.Refusal:
        return REFUSED


@pytest.mark.parametrize('case,overrides,accepted', [
    ('open', {}, True), ('merged', MERGED, True),
    ('other-number', {'number': 43}, False), ('foreign-url', {'url': 'https://github.com/other/repo/pull/42'}, False),
    ('url-not-pr', {'url': 'https://example.invalid/42'}, False), ('head-moved', {'headRefOid': 'f' * 40}, False),
    ('base-moved', {'baseRefName': 'other'}, False), ('unknown-state', {'state': 'UNKNOWN'}, False),
    ('merged-commit-invalid', {**MERGED, 'mergeCommit': 'invalid'}, False),
    ('merged-commit-empty', {**MERGED, 'mergeCommit': {}}, False),
    ('merged-commit-short', {**MERGED, 'mergeCommit': {'oid': 'abc'}}, False),
    ('merged-without-time', {**MERGED, 'mergedAt': None}, False),
])
def test_provider_identity_decision(case, overrides, accepted):
    pr = open_pr(**overrides)
    assert outcome(POLICY.check_provider_pr, pr, 'example/fixture', 42, SHA, 'main') == (pr if accepted else REFUSED)
    assert outcome(POLICY.check_provider_pr, [pr], 'example/fixture', 42, SHA, 'main') == REFUSED


@pytest.mark.parametrize('case,overrides,check,gated', [
    ('clean', {}, 'final', False), ('unstable', {'mergeStateStatus': 'UNSTABLE'}, 'final', False),
    ('hooks', {'mergeStateStatus': 'HAS_HOOKS'}, 'final', False), ('approved', {'reviewDecision': 'APPROVED'}, 'final', False),
    ('blocked-initial', {'mergeStateStatus': 'BLOCKED'}, 'initial', False),
    ('blocked-recheck', {'mergeStateStatus': 'BLOCKED'}, 'recheck', False),
    ('blocked-final', {'mergeStateStatus': 'BLOCKED'}, 'final', True),
    ('dirty', {'mergeStateStatus': 'DIRTY'}, 'initial', True), ('unknown', {'mergeStateStatus': 'UNKNOWN'}, 'recheck', True),
    ('closed', {'state': 'CLOSED'}, 'final', True), ('merged', MERGED, 'final', True),
    ('draft', {'isDraft': True}, 'final', True), ('draft-unknown', {'isDraft': None}, 'final', True),
    ('changes-requested', {'reviewDecision': 'CHANGES_REQUESTED'}, 'final', True),
    ('review-required', {'reviewDecision': 'REVIEW_REQUIRED'}, 'final', True),
    ('checks-unavailable', {'statusCheckRollup': None}, 'final', True),
    ('check-invalid', {'statusCheckRollup': ['FAILURE']}, 'final', True),
])
def test_merge_gate_decision(case, overrides, check, gated):
    pr = open_pr(**overrides)
    if not gated:
        assert POLICY.merge_gates(pr, check=check, observed_at='t') is None
        return
    with pytest.raises(POLICY.MergeGateRefusal) as refusal:
        POLICY.merge_gates(pr, check=check, observed_at='t')
    state = pr['mergeStateStatus']
    assert refusal.value.observation == {'mergeStateStatus': state, 'check': check, 'pr': 42, 'base': 'main',
                                         'head': SHA, 'observedAt': 't'}


def test_gate_observation_drops_unrecognized_merge_state():
    with pytest.raises(POLICY.MergeGateRefusal) as refusal:
        POLICY.merge_gates(open_pr(mergeStateStatus='secret-value'), check='initial', observed_at='t')
    assert refusal.value.observation['mergeStateStatus'] is None


@pytest.mark.parametrize('remote,identity', [
    ('git@github.com:Example/Repo.git', 'example/repo'), ('ssh://git@github.com/a/b.git', 'a/b'),
    ('https://user:token@github.com/a/b', None), ('https://gitlab.com/a/b', None), ('http://github.com/a/b', None),
    ('https://github.com/a/b/c', None),
])
def test_origin_identity_decision(remote, identity):
    assert outcome(POLICY.github_identity, remote) == (identity or REFUSED)


@pytest.mark.parametrize('value,number', [
    ('42', 42), ('https://github.com/Example/Fixture/pull/7', 7), ('0', None), ('https://github.com/other/repo/pull/42', None),
])
def test_pr_selector_decision(value, number):
    assert outcome(POLICY.selector, value, 'example/fixture') == (number or REFUSED)


@pytest.mark.parametrize('lines,fetched', [
    ([f'* {"0" * 40} {SHA} FETCH_HEAD'], SHA), ([], None), ([f'* {"0" * 40} {SHA} FETCH_HEAD'] * 2, None),
    ([f'* {"0" * 40} {SHA} refs/heads/main'], None), ([f'* {"0" * 40} abc FETCH_HEAD'], None), (['* a b'], None),
])
def test_fetch_receipt_decision(lines, fetched):
    assert outcome(POLICY.fetch_receipt, lines) == (fetched or REFUSED)


@pytest.mark.parametrize('entries,paths', [
    ([], []), ([('task-state', 'M', ['b', 'a']), ('task-state', '??', ['a'])], ['a', 'b']),
    ([('task-state', 'M', ['a']), ('source', 'M', ['src'])], []),
])
def test_operational_wait_needs_only_task_state(entries, paths):
    assert POLICY.only_task_state(entries) == paths


@pytest.mark.parametrize('evidence,ci', [
    (None, None), ({'state': 'success'}, 'success'), ({'state': 'success', 'hostedNotApplicable': True},
                                                      'not expected (hostedCi false)'),
])
def test_recorded_ci_never_invents_check_evidence(evidence, ci):
    assert POLICY.recorded_ci(evidence) == ci


@pytest.mark.parametrize('merge,sync,record_failed,code', [
    ('unknown', 'not-attempted', False, 1), ('not-merged', 'updated', True, 1), ('merged', 'updated', False, 0),
    ('already-merged', 'already-current', False, 0), ('merged', 'skipped-by-option', False, 0),
    ('already-merged', 'awaiting-operational-sync', False, 2), ('merged', 'failed', True, 3),
])
def test_exit_code_decision(merge, sync, record_failed, code):
    result = {'merge': {'status': merge}, 'sync': {'status': sync}}
    assert POLICY.exit_code(result, record_failed, pr_record_failure=PR_RECORD_FAILURE) == code


@pytest.mark.parametrize('evidence,expected', [
    ({}, {'state': 'unknown', 'reason': 'lost', 'observationError': 'lost'}),
    ({'state': 'pending', 'reason': 'waiting', 'target': 1},
     {'state': 'unknown', 'reason': 'waiting; lost', 'observationError': 'lost', 'target': 1}),
    ({'state': 'failed', 'reason': 'red'}, {'state': 'failed', 'reason': 'red; lost', 'observationError': 'lost'}),
])
def test_hosted_observation_failure_never_reports_success(evidence, expected):
    assert POLICY.observation_failure(evidence, 'lost') == expected


def raised(produce):
    try:
        return json.dumps(produce())
    except POLICY.Refusal as error:
        return str(error)


def sync_recovery(error):
    result = {}
    with mock.patch.object(workflow.io, 'primary_for', side_effect=error):
        workflow.sync(None, 'example/fixture', 'main', SHA, result)
    return result['recovery']


def change_size_warning():
    messages = []
    workflow.record_change_size(None, None, 'example/fixture', 42, SHA, error_output=messages.append)
    return '\n'.join(messages)


@pytest.mark.parametrize('kind,produce,fragment', [
    ('merge-gate', lambda: POLICY.merge_gates(open_pr(mergeStateStatus='DIRTY'), check='final', observed_at='t'),
     'PR conflict/protection/unknown mergeability gate'),
    ('target-moved', lambda: POLICY.check_provider_pr(open_pr(headRefOid='f' * 40), 'example/fixture', 42, SHA, 'main'),
     'PR head/base changed; revalidate the exact target'),
    ('selector', lambda: POLICY.selector('x', 'example/fixture'),
     'PR selector must be an exact number or same-repository GitHub PR URL'),
    ('credential-origin', lambda: POLICY.github_identity('https://u:p@github.com/a/b'), 'credential-bearing origin URL'),
    ('fetch-receipt', lambda: POLICY.fetch_receipt([]), 'fetch receipt is ambiguous; inspect before updating primary'),
    ('operational-wait', lambda: sync_recovery(POLICY.OperationalSyncWait(['x'])),
     'Let automatic workspace Git sync persist these changes if it can'),
    ('sync-failed', lambda: sync_recovery(POLICY.Refusal('x')),
     'reinvoke for the same already-merged PR; no blind merge retry'),
    ('change-size', change_size_warning, 'WARNING: change-size measurement failed'),
])
def test_operator_wording(kind, produce, fragment):
    assert fragment in raised(produce)


@pytest.mark.parametrize('existing,hosted', [(True, True), (False, True), (False, False)])
def test_confirmed_merge_records_exact_head_ci_once(fixture, existing, hosted):
    path = fixture.kanban(existing=existing)
    expected = json.loads(path.read_text())
    setup = record(hosted=hosted, checks=[dict(context='Fixture CI', appId=1)] if hosted else [])
    code, result = fixture.invoke('--task', str(fixture.task), SAVED_SETUP=json.dumps(setup), CI_EMPTY='' if hosted else '1')
    assert code == 0 and result['merge']['status'] == 'merged', (result, fixture.stderr)
    assert result['merge']['hostedChecks']['target']['headRefOid'] == fixture.head
    ci = 'success' if hosted else 'not expected (hostedCi false)'
    expected['repositories'][0]['pullRequests'] = [{**fixture.recorded_pr, 'state': 'MERGED', 'ci': ci}]
    assert json.loads(path.read_text()) == expected
    before = path.read_bytes()
    code, result = fixture.invoke('--task', str(fixture.task))
    assert code == 0 and result['merge']['status'] == 'already-merged'
    assert path.read_bytes() == before and len(fixture.merges()) == 1


def test_shared_branch_rows_record_the_merge_on_the_url_repository_row(fixture):
    path = fixture.kanban()
    value = json.loads(path.read_text())
    sibling = {**value['repositories'][0], 'name': 'example/sibling'}
    value['repositories'] = [sibling, {**value['repositories'][0], 'name': 'example/fixture'}]
    write_kanban(fixture.task, value)
    code, result = fixture.invoke('--task', str(fixture.task))
    assert code == 0 and result['merge']['status'] == 'merged', (result, fixture.stderr)
    saved = json.loads(path.read_text())['repositories']
    assert [len(row['pullRequests']) for row in saved] == [0, 1]


def real_git_path(fixture):
    bin_dir = fixture.root / 'bin-real-git'
    recording_proxy(bin_dir, 'gh', FAKE_GH, fixture.root / 'gh.log', GH_FIELDS)
    (bin_dir / 'git').symlink_to(fixture.real_git)
    return isolated_env(bin_dir=bin_dir)['PATH']


def test_ci_time_records_without_a_change_size_or_second_merge(fixture):
    path = fixture.kanban(existing=True)
    write_raw(fixture.root / 'provider-ci-time-pull.json', json.dumps({
        'number': 42, 'merged': True, 'merge_commit_sha': fixture.head,
        'created_at': '2026-10-14T09:00:00Z', 'merged_at': '2026-10-14T10:00:00Z',
        'head': {'ref': 'task', 'repo': {'id': 42, 'full_name': 'example/fixture'}},
    }))
    code, result = fixture.invoke('--task', str(fixture.task), '--skip-main-sync', CI_TIME_FIXTURE='yes')
    assert code == 0 and result['merge']['status'] == 'merged'
    assert result['changeSize']['record'] == 'failed' and result['ciTime']['record'] == 'recorded', fixture.stderr
    ci_time = json.loads(path.read_text())['repositories'][0]['pullRequests'][0]['ciTime']
    assert ci_time['mergeCommit'] == fixture.head and ci_time['runs'] == []
    before = path.read_bytes()
    code, result = fixture.invoke('--task', str(fixture.task), '--skip-main-sync')
    assert code == 0 and result['ciTime']['record'] == 'already-recorded'
    assert path.read_bytes() == before and len(fixture.merges()) == 1


@pytest.mark.parametrize('mode', ['recorded-existing', 'recorded-new', 'failed'])
def test_change_size_is_recorded_or_warned_without_changing_the_merge(fixture, mode):
    path = fixture.kanban(existing=mode != 'recorded-new')
    env = {} if mode == 'failed' else {'PATH': real_git_path(fixture)}
    code, result = fixture.invoke('--task', str(fixture.task), '--skip-main-sync', **env)
    assert code == 0 and result['merge']['status'] == 'merged', (result, fixture.stderr)
    entry = json.loads(path.read_text())['repositories'][0]['pullRequests'][0]
    assert result['ciTime']['record'] == 'failed' and result['ciTime']['warnings'] and 'ciTime' not in entry
    if mode == 'failed':
        assert result['changeSize']['record'] == 'failed' and result['changeSize']['warnings']
        assert 'changeSize' not in entry
    else:
        size = entry['changeSize']
        assert result['changeSize']['record'] == 'recorded' and entry['state'] == 'MERGED'
        assert (size['mergeCommit'], size['baseCommit'], size['totals']['all']['files']) == (fixture.head, fixture.before, 1)


def test_record_write_failure_preserves_merge_and_sync(fixture):
    path = fixture.kanban(existing=True)
    before = path.read_bytes()
    scratch = fixture.task.parents[2] / 'scratch.noindex'
    scratch.mkdir()
    (scratch / '.pivan-maintenance').touch()
    code, result = fixture.invoke()
    assert code == 3
    assert (result['merge']['status'], result['merge']['commit'], result['sync']['status']) == ('merged', fixture.head, 'updated')
    assert 'pivan-harness kanban-pr-record' in fixture.stderr and '--pr-ci success' in fixture.stderr
    assert f"--pr-url {result['url']} --pr-state MERGED" in fixture.stderr
    assert '--repo local-label --feature-branch task' in fixture.stderr
    assert path.read_bytes() == before and len(fixture.merges()) == 1


def test_git_proxy_preserves_empty_and_multiline_arguments_and_failure(fixture):
    arguments = ['-C', str(fixture.primary), 'rev-parse', '--verify', 'missing\nrevision', '']
    result = run([str(fixture.root / 'bin/git'), *arguments], env=fixture.env)
    assert result.returncode != 0
    assert fixture.calls('git') == [arguments]


def test_default_update_ignores_ambient_selectors_preserves_other_work_and_repeats_as_noop(fixture):
    (fixture.feature / "untracked").write_text("task work\n")
    other = init_repository(fixture.root / 'unrelated')
    (other / 'untracked').write_text('preserve\n')
    code, report = fixture.invoke(GH_REPO="wrong/repo", GH_HOST="wrong.example", GIT_DIR="/nonexistent",
                                  GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="core.worktree",
                                  GIT_CONFIG_VALUE_0="/not-the-selected-primary")
    assert code == 0 and report['merge']['status'] == 'merged' and 'mergeGate' not in report['merge'], report
    sync = report['sync']
    assert (sync['status'], sync['before'], sync['after'], sync['fetched']) == ('updated', fixture.before, fixture.head, fixture.head)
    assert f'{fixture.head} refs/heads/task' in fixture.git(fixture.feature, 'show-ref', '--heads')
    assert (fixture.feature / 'untracked').read_text() == 'task work\n' and (other / 'untracked').read_text() == 'preserve\n'
    assert all(call['GH_REPO'] is None and call['GH_HOST'] is None for call in fixture.calls('gh'))
    assert fixture.merges() == [['pr', 'merge', '42', '--repo', 'example/fixture', '--squash', '--match-head-commit', fixture.head]]
    code, report = fixture.invoke()
    assert (code, report['merge']['status'], report['sync']['status']) == (0, 'already-merged', 'already-current')
    assert len(fixture.merges()) == 1


def commit_locally(fixture):
    (fixture.primary / 'local').write_text('local commit\n')
    fixture.git(fixture.primary, 'add', 'local')
    fixture.git(fixture.primary, 'commit', '-m', 'local')


def git_state_file(name):
    return lambda fixture: (fixture.primary / '.git' / name).write_text(fixture.head + '\n')


def stage_work(fixture):
    (fixture.primary / 'file').write_text('local work\n')
    fixture.git(fixture.primary, 'add', 'file')


UNSAFE_PRIMARY = {
    'unstaged': lambda f: (f.primary / 'file').write_text('local work\n'), 'staged': stage_work,
    'untracked': lambda f: (f.primary / 'untracked').write_text('local work\n'),
    'detached': lambda f: f.git(f.primary, 'switch', '--detach'),
    'off-base': lambda f: f.git(f.primary, 'switch', '-c', 'other'),
    'ahead': lambda f: (f.git(f.primary, 'merge', '--ff-only', f.head), commit_locally(f)),
    'diverged': commit_locally, 'operation': git_state_file('MERGE_HEAD'), 'index-lock': git_state_file('index.lock'),
    'branch-lock': git_state_file('refs/heads/main.lock'),
    'wrong-origin': lambda f: f.git(f.primary, 'remote', 'set-url', 'origin', 'https://github.com/other/repo.git'),
}


@pytest.mark.parametrize('unsafe', UNSAFE_PRIMARY)
def test_primary_refusals_preserve_work(fixture, unsafe):
    UNSAFE_PRIMARY[unsafe](fixture)
    before, file_before = fixture.git(fixture.primary, 'rev-parse', 'HEAD'), (fixture.primary / 'file').read_bytes()
    code, report = fixture.invoke()
    assert code != 0
    if unsafe == 'wrong-origin':
        assert not fixture.merges()
    else:
        assert report['merge']['status'] == 'merged' and report['sync']['status'] in ('blocked', 'failed')
        assert len(fixture.merges()) == 1
    assert fixture.git(fixture.primary, 'rev-parse', 'HEAD') == before
    assert (fixture.primary / 'file').read_bytes() == file_before


def test_task_state_wait_preserves_head_index_and_working_files_then_recovers(workspace_primary):
    fixture, primary = workspace_primary, workspace_primary.primary
    checklist, trace = fixture.packet / 'checklist.md', fixture.packet / 'trace.md'
    (primary / checklist).write_text('staged update\n')
    fixture.git(primary, 'add', '--', str(checklist))
    (primary / checklist).write_text('further update\n')
    (primary / trace).write_text('unstaged update\n')
    index = (primary / '.git/index').read_bytes()
    code, report = fixture.invoke(GIT_DIR='/nonexistent')
    assert code == 2, report
    assert (report['merge']['status'], report['merge']['state'], report['merge']['commit']) == ('merged', 'MERGED', fixture.head)
    sync = report['sync']
    assert sync['status'] == 'awaiting-operational-sync' and sync['recovery']
    assert sync['paths'] == [str(checklist), str(trace)]
    assert sync['fetched'] is sync['after'] is None
    assert sum(str(primary) in call and 'status' in call for call in fixture.calls('git')) == 1
    assert not fixture.fetched_or_updated()
    assert fixture.unmoved()
    assert (primary / '.git/index').read_bytes() == index
    assert ((primary / checklist).read_text(), (primary / trace).read_text()) == ('further update\n', 'unstaged update\n')
    fixture.git(primary, 'restore', '--source=HEAD', '--staged', '--worktree', '--', str(checklist), str(trace))
    code, report = fixture.invoke()
    assert code == 0 and report['merge']['status'] == 'already-merged' and report['sync']['status'] == 'updated', report
    assert report['sync']['after'] == fixture.git(primary, 'rev-parse', 'HEAD') == fixture.head
    assert len(fixture.merges()) == 1


@pytest.mark.parametrize('other', ['file', '.lock', 'symlink', 'submodule'])
def test_other_dirt_does_not_get_task_state_wait(workspace_primary, other):
    fixture, primary = workspace_primary, workspace_primary.primary
    checklist = primary / fixture.packet / 'checklist.md'
    if other == 'submodule':
        fixture.git(primary, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-b', 'main', str(fixture.remote), 'nested')
        fixture.git(primary, 'commit', '-m', 'fixture submodule')
        fixture.git(primary, 'config', 'submodule.nested.ignore', 'all')
        (primary / 'nested/file').write_text('dirty nested checkout\n')
    if other == 'symlink':
        checklist.unlink()
        checklist.symlink_to(primary / 'file')
    else:
        checklist.write_text('task update\n')
    if other == 'file':
        (primary / 'file').write_text('unrelated work\n')
    if other == '.lock':
        (primary / fixture.packet / '.lock').write_text('untracked lock\n')
    fixture.before = fixture.git(primary, 'rev-parse', 'HEAD')
    code, report = fixture.invoke()
    assert code == 2 and report['merge']['status'] == 'merged', report
    assert report['sync']['status'] == 'blocked' and 'paths' not in report['sync']
    assert fixture.unmoved() and not fixture.fetched_or_updated()


@pytest.mark.parametrize('stage', ['fetch', 'post-update'])
def test_task_state_dirt_is_a_wait_only_before_update(workspace_primary, stage):
    fixture = workspace_primary
    code, report = fixture.invoke(DIRTY_TASK_DURING=stage)
    assert code == 2 and report['merge']['status'] == 'merged' and report['sync']['fetched'] == fixture.head, report
    checklist = fixture.packet / 'checklist.md'
    assert (fixture.primary / checklist).read_text() == 'concurrent task update\n'
    actual = fixture.git(fixture.primary, 'rev-parse', 'HEAD')
    if stage == 'fetch':
        assert report['sync']['status'] == 'awaiting-operational-sync' and report['sync']['paths'] == [str(checklist)]
        assert actual == fixture.before
    else:
        assert report['sync']['status'] == 'failed' and 'paths' not in report['sync'] and actual == fixture.head


@pytest.mark.parametrize('mode', ['dirty', 'missing'])
def test_skip_does_not_resolve_or_fetch_primary(fixture, mode):
    if mode == 'dirty':
        (fixture.primary / 'file').write_text('preserve\n')
    else:
        gitdir = Path(fixture.git(fixture.feature, 'rev-parse', '--absolute-git-dir'))
        moved = fixture.root / 'moved primary'
        fixture.primary.rename(moved)
        (fixture.feature / '.git').write_text(f"gitdir: {moved / gitdir.relative_to(fixture.primary)}\n")
    code, report = fixture.invoke('--skip-main-sync')
    assert (code, report['sync']['status'], report['sync']['primary']) == (0, 'skipped-by-option', None), report
    assert not fixture.fetched_or_updated()


@pytest.mark.parametrize('env', [{'FETCH_FAIL': '1'}, {'UPDATE_FAIL': '1'}, {'DIRTY_DURING_FETCH': '1'}, {'MERGE_SHA': 'f' * 40}])
def test_partial_failure_keeps_confirmed_merge(fixture, env):
    code, report = fixture.invoke(**env)
    assert (code, report['merge']['status'], report['sync']['status']) == (2, 'merged', 'failed'), report
    assert report['sync']['recovery'] and len(fixture.merges()) == 1
    assert fixture.unmoved()


@pytest.mark.parametrize('state,check,view_count', [('DIRTY', 'initial', 1), ('UNKNOWN', 'recheck', 2),
                                                   ('BLOCKED', 'final', 3), (None, 'initial', 1)])
def test_merge_gate_reports_bound_observation_without_mutation(fixture, state, check, view_count):
    marker = 'fixture-sensitive-value'
    state_override = {'mergeStateStatus': state if state is not None else marker}
    overrides = {'unusedProviderField': marker, **(state_override if check != 'final' else {})}
    before = time()
    code, report = fixture.invoke(MODE='move-on-recheck' if check == 'recheck' else '', PR_OVERRIDES=json.dumps(overrides),
                                  FINAL_PR_OVERRIDES=json.dumps(state_override if check == 'final' else {}), GH_TOKEN=marker)
    assert (code, report['merge']['status'], report['sync']['status']) == (1, 'not-merged', 'not-attempted'), report
    gate = report['merge']['mergeGate'].copy()
    observed_at = gate.pop('observedAt')
    assert observed_at.endswith('Z')
    assert before - 0.001 <= datetime.fromisoformat(observed_at.replace('Z', '+00:00')).timestamp() <= time()
    assert gate == {'mergeStateStatus': state, 'check': check, 'pr': 42, 'base': 'main', 'head': fixture.head}
    if check == 'final':
        assert report['merge']['hostedChecks']['state'] == 'success'
    assert len(fixture.views()) == view_count and not fixture.merges()
    output = json.dumps(report)
    assert marker not in output and str(fixture.root) not in output
    assert fixture.unmoved()


def test_head_movement_on_fresh_recheck_refuses_before_hosted_checks(fixture):
    code, report = fixture.invoke(MODE='move-on-recheck', PR_OVERRIDES=json.dumps({'headRefOid': 'f' * 40}))
    assert code == 1 and not fixture.merges() and len(fixture.views()) == 2
    assert 'mergeGate' not in report['merge'] and 'hostedChecks' not in report['merge']


def test_protection_pending_refusal_remains_distinguishable_for_exact_handoff(fixture):
    code, report = fixture.invoke(PR_OVERRIDES=json.dumps({
        'mergeStateStatus': 'BLOCKED', 'statusCheckRollup': [{'name': 'required', 'status': 'IN_PROGRESS', 'conclusion': None}]}))
    assert code == 1 and not fixture.merges()
    assert report['merge']['hostedChecks']['state'] == 'pending' and 'mergeGate' not in report['merge']


@pytest.mark.parametrize('mode,code,status,count', [('query-failed', 1, 'not-merged', 0), ('post-query-failed', 1, 'unknown', 1),
                                                 ('rejected', 1, 'not-merged', 1),
                                                 ('transport', 0, 'merged', 1), ('already', 0, 'already-merged', 0)])
def test_provider_outcomes_not_process_exit_alone(fixture, mode, code, status, count):
    path = fixture.kanban(existing=mode != 'already')
    before = path.read_bytes()
    actual, report = fixture.invoke(MODE=mode)
    assert (actual, report['merge']['status'], len(fixture.merges())) == (code, status, count), report
    if code:
        assert path.read_bytes() == before
    if mode == 'already':
        assert json.loads(path.read_text())['repositories'][0]['pullRequests'][0]['ci'] is None


def test_pr_url_selector_and_explicit_non_main_base(fixture):
    code, report = fixture.invoke('--pr', 'https://github.com/other/repo/pull/42')
    assert code == 1 and not fixture.calls('gh') and report['sync']['status'] == 'not-attempted'
    fixture.git(fixture.primary, 'branch', '-m', 'main', 'delivery')
    fixture.git(fixture.feature, 'push', str(fixture.remote), 'HEAD:delivery')
    code, report = fixture.invoke('--pr', 'https://github.com/example/fixture/pull/42', '--base', 'delivery',
                                  PR_OVERRIDES=json.dumps({'baseRefName': 'delivery'}))
    assert code == 0 and (report['sync']['base'], report['sync']['after']) == ('delivery', fixture.head), report


def test_origin_changed_after_merge_is_partial_not_retargeted(fixture):
    code, report = fixture.invoke(MODE='change-origin')
    assert (code, report['merge']['status'], report['sync']['status'], report['sync']['before']) == (2, 'merged', 'blocked', None)
    assert fixture.unmoved() and not fixture.fetched_or_updated()


def test_fetch_receipt_not_mutable_fetch_head(fixture):
    code, report = fixture.invoke(OVERWRITE_FETCH_HEAD='1')
    assert code == 0 and report['sync']['fetched'] == report['sync']['after'] == fixture.head, report
    assert (fixture.primary / '.git/FETCH_HEAD').read_text().strip() == 'f' * 40
    fetch = next(call for call in fixture.calls('git') if 'fetch' in call)
    assert '--refmap=' in fetch and '--no-prune' in fetch


def test_bare_common_directory_has_no_primary_and_skip_still_works(fixture):
    fixture.git(fixture.remote, 'remote', 'add', 'origin', 'https://github.com/example/fixture.git')
    source = fixture.root / 'bare-owned feature'
    fixture.git(fixture.remote, 'worktree', 'add', '--detach', str(source), fixture.head)
    code, report = fixture.invoke('--repo', str(source))
    assert (code, report['merge']['status'], report['sync']['status'], report['sync']['primary']) == (2, 'merged', 'blocked', None)
    code, report = fixture.invoke('--repo', str(source), '--skip-main-sync')
    assert code == 0 and report['merge']['status'] == 'already-merged'
    assert fixture.unmoved()


@pytest.mark.parametrize('kind', ['held', 'symlink', 'hardlink', 'fifo'])
def test_sync_lock_preserves_primary(fixture, kind):
    lock, fd = fixture.primary / '.git/pivan-primary-sync.lock', None
    if kind == 'held':
        fd = os.open(lock, os.O_CREAT | os.O_RDWR, 0o600)
        fcntl.flock(fd, fcntl.LOCK_EX)
    elif kind == 'symlink':
        lock.symlink_to(fixture.primary / 'file')
    elif kind == 'hardlink':
        os.link(fixture.primary / 'file', lock)
    else:
        os.mkfifo(lock)
    try:
        code, report = fixture.invoke()
        assert (code, report['merge']['status'], report['sync']['status']) == (2, 'merged', 'blocked'), report
        assert fixture.unmoved()
        assert (fixture.primary / 'file').read_text() == 'before\n'
    finally:
        if fd is not None:
            os.close(fd)


ENTRY = '.pivan/merge-checks'
ONE_PART = """#!/bin/sh
test "$(git merge-base origin/main HEAD)" = "$(git rev-parse origin/main)" || exit 9
printf '%s\\n' "$PIVAN_MERGE_SOURCE" > "$FIXTURE/source"
count=$(($(git ls-files parts | wc -l)))
if [ "$count" -gt 1 ]; then echo "parts over budget: $count of 1" >&2; exit 1; fi
"""


def gated(fixture, **env):
    before = fixture.checkouts()
    base = fixture.git(fixture.remote, 'rev-parse', 'main')
    code, report = fixture.invoke('--skip-main-sync', **env)
    assert fixture.checkouts() == before and not fixture.leftovers()
    assert fixture.git(fixture.remote, 'rev-parse', 'main') == base
    return code, report['merge'], base


@pytest.mark.parametrize('case,shared,head,base,status,merged', [
    ('base-not-moved', {ENTRY: '#!/bin/sh\nexit 1\n'}, {'parts/head': 'h'}, {}, 'not-needed', True),
    ('moved-and-clean', {ENTRY: ONE_PART}, {'parts/head': 'h'}, {'other': 'b'}, 'passed', True),
    ('combination', {ENTRY: ONE_PART}, {'parts/head': 'h'}, {'parts/base': 'b'}, 'failed', False),
    ('conflict', {ENTRY: ONE_PART}, {'parts/same': 'h'}, {'parts/same': 'b'}, 'conflict', False),
    ('no-entry', {}, {'parts/head': 'h'}, {'parts/base': 'b'}, 'not-configured', True),
    ('entry-removed-by-pr', {ENTRY: ONE_PART}, {ENTRY: 'gone'}, {'other': 'b'}, 'incomplete', True),
])
def test_merged_result_gate(fixture, case, shared, head, base, status, merged):
    fixture.diverge(shared=shared, head=head, base=base)
    code, merge, fetched = gated(fixture)
    check = merge['resultCheck']
    assert (check['status'], check['base'], code == 0, bool(fixture.merges())) == (status, fetched, merged, merged), merge
    assert ('WARNING: merged result' in fixture.stderr) == (status == 'incomplete')
    assert not fixture.fetches()
    if case == 'moved-and-clean':
        assert (fixture.root / 'source').read_text().strip() == str(fixture.feature.resolve())
    if case == 'combination':
        assert 'parts over budget: 2 of 1' in merge['reason'] and 'task-base-sync' in merge['reason']
    if case == 'conflict':
        assert 'parts/same' in merge['reason'] and 'task-base-sync' in merge['reason']


@pytest.mark.parametrize('shared,status,fetched', [
    ({ENTRY: ONE_PART}, 'failed', True),
    ({}, 'not-configured', False),
])
def test_base_tip_that_is_not_local(fixture, shared, status, fetched):
    fixture.diverge(shared=shared, head={'parts/head': 'h'}, base={})
    fixture.push_from_elsewhere({'parts/base': 'b'})
    _, merge, tip = gated(fixture)
    assert (merge['resultCheck']['status'], merge['resultCheck']['base']) == (status, tip), merge
    assert [call[-1] for call in fixture.fetches()] == ([tip] if fetched else [])


@pytest.mark.parametrize('body,not_run', [
    ("#!/bin/sh\necho 'Skipping lint: tool missing'\nexit 3\n", 'Skipping lint: tool missing'),
    ('#!/nonexistent/interpreter\n', 'could not start'),
    ('#!/bin/sh\nexit 127\n', 'status 127'),
    ('#!/bin/sh\nkill -9 $$\n', 'status -9'),
])
def test_check_that_cannot_run_merges_with_a_warning(fixture, body, not_run):
    fixture.diverge(shared={ENTRY: body}, head={'parts/head': 'h'}, base={'other': 'b'})
    code, merge, _ = gated(fixture)
    assert (code, merge['status'], merge['resultCheck']['status']) == (0, 'merged', 'incomplete'), merge
    assert not_run in merge['resultCheck']['notRun'][0]
    assert 'WARNING: merged result' in fixture.stderr and not_run in fixture.stderr


STUCK = """#!/bin/sh
sleep 60 &
printf '%s %s\\n' $$ $! > "$PIVAN_MERGE_SOURCE/../pids.tmp"
mv "$PIVAN_MERGE_SOURCE/../pids.tmp" "$PIVAN_MERGE_SOURCE/../pids"
wait
"""


def stuck_check(fixture):
    fixture.diverge(shared={ENTRY: STUCK}, head={'parts/head': 'h'}, base={'other': 'b'})
    fixture.git(fixture.primary, 'remote', 'set-url', 'origin', str(fixture.remote))


def assert_gone(fixture):
    deadline = time() + 10
    for pid in map(int, (fixture.root / 'pids').read_text().split()):
        while time() < deadline:
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                break
            sleep(0.05)
        else:
            pytest.fail(f'check process {pid} survived')
    assert not fixture.leftovers()


def check_in_process(fixture, monkeypatch, **env):
    for name, value in {**fixture.env, **env}.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr(tempfile, 'tempdir', str(fixture.root / 'tmp'))
    return RESULT_CHECK.check_merged_result(fixture.feature, 'example/fixture', 'main', fixture.head)


def test_time_limit_stops_the_check_and_its_children(fixture, monkeypatch):
    stuck_check(fixture)
    monkeypatch.setattr(RESULT_CHECK, 'LIMIT_SECONDS', 2)
    check = check_in_process(fixture, monkeypatch)
    assert check['status'] == 'incomplete' and 'within 2 seconds' in check['notRun'][0], check
    assert_gone(fixture)


def test_stalled_fetch_is_stopped_and_does_not_block_the_merge(fixture, monkeypatch):
    fixture.diverge(shared={ENTRY: ONE_PART}, head={'parts/head': 'h'}, base={})
    fixture.push_from_elsewhere({'parts/base': 'b'})
    monkeypatch.setattr(RESULT_CHECK, 'REMOTE_SECONDS', 2)
    check = check_in_process(fixture, monkeypatch, FETCH_STALL='1')
    assert check['status'] == 'incomplete' and 'did not finish within 2 seconds' in check['notRun'][0], check
    assert_gone(fixture)


@pytest.mark.parametrize('number', [signal.SIGINT, signal.SIGTERM, signal.SIGHUP])
def test_interruption_removes_the_tree_and_children(fixture, number):
    stuck_check(fixture)
    program = ('import sys; from pathlib import Path; from task_pr_merge_check import check_merged_result; '
               'check_merged_result(Path(sys.argv[1]), "example/fixture", "main", sys.argv[2])')
    child = subprocess.Popen([sys.executable, '-c', program, str(fixture.feature), fixture.head],
                             env={**fixture.env, 'PYTHONPATH': str(AGENT)})
    deadline = time() + 30
    while not (fixture.root / 'pids').exists() and time() < deadline:
        sleep(0.05)
    child.send_signal(number)
    assert child.wait(timeout=30) == 128 + number
    assert_gone(fixture)
