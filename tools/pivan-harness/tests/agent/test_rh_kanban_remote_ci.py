import fcntl
import json
import subprocess
import sys

import pytest

from branch_health_store import Store
from remote_ci_fixture import SCRIPT, make_task, register_args


def run_cli(*args):
    return subprocess.run([sys.executable, str(SCRIPT), *map(str, args)], capture_output=True, text=True, check=False)


@pytest.mark.parametrize('with_workflow', [True, False])
def test_register_is_idempotent_and_needs_no_guessed_workflow(tmp_path, with_workflow):
    task = make_task(tmp_path)
    path = task / 'kanban.json'
    before = path.read_bytes()
    args = register_args(task)
    if not with_workflow:
        for flag in ('--workflow-name', '--workflow-path', '--required-check'):
            index = args.index(flag)
            del args[index:index + 2]
    args[args.index('--target-branch') + 1] = 'main'
    args[args.index('--target-ref') + 1] = 'refs/heads/main'
    first_result = run_cli(*args)
    args[args.index('--kind') + 1] = 'base'
    args[args.index('--required-sha') + 1] = ' '
    results = [first_result, run_cli(*args)]
    assert [result.returncode for result in results] == [0, 0]
    first, again = [json.loads(result.stdout) for result in results]
    assert first['changed'] and not again['changed']
    assert first['associationId'] == again['associationId']
    assert path.read_bytes() == before and 'remoteCi' not in json.loads(before)
    value = Store(tmp_path).load()
    assert list(value['repositories']) == ['example-org/repohub-gui']
    assert list(value['tasks']) == [first['associationId']]


def test_register_pr_json_uses_list_shape_for_multiple_items(tmp_path):
    task = make_task(tmp_path)
    pr_path = tmp_path / 'pr.json'
    prs = [dict(number=n, url=f'https://github.com/example-org/repohub-gui/pull/{n}', baseRefName='main',
                mergeCommit={'oid': 'b'*40}) for n in (42, 43)]
    pr_path.write_text(json.dumps(prs))
    result = run_cli('register-pr-json', '--task', task, '--pr-json', pr_path, '--kind', 'base')
    assert result.returncode == 0, result.stderr
    receipts = json.loads(result.stdout)
    assert len(receipts) == 2 and all(r['changed'] and r['kanban'] == str(task / 'kanban.json') for r in receipts)
    state = Store(tmp_path).load()
    assert [state['tasks'][r['associationId']] for r in receipts] == [
        dict(taskPath=str(task), repository='example-org/repohub-gui', pr=item['number'],
             prUrl=item['url'], base=item['baseRefName'], kind='delivery') for item in prs
    ]


def test_observe_emits_the_versioned_workspace_report(tmp_path):
    task = make_task(tmp_path)
    before = (task / 'kanban.json').read_bytes()
    result = run_cli('observe', '--workspace', tmp_path, '--refresh-metadata')
    assert result.returncode == 0, result.stderr
    report = json.loads(result.stdout)
    assert report['schemaVersion'] == 2 and report['workspace'] == str(tmp_path)
    assert report['summary']['enrolledRepositories'] == 0 and 'delegations' not in report
    assert (task / 'kanban.json').read_bytes() == before


@pytest.mark.parametrize('lock_name', ['remote-ci-operation.lock', 'remote-ci-control.lock'])
def test_held_operation_or_control_lock_refuses_in_the_registrar_process(tmp_path, lock_name):
    task = make_task(tmp_path, hosted_gate=True)
    path = task / 'kanban.json'
    before = path.read_bytes()
    lock_dir = tmp_path / 'scratch.noindex/E0007/T0679'
    lock_dir.mkdir(parents=True)
    with (lock_dir / lock_name).open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        result = run_cli(*register_args(task))
    assert result.returncode == 2 and result.stderr == ''
    assert json.loads(result.stdout) == dict(outcome='busy', reason='remote-ci-lock-held', kanban=str(path), lock=lock_name)
    assert path.read_bytes() == before
    assert 'example-org/repohub-gui' in Store(tmp_path).load()['repositories']


@pytest.mark.parametrize('which,expected', [
    ('repository', '--repository must be owner/name'),
    ('sha', 'required SHA is missing; refusing to invent remote-CI coverage identity'),
    ('workflow', 'at least one workflow identity field is required'),
    ('pr-contract', 'Repository monitoring enrolled; explicit hosted-CI gate still requires a provider-bound workflow contract'),
])
def test_operator_wording(tmp_path, which, expected):
    task = make_task(tmp_path, hosted_gate=True)
    path = task / 'kanban.json'
    before = path.read_bytes()
    args = register_args(task)
    if which == 'pr-contract':
        pr = dict(number=42, url='https://github.com/example-org/repohub-gui/pull/42', headRefName='feature',
                  headRefOid='a'*40, baseRefName='main')
        pr_path = tmp_path / 'pr.json'
        pr_path.write_text(json.dumps(pr))
        args = ['register-pr-json', '--task', task, '--pr-json', pr_path, '--kind', 'feature']
    elif which == 'workflow':
        for flag in ('--workflow-name', '--workflow-path'):
            index = args.index(flag)
            del args[index:index + 2]
    else:
        flag, value = ('--repository', 'no-owner') if which == 'repository' else ('--required-sha', ' ')
        args[args.index(flag) + 1] = value
    result = run_cli(*args)
    assert (result.returncode, result.stdout, result.stderr) == (1, '', expected + '\n')
    assert path.read_bytes() == before
    if which == 'pr-contract':
        assert 'example-org/repohub-gui' in Store(tmp_path).load()['repositories']
