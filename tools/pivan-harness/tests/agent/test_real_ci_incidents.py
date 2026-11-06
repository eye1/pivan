"""Frozen incident proof readers; routine observation no longer settles tasks."""
import copy
import json
import subprocess
from unittest.mock import patch

import pytest
import test_rh_kanban_remote_ci as remote
from fixtures import async_ci_native, captured_process, real_ci_incidents as incidents

mod = remote.mod


def prove(metadata):
    request = metadata['remoteCi']['activeRequests'][0]
    return mod.observe_request(request, history=metadata['remoteCi']['runHistory'])


@pytest.mark.parametrize('task_id', ['T1223', 'T1239', 'T1242', 'T1244', 'T1245'])
def test_captured_incident_proof_and_retained_registration_without_packet_writes(tmp_path, task_id):
    task = incidents.setup(tmp_path)[task_id]
    path = task / 'kanban.json'
    original = path.read_bytes()
    before = json.loads(original)
    request = copy.deepcopy(before['remoteCi']['activeRequests'][0])
    responses = incidents.load()['responses']
    with patch.object(mod, 'gh_json', side_effect=lambda args: incidents.query(args, responses)):
        action, _, proof = prove(before)
        assert path.read_bytes() == original
        if request['kind'] == 'feature':
            # These three captures formerly depended on retrospective base-to-
            # feature alarm orchestration. The surviving feature reader must
            # not borrow base green or mutate an old packet to settle it.
            assert action != 'success-cleared'
            assert path.read_bytes() == original
            return
        assert action == 'success-cleared'
        after = copy.deepcopy(before)
        after['remoteCi']['activeRequests'] = []
        after['remoteCi']['runHistory'].extend(proof if isinstance(proof, list) else [proof])
        assert all(old in after['remoteCi']['runHistory'] for old in before['remoteCi']['runHistory'])
        assert mod.retained_contract_passed(after, request)
        path.write_text(json.dumps(after))  # Explicit retained-reader fixture.
        settled = path.read_bytes()
        assert not mod.upsert_request(path, request)['changed']
        light = copy.deepcopy(request)
        light['repository']['label'] = None
        light['workflow']['path'] = None
        light['requestId'] = mod.deterministic_request_id(light)
        # Reconstructed inventory only; no changed frozen provider receipts.
        binding = {'total_count': 1, 'workflows': [{'id': 7, 'name': request['workflow']['name'],
                                                   'path': request['workflow']['path']}]}
        endpoint = f"repos/{request['repository']['owner']}/{request['repository']['name']}/actions/workflows?per_page=100&page=1"
        with patch.object(mod, 'gh_json', side_effect=lambda args: binding if args == ['api', endpoint] else incidents.query(args, responses)):
            assert not mod.upsert_request(path, light)['changed']
        assert path.read_bytes() == settled


def test_process_boundary_fixture_only_reduces_redundant_candidate_search():
    original = incidents.load()
    replay = incidents.process_replay_dataset()
    assert replay['contracts'] == original['contracts']
    assert set(replay['responses']) == set(original['responses'])
    retained = set()
    for key, receipt in original['responses'].items():
        actual = replay['responses'][key]
        args = json.loads(key)
        if args[:2] == ['run', 'list'] and '--branch' in args and args[args.index('--branch') + 1] == 'main':
            assert actual['data'] == [run for run in receipt['data'] if run['databaseId'] in incidents.REPLAY_REPLACEMENTS]
            retained.update(run['databaseId'] for run in actual['data'])
            assert all(run in receipt['data'] for run in actual['data'])
        else:
            assert actual == receipt
    assert retained == incidents.REPLAY_REPLACEMENTS


