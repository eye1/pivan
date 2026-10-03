"""Real source/helper/Git slice inside disposable native completion rehearsal.

Only provider/PR facts are fixture substitutions. No native consent is minted.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

from task_chain_fixture import cli
from task_successor_rpc_driver import append


def git(root, *args):
    environment = {key: value for key, value in os.environ.items()
                   if not key.startswith(('GIT_', 'PIVAN_')) and key not in ('PI_SESSION_FILE', 'BASH_ENV')}
    return subprocess.run(['git', '-C', str(root), *args], env=environment,
                          capture_output=True, text=True, check=True, timeout=15).stdout.strip()


def setup(root, task):
    source = root / 'scenario/source'
    source.mkdir()
    git(source, 'init', '-b', 'main')
    git(source, 'config', 'user.name', 'Fixture')
    git(source, 'config', 'user.email', 'fixture@example.com')
    (source / 'source.txt').write_text('unrepaired source\n')
    git(source, 'add', '.')
    git(source, 'commit', '-m', 'Baseline disposable source')
    git(source, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
    git(source, 'checkout', '-b', 'feature')
    git(source, 'remote', 'add', 'origin', 'https://github.com/fixture/fixture.git')
    path = task / 'kanban.json'
    metadata = json.loads(path.read_text())
    metadata['repositories'] = [{'name': 'fixture', 'baseBranch': 'main', 'featureBranch': 'feature', 'deployTarget': None, 'pullRequests': []}]
    path.write_text(json.dumps(metadata))
    (root / 'source-integration').touch()


def qualify(workspace, root, task):
    source = root / 'scenario/source'
    scratch = workspace / 'tmp/E9999/T0001'
    aliases = scratch / 'source-worktrees'
    aliases.mkdir(parents=True, exist_ok=True)
    (aliases / 'fixture').symlink_to(source, target_is_directory=True)
    checklist = task / 'checklist.md'
    path = task / 'kanban.json'
    candidate = scratch / 'candidate.md'
    candidate.write_bytes(checklist.read_bytes())
    metadata = json.loads(path.read_text())
    cli(workspace, root, task, 'checklist', 'update', str(checklist), '--content-file', str(candidate),
        '--expected-sha256', hashlib.sha256(checklist.read_bytes()).hexdigest(),
        '--expected-kanban-sha256', hashlib.sha256(path.read_bytes()).hexdigest(),
        '--run-id', metadata['scheduler']['runId'], '--phase', 'qa',
        '--next-action', 'Repair real source fixture', '--evidence', 'Explicit public checkpoint; physical worker remains owned')
    command = [sys.executable, '-c', "from pathlib import Path; assert Path('source.txt').read_text() == 'repaired source\\n'"]
    failed = cli(workspace, root, task, 'task-evidence', 'run', str(task), '--repository', 'fixture', '--kind', 'focused', '--', *command, allow_rejection=True)
    assert failed.returncode == 1
    failure = json.loads(path.read_text())['localValidation']['observations'][-1]
    assert json.loads(path.read_text())['scheduler']['runState'] == 'running'
    original = git(source, 'rev-parse', 'HEAD')
    (source / 'source.txt').write_text('repaired source\n')
    git(source, 'commit', '-am', 'Repair actual source fixture')
    for kind in ('final-validation', 'smoke'):
        cli(workspace, root, task, 'task-evidence', 'run', str(task), '--repository', 'fixture', '--kind', kind, '--', *command)
    revision = git(source, 'rev-parse', 'HEAD')
    facts = scratch / 'facts-input.json'
    facts.write_text(json.dumps({'repositories': {'fixture': {
        'revision': revision,
        'releaseNotes': {'decision': 'not-required', 'ref': 'fixture source', 'rationale': 'Disposable assertion source only'},
        'visualSmoke': {'decision': 'not-applicable', 'ref': 'source assertion smoke log', 'rationale': 'Fixture source has no visual surface'}
    }}, 'noSource': None}))
    cli(workspace, root, task, 'task-delivery', 'record', str(task), '--facts-file', str(facts))
    cli(workspace, root, task, 'task-delivery', 'assess', str(task), '--action', 'publication')
    merge = git(source, 'commit-tree', 'HEAD^{tree}', '-p', original, '-m', 'Exact squash delivery fixture')
    git(source, 'update-ref', 'refs/remotes/origin/main', merge)
    proof = {'number': 7, 'url': 'https://github.com/fixture/fixture/pull/7', 'state': 'MERGED',
             'headRefName': 'feature', 'headRefOid': revision, 'baseRefName': 'main', 'mergeCommit': {'oid': merge},
             'statusCheckRollup': [{'name': 'Tests', 'status': 'COMPLETED', 'conclusion': 'SUCCESS'}]}
    metadata = json.loads(path.read_text())
    assert failure in metadata['localValidation']['observations']
    metadata['repositories'][0]['pullRequests'] = [{'number': 7, 'url': proof['url'], 'state': 'MERGED', 'ci': 'success', 'taskLink': str(task)}]
    path.write_text(json.dumps(metadata, ensure_ascii=False, indent=2))
    proof_file = scratch / 'provider-pr.json'
    proof_file.write_text(json.dumps(proof))
    result = cli(workspace, root, task, 'kanban-terminal-state', str(task), '--pr-json', str(proof_file))
    assert 'RESULT: close-eligible' in result.stdout
    append(root / 'source-integration-evidence.jsonl', {'task': task.name[:5], 'focusedFailureRetained': True,
        'realRepairRevision': revision, 'squashMerge': merge, 'publication': 'eligible', 'terminal': 'close-eligible',
        'providerProof': 'fixture substitution; real helpers and Git'})
    return proof_file


def cleanup(workspace, root, task):
    scratch = workspace / 'tmp/E9999/T0001'
    (scratch / 'source-worktrees/fixture').unlink()
    for log in scratch.glob('evidence-*.log'):
        log.unlink()
    (task / 'state' / 'delivery-facts.json').unlink()
    result = cli(workspace, root, task, 'task-finalize', str(task), '--close-authorized')
    assert 'Closure: closed' in result.stdout
    result = cli(workspace, root, task, 'kanban-terminal-state', str(task))
    assert 'RESULT: close-eligible' in result.stdout
    append(root / 'source-integration-evidence.jsonl', {'task': task.name[:5], 'postCleanupClose': 'read-only-closed', 'sourceAliasRemoved': True})
