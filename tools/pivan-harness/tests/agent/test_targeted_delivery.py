"""Real source/public helper targeted final, sync, purpose and hosted ownership."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest
from test_checklist_checkpoint import task
from test_task_evidence import fixture as evidence_fixture, git, run, assess as evidence_assess
from test_task_delivery import current_fixture_writer, fixture, metadata
from task_delivery import assess, record_facts, assess_checks
from durable_validation import targeted_basis

ROOT = Path(__file__).resolve().parents[4]


@pytest.fixture
def targeted_fixture(fixture):
    folder, repo, scratch = fixture
    for name in ('scripts', 'tools/pivan-harness', '.github/workflows', 'release-notes'):
        shutil.copytree(ROOT / name, repo / name, ignore=shutil.ignore_patterns('__pycache__', '*.pyc', '.pytest_cache'))
    shutil.copy2(ROOT / '.gitignore', repo / '.gitignore')
    shutil.copy2(ROOT / 'package.json', repo / 'package.json')
    git(repo, 'add', '.')
    git(repo, 'commit', '-qm', 'source fixture')
    base = git(repo, 'rev-parse', 'HEAD')
    git(repo, 'update-ref', 'refs/remotes/origin/main', base)
    trace = repo / 'tools/pivan-harness/runtime/agent/rh-trace.py'
    trace.write_text(trace.read_text() + '\n# ordinary narrow fixture change\n')
    git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'trace change')
    return fixture, base


def final(targeted_fixture, *, sync_from=None, extra=(), timeout=60):
    (folder, repo, scratch), base = targeted_fixture
    environment = {k: v for k, v in os.environ.items()
                   if not k.startswith('PIVAN_') and k not in ('BASH_ENV', 'PI_SESSION_FILE')}
    environment.update(PIVAN_TASK_PATH=str(folder), PIVAN_TASK_SCRATCH=str(scratch),
                       PIVAN_HARNESS_PYTHON=sys.executable, PYTHONDONTWRITEBYTECODE='1')
    command = ['/bin/bash', 'scripts/local-full-ci.sh', '--targeted-final', '--sync-from', sync_from or base, *extra]
    return subprocess.run([sys.executable, str(ROOT / 'tools/pivan-harness/cli.py'), '--workspace', str(folder.parents[2]),
                           'task-evidence', 'run', str(folder), '--repository', 'fixture', '--kind', 'final-validation',
                           '--timeout', str(timeout), '--', *command], env=environment, text=True, capture_output=True, timeout=timeout + 15)


def facts(fixture):
    folder, repo, _ = fixture
    record_facts(folder, {'noSource': None, 'repositories': {'fixture': {
        'revision': git(repo, 'rev-parse', 'HEAD'),
        'releaseNotes': {'decision': 'not-required', 'ref': 'fixture', 'rationale': 'disposable tests'},
        'visualSmoke': {'decision': 'not-applicable', 'ref': 'public helper log', 'rationale': 'nonvisual CI contract'},
    }}})


def test_real_targeted_final_separate_smoke_neutral_and_relevant_sync(targeted_fixture):
    fixture, base = targeted_fixture
    folder, repo, _ = fixture
    result = final(targeted_fixture)
    assert result.returncode == 0, result.stdout + result.stderr
    value = evidence_assess(fixture)
    assert value['blocked']  # independent smoke is still missing
    purpose = value['purposes'][0]
    assert purpose['validationRoute'] == 'targeted-final'
    assert purpose['hostedChecks'] == ['Harness tooling (Linux)']
    assert run(fixture, 'smoke').returncode == 0
    facts(fixture)
    assert assess(metadata(folder), folder, 'publication')['state'] == 'eligible'
    for incoming in ('docs/neutral.md', 'tools/pivan-harness/tests/agent/test_rh_trace.py'):
        head = git(repo, 'rev-parse', 'HEAD')
        git(repo, 'checkout', '-B', 'incoming', 'origin/main')
        path = repo / incoming
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text((path.read_text() if path.exists() else '') + '\n# integrated fixture\n')
        git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'incoming')
        git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
        git(repo, 'checkout', 'feature'); git(repo, 'merge', '--no-edit', 'origin/main')
        assert git(repo, 'rev-parse', 'HEAD') != head
        assert evidence_assess(fixture)['blocked']  # old revision never substituted
        result = final(targeted_fixture)
        assert result.returncode == 0, result.stdout + result.stderr
        assert evidence_assess(fixture)['blocked']  # fresh smoke still required
        assert run(fixture, 'smoke').returncode == 0
        assert not evidence_assess(fixture)['blocked']
    # Pending coverage is registered asynchronous ownership, not green.
    value = metadata(folder)
    revision = git(repo, 'rev-parse', 'HEAD')
    pr = {'number': 7, 'url': 'https://github.com/fixture/fixture/pull/7', 'state': 'OPEN',
          'headRefName': 'feature', 'baseRefName': 'main', 'headRefOid': revision, 'statusCheckRollup': []}
    local = evidence_assess(fixture)['purposes']
    reasons, refs = [], []
    def deny(code, *args, **kwargs): reasons.append(code)
    assess_checks(value, folder, value['repositories'][0], pr, 'merge', deny, refs, local)
    assert 'targeted-coverage-missing' in reasons
    value['remoteCi'] = {'activeRequests': [{
        'epicId': 'E9999', 'taskId': 'T0999', 'repository': {'owner': 'fixture', 'name': 'fixture'},
        'branch': 'feature', 'requiredSha': revision, 'state': 'pending',
        'requiredChecks': ['Harness tooling (Linux)'],
    }]}
    reasons.clear()
    assess_checks(value, folder, value['repositories'][0], pr, 'merge', deny, refs, local)
    assert not reasons
    value['remoteCi']['activeRequests'][0]['requiredSha'] = '0' * 40
    assess_checks(value, folder, value['repositories'][0], pr, 'merge', deny, refs, local)
    assert 'targeted-coverage-missing' in reasons


def test_real_timeout_keeps_incomplete_and_saved_hitl_refuses(targeted_fixture):
    fixture, _ = targeted_fixture
    folder, repo, _ = fixture
    value = metadata(folder)
    value['hitlGates']['reviewPr'] = True
    (folder / 'kanban.json').write_text(json.dumps(value))
    result = final(targeted_fixture)
    assert result.returncode == 1
    assert 'Selected HITL' in Path(json.loads(result.stdout)['observation']['logPath']).read_text()
    value = metadata(folder)
    value['hitlGates']['reviewPr'] = False
    (folder / 'kanban.json').write_text(json.dumps(value))
    result = final(targeted_fixture, timeout=0.1)
    assert result.returncode == 1
    assert json.loads(result.stdout)['observation']['outcome'] == 'incomplete'
    assert evidence_assess(fixture)['blocked']


def test_arbitrary_targeted_argv_and_focused_green_cannot_qualify_final(targeted_fixture):
    fixture, base = targeted_fixture
    _, repo, _ = fixture
    for argv in (['echo', '--targeted-final'], ['/bin/bash', 'scripts/local-full-ci.sh', '--targeted-final', '--sync-from', base, '--focused', '--', 'true']):
        with pytest.raises(ValueError, match='Unsupported targeted-final'):
            targeted_basis(repo, argv)
    assert run(fixture, 'focused').returncode == 0
    value = evidence_assess(fixture)
    assert {p['status'] for p in value['purposes']} == {'missing'}


def test_failed_interrupted_and_saved_gates_refuse_targeted_delivery(targeted_fixture):
    fixture, _ = targeted_fixture
    folder, repo, _ = fixture
    # A real deterministic assertion failure retains original failure and skips later work.
    test = repo / 'tools/pivan-harness/tests/agent/test_rh_trace.py'
    test.write_text('def test_failure():\n    assert False, "targeted failure"\n')
    git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'failing fixture')
    result = final(targeted_fixture)
    assert result.returncode == 1, result.stdout + result.stderr
    observation = json.loads(result.stdout)['observation']
    log = Path(observation['logPath']).read_text()
    assert 'later commands not executed' in log
    assert evidence_assess(fixture)['blocked']
    # Focused green does not clear the failure, nor allow a cheaper final retry.
    assert run(fixture, 'focused').returncode == 0
    result = final(targeted_fixture)
    assert result.returncode == 1
    assert 'Failed/interrupted local checks require stronger' in Path(json.loads(result.stdout)['observation']['logPath']).read_text()


def test_synchronized_public_selector_rejects_unknown_incoming_and_environment_drift(targeted_fixture, monkeypatch):
    fixture, base = targeted_fixture
    folder, repo, _ = fixture
    assert final(targeted_fixture).returncode == 0
    assert run(fixture, 'smoke').returncode == 0
    monkeypatch.setenv('RUSTFLAGS', 'changed-environment')
    assert 'changed-environment' in {r['code'] for r in evidence_assess(fixture)['reasons']}
    monkeypatch.delenv('RUSTFLAGS')
    git(repo, 'checkout', '-b', 'incoming', 'origin/main')
    unknown = repo / 'tools/pivan-harness/runtime/agent/task_delivery.py'
    unknown.write_text(unknown.read_text() + '\n# relevant incoming\n')
    git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'unknown incoming')
    git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
    git(repo, 'checkout', 'feature'); git(repo, 'merge', '--no-edit', 'origin/main')
    result = final(targeted_fixture)
    assert result.returncode == 1
    log = Path(json.loads(result.stdout)['observation']['logPath']).read_text()
    assert 'No reviewed test/adjacent-consumer closure' in log
    assert 'Targeted local final passed' not in log