@pytest.mark.parametrize('fault', ['no-success', 'unsupported-inputs', 'truncated-inputs', 'failed-job', 'foreign-inclusion'])
def test_real_data_perturbations_remain_at_their_actual_proof_owner(tmp_path, fault):
    task = incidents.setup(tmp_path)['T1242' if 'inputs' in fault else 'T1245']
    path = task / 'kanban.json'
    original = path.read_bytes()
    before = json.loads(original)
    responses = incidents.load()['responses']
    for key, receipt in responses.items():
        args, data = json.loads(key), receipt.get('data')
        if fault == 'no-success' and args[:2] == ['run', 'list']:
            receipt['data'] = [run for run in data if run['conclusion'] != 'success']
        elif fault in {'unsupported-inputs', 'truncated-inputs'} and args[0] == 'api' and '/git/trees/' in args[1]:
            if fault == 'truncated-inputs': data['truncated'] = True
            else:
                for item in data['tree']:
                    if item['path'] == '.github/workflows/ci.yaml': item['sha'] = 'unknown-workflow'
        elif fault == 'failed-job' and args[:2] == ['run', 'view']:
            data['jobs'] = [job for job in data['jobs'] if job['name'] != 'Harness tooling (Linux)' or job['conclusion'] != 'success']
        elif fault == 'foreign-inclusion' and args[0] == 'api' and '/compare/' in args[1]: data['status'] = 'diverged'
    with patch.object(mod, 'gh_json', side_effect=lambda args: incidents.query(args, responses)):
        action, _, _ = prove(before)
    # Legacy outcome-only proof is not the independent per-job/input gate.
    assert (action == 'success-cleared') == (fault in {'unsupported-inputs', 'truncated-inputs', 'failed-job'})
    assert path.read_bytes() == original


@pytest.mark.parametrize('fault', ['attempt', 'repository', 'workflow', 'branch', 'head', 'id', 'conclusion', 'unavailable'])
def test_exact_historical_witness_checks_actual_identity(tmp_path, fault):
    task = incidents.setup(tmp_path)['T1223']
    before = json.loads((task / 'kanban.json').read_text())
    responses = incidents.load()['responses']
    key = json.dumps(['api', 'repos/eye1/pivan/actions/runs/37596577356'], separators=(',', ':'))
    receipt = responses[key]
    original = next(item for item in before['remoteCi']['runHistory']
                    if item['runId'] == 37596577356 and item['conclusion'] == 'failure')
    query = lambda args: incidents.query(args, responses)
    request = copy.deepcopy(before['remoteCi']['activeRequests'][0])
    request.update(kind='base', targetBranch=original['branch'], targetRef='refs/heads/' + original['branch'],
                   requiredSha=original['headSha'], workflow=original['workflow'])
    request['requestId'] = mod.deterministic_request_id(request)
    with patch.object(mod, 'gh_json', side_effect=query):
        assert mod.retained_provider_run(request, original, []) is not None
    if fault == 'unavailable': receipt.clear(); receipt['error'] = 'captured witness unavailable'
    else:
        field, value = {'attempt': ('run_attempt', 2), 'repository': ('repository', {'full_name': 'foreign/repo'}),
                        'workflow': ('path', '.github/workflows/foreign.yaml'), 'branch': ('head_branch', 'foreign'),
                        'head': ('head_sha', 'foreign'), 'id': ('id', 1), 'conclusion': ('conclusion', 'success')}[fault]
        receipt['data'][field] = value
    with patch.object(mod, 'gh_json', side_effect=query):
        assert mod.retained_provider_run(request, original, []) is None


@pytest.mark.parametrize('fault', ['duplicate-slot', 'missing-child', 'skipped-child', 'pending-child'])
def test_actual_matrix_slots_do_not_turn_legacy_outcome_into_coverage(tmp_path, fault):
    task = incidents.setup(tmp_path)['T1242']
    before = json.loads((task / 'kanban.json').read_text())
    responses = incidents.load()['responses']
    for key, receipt in responses.items():
        if json.loads(key)[:2] == ['run', 'list']:
            receipt['data'] = [run for run in receipt['data'] if run['databaseId'] == 37743621292]
    key = json.dumps(['run', 'view', '37743621292', '--repo', 'eye1/pivan', '--json', 'jobs'], separators=(',', ':'))
    jobs = responses[key]['data']['jobs']
    if fault == 'duplicate-slot': jobs.append(copy.deepcopy(next(job for job in jobs if job['name'] == 'matrix.name')))
    elif fault == 'missing-child': jobs[:] = [job for job in jobs if job['name'] != 'Frontend Tests (Vitest 1/2)']
    else:
        job = next(job for job in jobs if job['name'] == 'Frontend Tests (Vitest 1/2)')
        job.update(status='in_progress' if fault == 'pending-child' else 'completed', conclusion=None if fault == 'pending-child' else 'skipped')
    with patch.object(mod, 'gh_json', side_effect=lambda args: incidents.query(args, responses)):
        action, _, _ = prove(before)
    assert (action == 'success-cleared') == (fault != 'pending-child')


