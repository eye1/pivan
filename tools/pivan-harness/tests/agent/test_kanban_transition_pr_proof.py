"""Public compatibility requests transport exact v3 proof, never worker success."""
import copy
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest
from test_task_delivery import fixture, evidence_fixture, task, current_fixture_writer, merged_source, git

ROOT = Path(__file__).resolve().parents[4]
TRANSITION = ROOT / 'scripts/kanban_session_transition.py'
CLI = ROOT / 'tools/pivan-harness/cli.py'


@pytest.fixture
def squash_task(fixture):
    folder, _, scratch = fixture
    data, pr = merged_source(fixture)
    # Match the actual v3 writer: legacy inert deadline is not serialized.
    data['scheduler'].pop('deadline', None)
    save(folder, data)
    git(folder.parents[2], 'init')
    git(folder.parents[2], 'config', 'user.name', 'Fixture')
    (folder.parent / 'INDEX.md').write_text(
        '# Task Index\n\n| # | Slug | Progress | Status |\n|---|---|---|---|\n'
        f'| T0999 | [fixture]({folder.name}/checklist.md) | 100% | 🟡 In progress |\n')
    (folder.parent / 'epic.md').write_text('# Epic — Fixture\n\n**Status:** 🟡 In progress\n')
    proof = scratch / 'transition-pr-proof.json'
    proof.write_text(json.dumps(pr))
    return folder, data, pr, proof


@pytest.fixture
def parser_task(fixture):
    """Malformed transport fails before source/evidence qualification."""
    folder, _, scratch = fixture
    data = json.loads((folder / 'kanban.json').read_text())
    (folder.parent / 'INDEX.md').write_text('# Fixture index\n')
    proof = scratch / 'transition-pr-proof.json'
    proof.write_text('{}')
    return folder, data, {}, proof


def save(task, data):
    (task / 'kanban.json').write_text(json.dumps(data))


def snapshot(task):
    return tuple(p.read_bytes() for p in (task / 'kanban.json', task / 'checklist.md', task.parent / 'INDEX.md'))


def invoke(task, command, *args):
    env = {k: v for k, v in os.environ.items() if k not in ('PIVAN_TASK_PATH', 'PI_SESSION_FILE', 'PIVAN_TASK_START_CHANNEL', 'PIVAN_TASK_SUCCESSOR_CHANNEL')}
    return subprocess.run(command + list(args), env=env, text=True, capture_output=True, timeout=30)


def transition(task, *args, phase='done'):
    return invoke(task, [sys.executable, str(TRANSITION), str(task), '--phase', phase,
        '--next-action', 'Run authorized finalizer.', '--evidence', 'Narrative does not grant success.'], *args)


def assert_refused(task, result, before, expected=None):
    assert result.returncode != 0, result.stdout
    assert result.stderr, result.stdout
    if expected:
        assert expected in result.stderr, result.stderr
    assert snapshot(task) == before


def test_missing_proof_refuses_exact_squash_without_writes(squash_task):
    task, _, _, _ = squash_task
    before = snapshot(task)
    assert_refused(task, transition(task), before, 'proof')


@pytest.mark.parametrize('as_list', [False, True])
def test_object_and_list_only_record_request_never_done_or_worker_success(squash_task, as_list):
    task, data, pr, proof = squash_task
    proof.write_text(json.dumps([pr] if as_list else pr))
    before = snapshot(task)
    result = transition(task, '--pr-json', str(proof))
    assert result.returncode == 0, result.stderr
    actual = json.loads((task / 'kanban.json').read_text())
    for field in ('currentLane', 'substate', 'scheduler', 'localValidation', 'repositories', 'phaseDeclaredAt'):
        assert actual[field] == data[field]
    assert snapshot(task)[1:] == before[1:]
    assert not (task / 'closure.json').exists()


@pytest.mark.parametrize('payload', ['{', 'null', '42', '"proof"', '[null]', '[]', '{}', '{"number":true}', '{"number":1,"url":42}'])
def test_invalid_input_refuses_without_writes(parser_task, payload):
    task, _, _, proof = parser_task
    proof.write_text(payload)
    before = snapshot(task)
    assert_refused(task, transition(task, '--pr-json', str(proof)), before)


@pytest.mark.parametrize('input_kind', ['missing', 'invalid-utf8'])
def test_unreadable_input_refuses_without_writes(parser_task, input_kind):
    task, _, _, proof = parser_task
    if input_kind == 'missing':
        proof.unlink()
    else:
        proof.write_bytes(b'\xff')
    before = snapshot(task)
    assert_refused(task, transition(task, '--pr-json', str(proof)), before, 'PR')


