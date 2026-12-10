from datetime import datetime
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from time import time

import pytest
from test_rh_kanban_remote_ci import canonical

PACKAGE = Path(__file__).resolve().parents[2]
SCRIPT = PACKAGE / "runtime/agent/rh-task-pr-merge.py"
SPEC = importlib.util.spec_from_file_location("foreground_merge_policy", SCRIPT)
POLICY = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(POLICY)

FAKE_GH = r'''#!/bin/bash
# Provider responses are prepared by the test, not decoded in a new Python
# interpreter for every view. Keep real subprocesses and all provider outcomes.
printf '%s\0' "$#" "${GH_REPO:-}" "${GH_HOST:-}" "$@" >> "$FIXTURE/gh.log"
mode=${MODE:-}
merged=false
if [[ -f $FIXTURE/merged || $mode == already ]]; then merged=true; fi
if [[ $1 == pr && $2 == merge ]]; then
    case $mode in
        rejected) echo 'protection refused' >&2; exit 1 ;;
        queued) echo 'required status check pending' >&2; exit 1 ;;
    esac
    touch "$FIXTURE/merged"
    if [[ $mode == change-origin ]]; then
        "$REAL_GIT" -C "$FIXTURE/primary with spaces" remote set-url origin https://github.com/other/repo.git || exit $?
    fi
    if [[ $mode == transport ]]; then echo 'transport failed after merge' >&2; exit 1; fi
    exit 0
fi
if [[ $1 == api ]]; then
    case $2 in
        */branches/*) echo 'HTTP 403 configuration unavailable' >&2; exit 1 ;;
    esac
    case $2 in
        */rules/branches/*) response=rules ;;
        */protection) response=protection ;;
        */branches/*) response=branch ;;
        */git/trees/*) response=tree ;;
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

FAKE_GIT = r'''#!/bin/bash
# Count + NUL-delimited arguments preserve empty arguments and spaces/newlines
# without a Python startup for every command. Only fetch's remote is redirected.
printf '%s\0' "$#" "$@" >> "$FIXTURE/git.log"
args=("$@")
fetch=false
for ((i=0; i<${#args[@]}; i++)); do
    if [[ ${args[i]} == fetch ]]; then fetch=true; fi
    if $fetch && [[ ${args[i]} == origin ]]; then args[i]="$FIXTURE/remote.git"; fi
done
if $fetch; then
    if [[ -n ${FETCH_FAIL:-} ]]; then echo 'fetch failed' >&2; exit 1; fi
    if [[ -n ${DIRTY_DURING_FETCH:-} ]]; then
        printf 'preserve\n' > "$FIXTURE/primary with spaces/concurrent"
    fi
    if [[ ${DIRTY_TASK_DURING:-} == fetch ]]; then
        printf 'concurrent task update\n' > "$FIXTURE/primary with spaces/$TASK_CHECKLIST"
    fi
fi
for arg in "$@"; do
    if [[ $arg == merge && -n ${UPDATE_FAIL:-} ]]; then echo 'update failed' >&2; exit 1; fi
    if [[ $arg == merge && ${DIRTY_TASK_DURING:-} == post-update ]]; then
        "$REAL_GIT" "$@" || exit $?
        printf 'concurrent task update\n' > "$FIXTURE/primary with spaces/$TASK_CHECKLIST"
        exit $?
    fi
done
if $fetch && [[ -n ${OVERWRITE_FETCH_HEAD:-} ]]; then
    "$REAL_GIT" "${args[@]}"
    status=$?
    printf '%s\n' ffffffffffffffffffffffffffffffffffffffff > "$FIXTURE/primary with spaces/.git/FETCH_HEAD"
    exit "$status"
fi
exec "$REAL_GIT" "${args[@]}"
'''


class Fixture:
    packet = Path('epics/E0005-fixture/T1975-example')

    def __init__(self, root, *, workspace_primary=False):
        self.root = root
        self.primary = root / "primary with spaces"
        self.feature = root / "task worktree with spaces"
        self.remote = root / "remote.git"
        self.real_git = shutil.which("git")
        self.git(root, "init", "--bare", str(self.remote))
        self.git(root, "clone", str(self.remote), str(self.primary))
        self.git(self.primary, "switch", "-c", "main")
        self.git(self.primary, "config", "user.name", "Fixture")
        self.git(self.primary, "config", "user.email", "fixture@example.invalid")
        (self.primary / "file").write_text("before\n")
        if workspace_primary:
            (self.primary / 'AGENTS.md').write_text('Synthetic workspace\n')
            (self.primary / self.packet).mkdir(parents=True)
            (self.primary / self.packet / 'checklist.md').write_text('Original checklist\n')
            (self.primary / self.packet / 'trace.md').write_text('Original trace\n')
        self.git(self.primary, "add", ".")
        self.git(self.primary, "commit", "-m", "before")
        self.before = self.git(self.primary, "rev-parse", "HEAD")
        self.git(self.primary, "push", "origin", "main")
        self.git(self.primary, "worktree", "add", "-b", "task", str(self.feature))
        (self.feature / "file").write_text("merged\n")
        self.git(self.feature, "commit", "-am", "merged")
        self.head = self.git(self.feature, "rev-parse", "HEAD")
        self.git(self.feature, "push", "origin", "HEAD:main")
        self.git(self.primary, "remote", "set-url", "origin", "https://github.com/example/fixture.git")
        bin_dir = root / "bin"
        bin_dir.mkdir()
        for name, content in (("gh", FAKE_GH), ("git", FAKE_GIT)):
            path = bin_dir / name
            path.write_text(content)
            path.chmod(0o755)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(("PIVAN_", "GIT_", "GH_")) and k != "BASH_ENV"}
        self.env.update(PATH=f"{bin_dir}{os.pathsep}{os.environ['PATH']}", FIXTURE=str(root),
                        REAL_GIT=self.real_git, HEAD_SHA=self.head, MERGE_SHA=self.head,
                        TASK_CHECKLIST=str(self.packet / 'checklist.md'))
        self.script = SCRIPT
        from saved_ci_fixtures import workspace, record
        self.task = workspace(root / 'workspace', record(checks=[dict(context='Fixture CI', appId=1)]))
        self.env.update(PIVAN_WORKSPACE_ROOT=str(self.task.parents[2]), PIVAN_TASK_PATH=str(self.task))

    def git(self, repo, *args):
        return subprocess.run([self.real_git, "-C", str(repo), *args], capture_output=True,
                              text=True, check=True).stdout.strip()

    def invoke(self, *args, **env):
        environment = {**self.env, **env}
        initial = dict(number=42, url='https://github.com/example/fixture/pull/42',
                       state='OPEN', headRefOid=environment['HEAD_SHA'], headRefName='task', baseRefName='main',
                       isDraft=False, mergeStateStatus='CLEAN', reviewDecision='',
                       statusCheckRollup=[], mergeCommit=None, mergedAt=None)
        merged = {**initial, 'state': 'MERGED',
                  'mergeCommit': {'oid': environment['MERGE_SHA']}, 'mergedAt': '2026-10-14T10:00:00Z'}
        overrides = json.loads(environment.get('PR_OVERRIDES', '{}'))
        opened = {**initial, **overrides}
        final = {**opened, **json.loads(environment.get('FINAL_PR_OVERRIDES', '{}'))}
        for name, response in [('initial', initial), ('open', opened), ('final', final),
                               ('merged', {**merged, **overrides})]:
            (self.root / f'pr-{name}.json').write_text(json.dumps(response))
        from saved_ci_fixtures import catalog, record
        names = [item.get('name') or item.get('context') or 'test' for item in
                 (overrides.get('statusCheckRollup', initial['statusCheckRollup']) or [{'name': 'Fixture CI'}])]
        catalog_path = self.task.parent / 'repos.json'
        value = (json.loads(environment['SAVED_SETUP']) if 'SAVED_SETUP' in environment else
                 record(base=overrides.get('baseRefName', 'main'), checks=[dict(context=name, appId=1) for name in names]))
        if environment.get('SAVED_SETUP_LEGACY') == '1':
            value = {**value, 'acquiredAt': '2026-01-01T00:00:00Z', 'source': 'legacy', 'limitations': ''}
            catalog_path.write_text(catalog(value).replace('"schemaVersion": 2', '"schemaVersion": 1'))
        else:
            catalog_path.write_text(catalog(value))
        workspace_root = self.task.parents[2]
        self.git(workspace_root, 'add', '.')
        self.git(workspace_root, 'commit', '--allow-empty', '-m', 'reviewed fixture expectations')
        from hosted_check_fixtures import no_workflows
        provider = no_workflows({**initial, **overrides})
        endpoints = {'branch': 'repos/example/fixture/branches/main',
                     'protection': 'repos/example/fixture/branches/main/protection',
                     'rules': 'repos/example/fixture/rules/branches/main?per_page=100&page=1',
                     'tree': 'repos/example/fixture/git/trees/' + self.head + '?recursive=1',
                     'pull': 'repos/example/fixture/pulls/42',
                     'suite': 'repos/example/fixture/check-suites/10',
                     'checks': 'repos/example/fixture/commits/' + self.head + '/check-runs?filter=latest&per_page=100&page=1',
                     'statuses': 'repos/example/fixture/commits/' + self.head + '/statuses?per_page=100&page=1'}
        for name, endpoint in endpoints.items():
            (self.root / f'provider-{name}.json').write_text(json.dumps(provider(['api', endpoint])))
        for check in provider(['api', endpoints['checks']])['check_runs']:
            endpoint = 'repos/example/fixture/check-runs/' + str(check['id'])
            (self.root / f"provider-check-{check['id']}.json").write_text(json.dumps(provider(['api', endpoint])))
        if environment.get('CI_EMPTY'):
            (self.root / 'provider-checks.json').write_text(json.dumps(dict(total_count=0, check_runs=[])))
        result = subprocess.run([sys.executable, str(self.script), "--repo", str(self.feature),
                                 "--pr", "42", "--head", self.head, "--squash", *args],
                                env=environment, capture_output=True, text=True)
        assert result.stdout, result.stderr
        self.stderr = result.stderr
        return result.returncode, json.loads(result.stdout)

    def kanban(self, *, existing=False):
        path = self.task / 'kanban.json'
        self.recorded_pr = dict(number=42, url='https://github.com/example/fixture/pull/42',
                                state='OPEN', ci='pending', taskLink=str(self.task))
        row = dict(name='local-label', baseBranch='main', featureBranch='task', deployTarget=None,
                   pullRequests=[self.recorded_pr] if existing else [])
        path.write_text(json.dumps({**canonical(), 'repositories': [row]}))
        return path

    def calls(self, name):
        path = self.root / f"{name}.log"
        if not path.exists():
            return []
        fields = iter(path.read_bytes().split(b'\0')[:-1])
        records = []
        for count in fields:
            prefix = [next(fields).decode() for _ in range(2)] if name == 'gh' else []
            arguments = [next(fields).decode() for _ in range(int(count))]
            records.append(dict(args=arguments, GH_REPO=prefix[0] or None, GH_HOST=prefix[1] or None)
                           if name == 'gh' else arguments)
        return records

    def merges(self):
        return [call['args'] for call in self.calls('gh') if call['args'][:2] == ['pr', 'merge']]


@pytest.fixture
def fixture(tmp_path):
    return Fixture(tmp_path)


@pytest.fixture
def workspace_primary(tmp_path):
    return Fixture(tmp_path, workspace_primary=True)


@pytest.mark.parametrize('existing,hosted', [(True, True), (False, True), (False, False)])
def test_confirmed_merge_records_exact_head_ci(fixture, existing, hosted):
    from saved_ci_fixtures import record
    path = fixture.kanban(existing=existing)
    expected = json.loads(path.read_text())
    setup = record(hosted=hosted, checks=[dict(context='Fixture CI', appId=1)] if hosted else [])
    code, result = fixture.invoke('--task', str(fixture.task), SAVED_SETUP=json.dumps(setup),
                                  CI_EMPTY='' if hosted else '1')
    assert code == 0, (result, fixture.stderr)
    assert result['merge']['status'] == 'merged'
    assert result['merge']['hostedChecks']['target']['headRefOid'] == fixture.head
    ci = 'success' if hosted else 'not expected (hostedCi false)'
    expected['repositories'][0]['pullRequests'] = [{**fixture.recorded_pr, 'state': 'MERGED', 'ci': ci}]
    assert json.loads(path.read_text()) == expected
    before = path.read_bytes()
    code, result = fixture.invoke('--task', str(fixture.task))
    assert code == 0, (result, fixture.stderr)
    assert result['merge']['status'] == 'already-merged'
    assert path.read_bytes() == before
    assert len(fixture.merges()) == 1


def real_git_path(fixture):
    bin_dir = fixture.root / 'bin-real-git'
    bin_dir.mkdir()
    (bin_dir / 'gh').write_text(FAKE_GH)
    (bin_dir / 'gh').chmod(0o755)
    (bin_dir / 'git').symlink_to(fixture.real_git)
    return f"{bin_dir}{os.pathsep}{os.environ['PATH']}"


@pytest.mark.parametrize('existing', [True, False])
def test_confirmed_merge_records_the_change_size_on_the_pr_entry_and_never_fails_the_merge(fixture, existing):
    path = fixture.kanban(existing=existing)
    code, result = fixture.invoke('--task', str(fixture.task), '--skip-main-sync', PATH=real_git_path(fixture))
    assert code == 0, (result, fixture.stderr)
    assert result['merge']['status'] == 'merged'
    assert result['changeSize']['record'] == 'recorded'
    entry = json.loads(path.read_text())['repositories'][0]['pullRequests'][0]
    assert entry['state'] == 'MERGED' and entry['changeSize']['mergeCommit'] == fixture.head
    assert entry['changeSize']['baseCommit'] == fixture.before
    assert entry['changeSize']['totals']['all']['files'] == 1
    assert any('comment not posted' in line for line in result['changeSize']['warnings'])


def test_change_size_failure_leaves_merge_result_and_exit_code_untouched(fixture):
    path = fixture.kanban(existing=True)
    code, result = fixture.invoke('--task', str(fixture.task), '--skip-main-sync')
    assert code == 0, (result, fixture.stderr)
    assert result['merge']['status'] == 'merged'
    assert result['changeSize']['record'] == 'failed' and result['changeSize']['warnings']
    assert 'changeSize' not in json.loads(path.read_text())['repositories'][0]['pullRequests'][0]
    assert 'WARNING: change-size measurement failed' in fixture.stderr


def test_already_merged_without_check_evidence_does_not_invent_ci(fixture):
    path = fixture.kanban()
    code, result = fixture.invoke('--skip-main-sync', MODE='already')
    assert code == 0, (result, fixture.stderr)
    assert result['merge']['status'] == 'already-merged'
    assert json.loads(path.read_text())['repositories'][0]['pullRequests'] == [
        {**fixture.recorded_pr, 'state': 'MERGED', 'ci': None}]
    assert not fixture.merges()


@pytest.mark.parametrize('mode,status', [('rejected', 'not-merged'), ('post-query-failed', 'unknown')])
def test_unconfirmed_merge_does_not_write_pr_metadata(fixture, mode, status):
    path = fixture.kanban(existing=True)
    before = path.read_bytes()
    code, result = fixture.invoke(MODE=mode)
    assert code == 1
    assert result['merge']['status'] == status
    assert path.read_bytes() == before


def test_record_write_failure_preserves_merge_and_sync(fixture):
    path = fixture.kanban(existing=True)
    before = path.read_bytes()
    scratch = fixture.task.parents[2] / 'scratch.noindex'
    scratch.mkdir()
    (scratch / '.pivan-maintenance').touch()
    code, result = fixture.invoke()
    assert code == 3
    assert result['merge']['status'] == 'merged'
    assert result['merge']['commit'] == fixture.head
    assert result['sync']['status'] == 'updated'
    assert 'Kanban PR recording failed' in fixture.stderr
    assert f"--pr-url {result['url']} --pr-state MERGED" in fixture.stderr
    assert '--repo local-label --feature-branch task' in fixture.stderr
    assert 'pivan-harness kanban-pr-record' in fixture.stderr
    assert 'kanban-transition' not in fixture.stderr
    assert '--pr-ci success' in fixture.stderr
    assert path.read_bytes() == before
    assert len(fixture.merges()) == 1


def test_git_proxy_preserves_empty_and_multiline_arguments_and_failure(fixture):
    arguments = ['-C', str(fixture.primary), 'rev-parse', '--verify', 'missing\nrevision', '']
    result = subprocess.run([str(fixture.root / 'bin/git'), *arguments], env=fixture.env,
                            capture_output=True, text=True)
    assert result.returncode != 0
    assert fixture.calls('git') == [arguments]


def test_default_update_dirty_feature_is_preserved_and_repeat_is_noop(fixture):
    (fixture.feature / "untracked").write_text("task work\n")
    code, report = fixture.invoke(GH_REPO="wrong/repo", GH_HOST="wrong.example", GIT_DIR="/nonexistent",
                                  GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="core.worktree",
                                  GIT_CONFIG_VALUE_0="/not-the-selected-primary")
    assert code == 0, report
    assert report['merge']['status'] == 'merged'
    assert 'mergeGate' not in report['merge']
    assert report['sync']['status'] == 'updated'
    assert report['sync']['before'] == fixture.before
    assert report['sync']['after'] == report['sync']['fetched'] == fixture.head
    assert fixture.git(fixture.feature, 'rev-parse', 'HEAD') == fixture.head
    assert (fixture.feature / 'untracked').read_text() == 'task work\n'
    assert all(call['GH_REPO'] is None and call['GH_HOST'] is None for call in fixture.calls('gh'))
    assert fixture.merges() == [['pr', 'merge', '42', '--repo', 'example/fixture', '--squash', '--match-head-commit', fixture.head]]
    code, report = fixture.invoke()
    assert code == 0 and report['merge']['status'] == 'already-merged'
    assert report['sync']['status'] == 'already-current'
    assert len(fixture.merges()) == 1


@pytest.mark.parametrize('unsafe', ['unstaged', 'staged', 'untracked', 'detached', 'off-base', 'ahead', 'diverged',
                                    'operation', 'index-lock', 'branch-lock', 'wrong-origin'])
def test_primary_refusals_preserve_work(fixture, unsafe):
    if unsafe in ('unstaged', 'staged'):
        (fixture.primary / 'file').write_text('local work\n')
        if unsafe == 'staged':
            fixture.git(fixture.primary, 'add', 'file')
    elif unsafe == 'untracked':
        (fixture.primary / 'untracked').write_text('local work\n')
    elif unsafe == 'detached':
        fixture.git(fixture.primary, 'switch', '--detach')
    elif unsafe == 'off-base':
        fixture.git(fixture.primary, 'switch', '-c', 'other')
    elif unsafe in ('ahead', 'diverged'):
        if unsafe == 'ahead':
            fixture.git(fixture.primary, 'merge', '--ff-only', fixture.head)
        (fixture.primary / 'local').write_text('local commit\n')
        fixture.git(fixture.primary, 'add', 'local')
        fixture.git(fixture.primary, 'commit', '-m', 'local')
    elif unsafe in ('operation', 'index-lock', 'branch-lock'):
        path = {'operation': 'MERGE_HEAD', 'index-lock': 'index.lock', 'branch-lock': 'refs/heads/main.lock'}[unsafe]
        (fixture.primary / '.git' / path).write_text(fixture.head + '\n')
    else:
        fixture.git(fixture.primary, 'remote', 'set-url', 'origin', 'https://github.com/other/repo.git')
    before = fixture.git(fixture.primary, 'rev-parse', 'HEAD')
    file_before = (fixture.primary / 'file').read_bytes()
    code, report = fixture.invoke()
    assert code != 0
    if unsafe == 'wrong-origin':
        assert not fixture.merges()
    else:
        assert report['merge']['status'] == 'merged'
        assert report['sync']['status'] in ('blocked', 'failed')
        assert len(fixture.merges()) == 1
    assert fixture.git(fixture.primary, 'rev-parse', 'HEAD') == before
    assert (fixture.primary / 'file').read_bytes() == file_before


def test_task_state_wait_preserves_head_index_and_working_files_then_recovers(workspace_primary):
    fixture = workspace_primary
    primary = fixture.primary
    checklist = fixture.packet / 'checklist.md'
    trace = fixture.packet / 'trace.md'
    (primary / checklist).write_text('staged update\n')
    fixture.git(primary, 'add', '--', str(checklist))
    (primary / checklist).write_text('further update\n')
    (primary / trace).write_text('unstaged update\n')
    index = (primary / '.git/index').read_bytes()

    code, report = fixture.invoke(GIT_DIR='/nonexistent')
    assert code == 2, report
    assert report['merge']['status'] == 'merged'
    assert report['merge']['state'] == 'MERGED' and report['merge']['commit'] == fixture.head
    sync = report['sync']
    assert sync['status'] == 'awaiting-operational-sync'
    assert sync['paths'] == [str(checklist), str(trace)]
    assert 'If Automatic workspace Git sync is enabled and can persist' in sync['recovery']
    assert 'same already-merged PR' in sync['recovery']
    assert sync['fetched'] is sync['after'] is None
    calls = fixture.calls('git')
    assert sum(str(primary) in call and 'status' in call for call in calls) == 1
    assert not any('fetch' in call or 'merge' in call for call in calls)
    assert fixture.git(primary, 'rev-parse', 'HEAD') == fixture.before
    assert (primary / '.git/index').read_bytes() == index
    assert (primary / checklist).read_text() == 'further update\n'
    assert (primary / trace).read_text() == 'unstaged update\n'

    fixture.git(primary, 'restore', '--source=HEAD', '--staged', '--worktree', '--', str(checklist), str(trace))
    code, report = fixture.invoke()
    assert code == 0 and report['merge']['status'] == 'already-merged', report
    assert report['sync']['status'] == 'updated'
    assert report['sync']['after'] == fixture.git(primary, 'rev-parse', 'HEAD') == fixture.head
    assert len(fixture.merges()) == 1


@pytest.mark.parametrize('other', ['file', '.lock', 'symlink', 'submodule'])
def test_other_dirt_does_not_get_task_state_wait(workspace_primary, other):
    fixture = workspace_primary
    primary = fixture.primary
    checklist = primary / fixture.packet / 'checklist.md'
    if other == 'submodule':
        fixture.git(primary, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-b', 'main',
                    str(fixture.remote), 'nested')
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
    before = fixture.git(primary, 'rev-parse', 'HEAD')
    code, report = fixture.invoke()
    assert code == 2 and report['merge']['status'] == 'merged', report
    assert report['sync']['status'] == 'blocked' and 'paths' not in report['sync']
    assert report['sync']['reason'] == 'primary has staged/unstaged/untracked work; preserve and resolve it explicitly'
    assert fixture.git(primary, 'rev-parse', 'HEAD') == before
    assert not any('fetch' in call or 'merge' in call for call in fixture.calls('git'))


@pytest.mark.parametrize('stage', ['fetch', 'post-update'])
def test_task_state_dirt_is_a_wait_only_before_update(workspace_primary, stage):
    fixture = workspace_primary
    code, report = fixture.invoke(DIRTY_TASK_DURING=stage)
    assert code == 2 and report['merge']['status'] == 'merged', report
    assert report['sync']['fetched'] == fixture.head
    checklist = fixture.packet / 'checklist.md'
    assert (fixture.primary / checklist).read_text() == 'concurrent task update\n'
    actual = fixture.git(fixture.primary, 'rev-parse', 'HEAD')
    if stage == 'fetch':
        assert report['sync']['status'] == 'awaiting-operational-sync'
        assert report['sync']['paths'] == [str(checklist)]
        assert actual == fixture.before
    else:
        assert report['sync']['status'] == 'failed' and 'paths' not in report['sync']
        assert actual == fixture.head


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
    assert code == 0, report
    assert report['sync']['status'] == 'skipped-by-option'
    assert report['sync']['primary'] is None
    assert not any('fetch' in call or 'merge' in call for call in fixture.calls('git'))


@pytest.mark.parametrize('env', [{'FETCH_FAIL': '1'}, {'UPDATE_FAIL': '1'}, {'DIRTY_DURING_FETCH': '1'}, {'MERGE_SHA': 'f' * 40}])
def test_partial_failure_keeps_confirmed_merge(fixture, env):
    code, report = fixture.invoke(**env)
    assert code == 2, report
    assert report['merge']['status'] == 'merged'
    assert report['sync']['status'] == 'failed'
    assert fixture.git(fixture.primary, 'rev-parse', 'HEAD') == fixture.before
    assert 'already-merged' in report['sync']['recovery']
    assert len(fixture.merges()) == 1


PROVIDER_REFUSALS = [
    {'headRefOid': 'f' * 40}, {'baseRefName': 'other'}, {'url': 'https://github.com/other/repo/pull/42'},
    {'number': 43}, {'isDraft': True}, {'reviewDecision': 'CHANGES_REQUESTED'}, {'reviewDecision': 'REVIEW_REQUIRED'},
    {'mergeStateStatus': 'DIRTY'}, {'mergeStateStatus': 'BLOCKED'}, {'mergeStateStatus': 'UNKNOWN'},
    {'state': 'CLOSED'}, {'state': 'UNKNOWN'}, {'statusCheckRollup': None},
    {'statusCheckRollup': [{'conclusion': 'FAILURE'}]}, {'statusCheckRollup': [{'state': 'ERROR'}]},
]


@pytest.mark.parametrize('overrides', PROVIDER_REFUSALS[:-2])
def test_provider_decisions_use_plain_metadata(monkeypatch, overrides):
    metadata = dict(number=42, url='https://github.com/example/fixture/pull/42', state='OPEN',
                    headRefOid='a' * 40, baseRefName='main', isDraft=False, reviewDecision='',
                    mergeStateStatus='CLEAN', statusCheckRollup=[])
    metadata.update(overrides)
    calls = []
    def provider(args, cwd):
        calls.append(args)
        return subprocess.CompletedProcess(args, 0, json.dumps(metadata), '')
    monkeypatch.setattr(POLICY, 'run', provider)
    with pytest.raises(POLICY.Refusal):
        actual, observed_at = POLICY.view(None, 'example/fixture', 42, 'a' * 40, 'main')
        POLICY.merge_gates(actual, check='final', observed_at=observed_at)
    assert len(calls) == 1
    assert calls[0][:5] == ['gh', 'pr', 'view', '42', '--repo']


@pytest.mark.parametrize('overrides', [PROVIDER_REFUSALS[i] for i in (0, 4, 13)])
def test_provider_gates_no_mutation(fixture, overrides):
    code, report = fixture.invoke(PR_OVERRIDES=json.dumps(overrides))
    assert code == 1, report
    assert fixture.merges() == []
    assert report['sync']['status'] == 'not-attempted'
    assert fixture.git(fixture.primary, 'rev-parse', 'HEAD') == fixture.before


@pytest.mark.parametrize('state,check,view_count', [('DIRTY', 'initial', 1), ('UNKNOWN', 'recheck', 2),
                                                   ('BLOCKED', 'final', 3), (None, 'initial', 1)])
def test_merge_gate_reports_bound_observation_without_mutation(fixture, state, check, view_count):
    marker = 'fixture-sensitive-value'
    overrides = {'unusedProviderField': marker}
    state_override = {'mergeStateStatus': state if state is not None else marker}
    if check != 'final':
        overrides.update(state_override)
    before = time()
    code, report = fixture.invoke(
        MODE='move-on-recheck' if check == 'recheck' else '',
        PR_OVERRIDES=json.dumps(overrides),
        FINAL_PR_OVERRIDES=json.dumps(state_override if check == 'final' else {}),
        GH_TOKEN=marker,
    )
    assert code == 1, report
    assert report['merge']['status'] == 'not-merged'
    assert report['merge']['reason'].startswith('PR conflict/protection/unknown mergeability gate')
    assert report['sync']['status'] == 'not-attempted'
    gate = report['merge']['mergeGate'].copy()
    observed_at = gate.pop('observedAt')
    assert observed_at.endswith('Z')
    assert before - 0.001 <= datetime.fromisoformat(observed_at.replace('Z', '+00:00')).timestamp() <= time()
    assert gate == {'mergeStateStatus': state, 'check': check, 'pr': 42, 'base': 'main', 'head': fixture.head}
    if check == 'final':
        assert report['merge']['hostedChecks']['state'] == 'success'
    assert len([call for call in fixture.calls('gh') if call['args'][:2] == ['pr', 'view']]) == view_count
    assert not fixture.merges()
    output = json.dumps(report)
    assert marker not in output and str(fixture.root) not in output
    assert fixture.git(fixture.primary, 'rev-parse', 'HEAD') == fixture.before


def test_protection_pending_refusal_remains_distinguishable_for_exact_handoff(fixture):
    code, report = fixture.invoke(PR_OVERRIDES=json.dumps({
        'mergeStateStatus': 'BLOCKED',
        'statusCheckRollup': [{'name': 'required', 'status': 'IN_PROGRESS', 'conclusion': None}],
    }))
    assert code == 1 and not fixture.merges()
    assert report['merge']['hostedChecks']['state'] == 'pending'
    assert 'mergeGate' not in report['merge']
    assert 'required status checks pending' in report['merge']['reason']


def test_head_movement_on_fresh_recheck(fixture):
    code, report = fixture.invoke(MODE='move-on-recheck', PR_OVERRIDES=json.dumps({'headRefOid': 'f' * 40}))
    assert code == 1 and not fixture.merges()
    assert 'head/base changed' in report['merge']['reason']
    assert 'mergeGate' not in report['merge']


@pytest.mark.parametrize('mode,code,status,count', [('query-failed', 1, 'not-merged', 0), ('post-query-failed', 1, 'unknown', 1),
                                                 ('rejected', 1, 'not-merged', 1), ('queued', 1, 'not-merged', 1),
                                                 ('transport', 0, 'merged', 1), ('already', 0, 'already-merged', 0)])
def test_provider_outcomes_not_process_exit_alone(fixture, mode, code, status, count):
    actual, report = fixture.invoke(MODE=mode)
    assert actual == code, report
    assert report['merge']['status'] == status
    assert len(fixture.merges()) == count


def test_url_selector_mismatch_is_rejected_before_provider(fixture):
    code, report = fixture.invoke('--pr', 'https://github.com/other/repo/pull/42')
    assert code == 1 and not fixture.calls('gh')
    assert report['sync']['status'] == 'not-attempted'


def test_same_repo_url_and_explicit_non_main_base(fixture):
    fixture.git(fixture.primary, 'branch', '-m', 'main', 'delivery')
    fixture.git(fixture.feature, 'push', str(fixture.remote), 'HEAD:delivery')
    code, report = fixture.invoke('--pr', 'https://github.com/example/fixture/pull/42', '--base', 'delivery',
                                  PR_OVERRIDES=json.dumps({'baseRefName': 'delivery'}))
    assert code == 0, report
    assert report['sync']['base'] == 'delivery' and report['sync']['after'] == fixture.head


def test_copied_package_behavior_smoke(workspace_primary):
    fixture = workspace_primary
    copied = fixture.root / 'copied package'
    shutil.copytree(PACKAGE, copied, ignore=shutil.ignore_patterns('tests', '__pycache__', '.pytest_cache'))
    fixture.script = copied / 'runtime/agent/rh-task-pr-merge.py'
    code, report = fixture.invoke()
    assert code == 0 and report['sync']['status'] == 'updated'
    code, report = fixture.invoke('--skip-main-sync')
    assert code == 0 and report['sync']['status'] == 'skipped-by-option'
    checklist = fixture.packet / 'checklist.md'
    (fixture.primary / checklist).write_text('task update\n')
    code, report = fixture.invoke()
    assert code == 2 and report['merge']['status'] == 'already-merged'
    assert report['sync']['status'] == 'awaiting-operational-sync'
    assert report['sync']['paths'] == [str(checklist)]
    (fixture.primary / 'file').write_text('local work\n')
    code, report = fixture.invoke()
    assert code == 2 and report['merge']['status'] == 'already-merged'
    assert report['sync']['status'] == 'blocked'


def test_origin_changed_after_merge_is_partial_not_retargeted(fixture):
    code, report = fixture.invoke(MODE='change-origin')
    assert code == 2 and report['merge']['status'] == 'merged'
    assert report['sync']['status'] == 'blocked'
    assert 'origin identity changed' in report['sync']['reason']
    assert fixture.git(fixture.primary, 'rev-parse', 'HEAD') == fixture.before


def test_fetch_receipt_not_mutable_fetch_head(fixture):
    code, report = fixture.invoke(OVERWRITE_FETCH_HEAD='1')
    assert code == 0, report
    assert report['sync']['fetched'] == report['sync']['after'] == fixture.head
    assert (fixture.primary / '.git/FETCH_HEAD').read_text().strip() == 'f' * 40
    fetch = next(call for call in fixture.calls('git') if 'fetch' in call)
    assert '--refmap=' in fetch and '--no-prune' in fetch


def test_bare_common_directory_has_no_primary_and_skip_still_works(fixture):
    fixture.git(fixture.remote, 'remote', 'add', 'origin', 'https://github.com/example/fixture.git')
    source = fixture.root / 'bare-owned feature'
    fixture.git(fixture.remote, 'worktree', 'add', '--detach', str(source), fixture.head)
    code, report = fixture.invoke('--repo', str(source))
    assert code == 2 and report['merge']['status'] == 'merged'
    assert report['sync']['status'] == 'blocked'
    assert 'primary' in report['sync']['reason']
    code, report = fixture.invoke('--repo', str(source), '--skip-main-sync')
    assert code == 0 and report['merge']['status'] == 'already-merged'
    assert fixture.git(fixture.primary, 'rev-parse', 'HEAD') == fixture.before


@pytest.mark.parametrize('kind', ['held', 'symlink', 'hardlink', 'fifo'])
def test_sync_lock_preserves_primary(fixture, kind):
    import fcntl
    lock = fixture.primary / '.git/pivan-primary-sync.lock'
    fd = None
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
        assert code == 2 and report['merge']['status'] == 'merged'
        assert report['sync']['status'] == 'blocked'
        assert fixture.git(fixture.primary, 'rev-parse', 'HEAD') == fixture.before
        assert (fixture.primary / 'file').read_text() == 'before\n'
    finally:
        if fd is not None:
            os.close(fd)


@pytest.mark.parametrize('metadata', [{'mergeCommit': 'invalid'}, {'mergeCommit': {}}, {'mergedAt': None}])
def test_malformed_merged_metadata_does_not_crash_or_sync(fixture, metadata):
    code, report = fixture.invoke(MODE='already', PR_OVERRIDES=json.dumps(metadata))
    assert code == 1 and report['sync']['status'] == 'not-attempted'
    assert not fixture.merges()


def test_unrelated_repo_and_task_refs_untouched(fixture):
    other = fixture.root / 'unrelated'
    fixture.git(fixture.root, 'init', '-b', 'main', str(other))
    (other / 'untracked').write_text('preserve\n')
    refs = fixture.git(fixture.feature, 'show-ref', '--heads')
    code, report = fixture.invoke()
    assert code == 0 and report['sync']['status'] == 'updated'
    assert (other / 'untracked').read_text() == 'preserve\n'
    assert f'{fixture.head} refs/heads/task' in refs
    assert f'{fixture.head} refs/heads/task' in fixture.git(fixture.feature, 'show-ref', '--heads')