def test_indexed_provider_preserves_every_frozen_receipt_without_corpus_reload(tmp_path):
    incidents.setup(tmp_path)
    responses = incidents.load()['responses']
    original_read = type(tmp_path).read_text
    def read(path, *args, **kwargs):
        assert path != tmp_path / 'responses.json', 'individual queries must not reload the full corpus'
        return original_read(path, *args, **kwargs)
    with patch.object(type(tmp_path), 'read_text', read):
        for key, receipt in responses.items():
            args = json.loads(key)
            if 'error' in receipt:
                with pytest.raises(RuntimeError) as expected: incidents.query(args, responses)
                with pytest.raises(RuntimeError) as actual: incidents.captured_query(args, tmp_path)
                assert str(actual.value) == str(expected.value)
            else:
                assert json.dumps(incidents.captured_query(args, tmp_path)) == json.dumps(incidents.query(args, responses))


def test_shell_provider_matches_all_captured_receipts_and_exact_arguments(tmp_path):
    incidents.setup(tmp_path)
    provider = str(tmp_path / '.test-bin/gh')
    env = async_ci_native.environment(tmp_path)
    for key, receipt in incidents.load()['responses'].items():
        result = captured_process.run([provider, *json.loads(key)], cwd=tmp_path, env=env, timeout=2)
        if 'error' in receipt:
            assert result.returncode == 2 and result.stderr.strip() == receipt['error']
        else:
            assert result.returncode == 0, result.stderr
            assert json.loads(result.stdout) == receipt['data']
    args = next(json.loads(key) for key in incidents.load()['responses'])
    result = captured_process.run([provider, ' '.join(args)], cwd=tmp_path, env=env, timeout=2)
    assert result.returncode == 2 and 'uncaptured provider query' in result.stderr


def test_indexed_provider_refuses_foreign_query_binding(tmp_path):
    incidents.setup(tmp_path)
    entry = next((tmp_path / 'responses').glob('*.json'))
    raw = json.loads(entry.read_text())
    args = json.loads(raw['key'])
    raw['key'] = '["foreign"]'
    entry.write_text(json.dumps(raw))
    with pytest.raises(RuntimeError, match='query binding mismatch'): incidents.captured_query(args, tmp_path)


def test_captured_provider_does_not_reenter_path_python_adapter(tmp_path):
    incidents.setup(tmp_path)
    trap = tmp_path / '.test-bin/python3'
    trap.write_text('#!/bin/sh\necho unexpected PATH Python adapter >&2\nexit 91\n')
    trap.chmod(0o755)
    provider = str(tmp_path / '.test-bin/gh')
    environment = async_ci_native.environment(tmp_path)
    def invoke(args):
        return subprocess.run([provider, *args], cwd=tmp_path, env=environment, capture_output=True, text=True, timeout=5)
    version = invoke(['--version'])
    assert version.returncode == 0 and version.stdout.strip() == 'gh version 2.98.0'
    responses = incidents.load()['responses']
    args = next(json.loads(key) for key, receipt in responses.items() if 'data' in receipt)
    actual = invoke(args)
    assert actual.returncode == 0 and json.loads(actual.stdout) == incidents.query(args, responses)
    unknown = invoke(['api', 'repos/foreign/repo/compare/a...b'])
    assert unknown.returncode == 2 and 'uncaptured provider query' in unknown.stderr


def test_unknown_provider_query_is_not_generic_green():
    with pytest.raises(RuntimeError, match='uncaptured'):
        incidents.query(['api', 'repos/foreign/repo/compare/a...b'], incidents.load()['responses'])