@pytest.mark.parametrize('update', [
    {'number': 2}, {'number': 2, 'url': 'https://github.com/fixture/fixture/pull/2'},
    {'url': 'https://github.com/foreign/fixture/pull/7'}, {'mergeCommit': {'oid': 42}},
    {'headRefName': 'other'}, {'headRefName': None}, {'baseRefName': 'release'},
    {'headRefOid': 'c' * 40}, {'mergeCommit': None}, {'mergeCommit': 'unreachable-feature'}, {'state': 'OPEN'},
])
def test_mismatched_proof_refuses_without_writes(squash_task, update):
    task, _, pr, proof = squash_task
    pr.update(update)
    if pr['mergeCommit'] == 'unreachable-feature':
        pr['mergeCommit'] = {'oid': pr['headRefOid']}
    proof.write_text(json.dumps(pr))
    before = snapshot(task)
    assert_refused(task, transition(task, '--pr-json', str(proof)), before)


@pytest.mark.parametrize('mutation', ['dirty', 'advanced', 'alias', 'failed', 'missing', 'focused-failure', 'taskIdentity', 'repository', 'sourceRoot', 'revision'])
def test_valid_proof_never_waives_local_or_source_gates(squash_task, fixture, mutation):
    from test_task_evidence import run
    task, data, _, proof = squash_task
    _, repo, scratch = fixture
    if mutation == 'dirty':
        (repo / 'dirty.txt').write_text('dirty\n')
    elif mutation == 'advanced':
        (repo / 'source.txt').write_text('advanced\n')
        git(repo, 'commit', '-am', 'advanced')
    elif mutation == 'alias':
        alias = scratch / 'source-worktrees/fixture'
        alias.unlink()
        alias.symlink_to(task, target_is_directory=True)
    elif mutation == 'failed':
        data['localValidation']['observations'][0]['outcome'] = 'failed'
    elif mutation == 'missing':
        data['localValidation']['observations'].pop()
    elif mutation == 'focused-failure':
        assert run(fixture, 'focused', 'raise SystemExit(1)').returncode == 1
        data = json.loads((task / 'kanban.json').read_text())
    else:
        data['localValidation']['observations'][0][mutation] = 'foreign'
    save(task, data)
    before = snapshot(task)
    assert_refused(task, transition(task, '--pr-json', str(proof)), before)


def test_multi_repo_list_cannot_cross_apply_proof(squash_task):
    task, data, pr, proof = squash_task
    other = copy.deepcopy(data['repositories'][0])
    other['name'] = 'other'
    other['pullRequests'][0]['url'] = 'https://github.com/fixture/other/pull/7'
    data['repositories'].append(other)
    save(task, data)
    proof.write_text(json.dumps([pr]))
    before = snapshot(task)
    assert_refused(task, transition(task, '--pr-json', str(proof)), before)


def test_foreign_list_entry_is_not_ignored(squash_task):
    task, _, pr, proof = squash_task
    proof.write_text(json.dumps([pr, {**pr, 'url': 'https://github.com/foreign/fixture/pull/7'}]))
    before = snapshot(task)
    assert_refused(task, transition(task, '--pr-json', str(proof)), before, 'recorded repository/PR')


def test_scalar_upserts_cannot_rebind_proof(squash_task):
    task, _, _, proof = squash_task
    before = snapshot(task)
    assert_refused(task, transition(task, '--pr-json', str(proof), '--feature-branch', 'other'), before)


@pytest.mark.parametrize('gate', [None, 'review', 'ci'])
def test_public_transition_verifier_finalizer_composition(squash_task, gate):
    task, _, pr, proof = squash_task
    if gate == 'review':
        pr['reviewDecision'] = 'CHANGES_REQUESTED'
    elif gate == 'ci':
        pr['statusCheckRollup'][0]['conclusion'] = 'FAILURE'
    proof.write_text(json.dumps(pr))
    before = snapshot(task)
    result = transition(task, '--pr-json', str(proof))
    if gate:
        assert_refused(task, result, before)
    else:
        assert result.returncode == 0, result.stderr
    verified = invoke(task, [sys.executable, str(CLI), '--workspace', str(task.parents[2]),
        'kanban-terminal-state', str(task), '--pr-json', str(proof)])
    assert (verified.returncode == 0) == (gate is None), verified.stdout + verified.stderr
    before = snapshot(task)
    # Dry run avoids provider registration; real ordinary closure with exact
    # source is independently exercised by test_delivery_public_workflow.
    finalized = invoke(task, [sys.executable, str(CLI), '--workspace', str(task.parents[2]),
        'task-finalize', str(task), '--close-authorized', '--dry-run', '--pr-json', str(proof)])
    assert (finalized.returncode == 0) == (gate is None), finalized.stdout + finalized.stderr
    assert snapshot(task) == before
