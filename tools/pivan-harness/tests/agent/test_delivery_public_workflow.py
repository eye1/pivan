"""Public helper/Git workflow. Provider proof and session replacement are fixtures,
not native authority or live-task adoption. Native/UI qualification is separate.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

from test_task_delivery import fixture, evidence_fixture, task, current_fixture_writer
from test_task_evidence import CLI, git, run


def public(folder, *argv):
    env = {key: value for key, value in os.environ.items()
           if not key.startswith(('PIVAN_', 'GIT_')) and key not in ('PI_SESSION_FILE', 'BASH_ENV')}
    return subprocess.run([sys.executable, str(CLI), '--workspace', str(folder.parents[2]), *argv],
                          cwd=folder.parents[2], env=env, capture_output=True, text=True, timeout=45)


def assert_success(result):
    assert result.returncode == 0, result.stdout + result.stderr
    return result


def prepare_indexes(folder):
    root = folder.parents[2]
    git(root, 'init', '-b', 'main')
    git(root, 'config', 'user.name', 'Fixture')
    (root / 'README.md').write_text('# Fixture\n\n## Initiatives\n\n| Epic | Progress | Status | Tasks |\n|---|---|---|---|\n| [E9999-fixture](epics/E9999-fixture/INDEX.md) | □□□□□□□□□□ 0% | 🟡 In progress | 1 active |\n')
    (folder.parent / 'epic.md').write_text('# Epic — Fixture\n\n**Status:** 🟡 In progress\n')
    (folder.parent / 'INDEX.md').write_text('# Epic — Task Index\n\n| # | Slug | Progress | Status |\n|---|---|---|---|\n| T0999 | [fixture](T0999-fixture/checklist.md) | □□□□□□□□□□ 0% | 🟡 In progress |\n')


def checkpoint(folder):
    checklist = folder / 'checklist.md'
    kanban = folder / 'kanban.json'
    candidate = folder.parents[2] / 'tmp/E9999/T0999/checkpoint-candidate.md'
    candidate.write_bytes(checklist.read_bytes())
    return public(folder, 'checklist', 'update', str(checklist), '--content-file', str(candidate),
                  '--expected-sha256', hashlib.sha256(checklist.read_bytes()).hexdigest(),
                  '--expected-kanban-sha256', hashlib.sha256(kanban.read_bytes()).hexdigest(),
                  '--run-id', json.loads(kanban.read_text())['scheduler']['runId'], '--phase', 'qa',
                  '--next-action', 'Run exact source check and repair', '--evidence', 'Explicit fixture checkpoint; no verdict inferred')


def test_public_failure_repair_replacement_squash_close_and_cleanup(fixture):
    folder, repo, scratch = fixture
    prepare_indexes(folder)
    assert_success(public(folder, 'lock', str(folder / '.lock')))
    assert_success(checkpoint(folder))
    code = "from pathlib import Path; assert Path('source.txt').read_text() == 'repaired source\\n'"
    assert run(fixture, 'focused', code).returncode == 1
    failure = json.loads((folder / 'kanban.json').read_text())['localValidation']['observations'][-1]
    base = git(repo, 'rev-parse', 'HEAD')
    (repo / 'source.txt').write_text('repaired source\n')
    git(repo, 'commit', '-am', 'Repair actual fixture source')
    assert run(fixture, 'final-validation', code).returncode == 0
    assert run(fixture, 'smoke', code).returncode == 0
    value = json.loads((folder / 'kanban.json').read_text())
    observations = value['localValidation']['observations'][:]
    assert failure in observations
    # Explicit test substitution for a legitimate session replacement; no receipt/consent forged.
    value['scheduler'].update(runId='replacement-run', piSession='replacement-rpc', piSessionPath='/fixture/replacement-session', runState='running')
    (folder / 'kanban.json').write_text(json.dumps(value))
    assert_success(public(folder, 'task-evidence', 'assess', str(folder), '--json'))
    revision = git(repo, 'rev-parse', 'HEAD')
    facts_file = scratch / 'public-facts-input.json'
    facts_file.write_text(json.dumps({'repositories': {'fixture': {
        'revision': revision,
        'releaseNotes': {'decision': 'not-required', 'ref': 'fixture source repair', 'rationale': 'Disposable fixture only'},
        'visualSmoke': {'decision': 'not-applicable', 'ref': 'real assertion smoke log', 'rationale': 'Nonvisual helper/Git scenario'}
    }}, 'noSource': None}))
    assert_success(public(folder, 'task-delivery', 'record', str(folder), '--facts-file', str(facts_file)))
    assert_success(public(folder, 'task-delivery', 'assess', str(folder), '--action', 'publication', '--json'))
    merge = git(repo, 'commit-tree', 'HEAD^{tree}', '-p', base, '-m', 'Real squash fixture')
    git(repo, 'update-ref', 'refs/remotes/origin/main', merge)
    value = json.loads((folder / 'kanban.json').read_text())
    proof = {'number': 7, 'url': 'https://github.com/fixture/fixture/pull/7', 'state': 'MERGED',
             'headRefName': 'feature', 'headRefOid': revision, 'baseRefName': 'main', 'mergeCommit': {'oid': merge},
             'statusCheckRollup': [{'name': 'Tests', 'status': 'COMPLETED', 'conclusion': 'SUCCESS'}]}
    value['repositories'][0]['pullRequests'] = [{'number': 7, 'url': proof['url'], 'state': 'MERGED', 'ci': 'success', 'taskLink': str(folder)}]
    (folder / 'kanban.json').write_text(json.dumps(value))
    checklist = folder / 'checklist.md'
    checklist.write_text(checklist.read_text().replace('- [ ]', '- [x]'))
    pr_file = scratch / 'provider-pr.json'
    pr_file.write_text(json.dumps(proof))
    verifier = assert_success(public(folder, 'kanban-terminal-state', str(folder), '--pr-json', str(pr_file)))
    assert 'RESULT: close-eligible' in verifier.stdout
    before_scheduler = value['scheduler']
    result = assert_success(public(folder, 'task-finalize', str(folder), '--close-authorized', '--pr-json', str(pr_file)))
    assert 'Closure: closed' in result.stdout and 'Acknowledgment: not-applicable' in result.stdout
    assert not (folder / '.lock').exists()
    after = json.loads((folder / 'kanban.json').read_text())
    assert after['scheduler'] == before_scheduler
    assert after['localValidation']['observations'] == observations
    assert after['currentLane'] == 'Done' and after['substate'] == 'Complete'
    receipt = json.loads((folder / 'state' / 'closure.json').read_text())
    assert any(ref.get('head') == revision and ref.get('merge') == {'oid': merge} for ref in receipt['delivery']['evidenceRefs'])
    # Remove only this fixture's aliases/logs, never a physical app-owned worktree.
    (scratch / 'source-worktrees/fixture').unlink()
    for log in scratch.glob('evidence-*.log'):
        log.unlink()
    (folder / 'state' / 'delivery-facts.json').unlink()
    before = {str(p): p.read_bytes() for p in [checklist, folder / 'kanban.json', folder / 'state' / 'closure.json', folder.parent / 'INDEX.md', folder.parents[2] / 'README.md']}
    assert 'Closure: closed' in assert_success(public(folder, 'task-finalize', str(folder), '--close-authorized')).stdout
    assert 'RESULT: close-eligible' in assert_success(public(folder, 'kanban-terminal-state', str(folder))).stdout
    assert all(Path(path).read_bytes() == data for path, data in before.items())
