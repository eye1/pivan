"""Actual incident receipts and provider data; inclusion/input proofs stay real."""
import copy
import json
import subprocess
import sys
from unittest.mock import patch

import pytest
import test_rh_kanban_remote_ci as remote
from fixtures import async_ci_native, captured_process, real_ci_incidents as incidents

mod = remote.mod


@pytest.mark.parametrize("task_id", ["T1223", "T1239", "T1242", "T1244", "T1245"])
def test_captured_incident_settles_without_resurrection(tmp_path, task_id):
    tasks = incidents.setup(tmp_path)
    task = tasks[task_id]
    before = json.loads((task / "kanban.json").read_text())
    request = copy.deepcopy(before["remoteCi"]["activeRequests"][0])
    responses = incidents.load()["responses"]
    with patch.object(mod, "gh_json", side_effect=lambda args: incidents.query(args, responses)):
        result = mod.observe_kanban(task / "kanban.json")
        assert (result["active"], result["failed"], result["resolved"]) == (0, 0, 1)
        after = json.loads((task / "kanban.json").read_text())
        assert {k: v for k, v in after.items() if k != "remoteCi"} == {k: v for k, v in before.items() if k != "remoteCi"}
        for old in before["remoteCi"]["runHistory"]:
            assert any({k:v for k,v in old.items() if k != "requestIds"} ==
                       {k:v for k,v in current.items() if k != "requestIds"}
                       for current in after["remoteCi"]["runHistory"])
        settled = (task / "kanban.json").read_bytes()
        assert not mod.observe_kanban(task / "kanban.json")["changed"]
        assert not mod.upsert_request(task / "kanban.json", request)["changed"]
        light = copy.deepcopy(request)
        light["repository"]["label"] = None
        light["workflow"]["path"] = None
        light["requestId"] = mod.deterministic_request_id(light)
        # T1609 requires independent sparse-to-path binding for base enrollment.
        # This inventory is synthetic, not a newly captured provider fact; every
        # alarm outcome/inclusion receipt above remains the frozen original.
        binding = {"total_count": 1, "workflows": [{"id": 7, "name": request["workflow"]["name"],
                                                   "path": request["workflow"]["path"]}]}
        endpoint = f"repos/{request['repository']['owner']}/{request['repository']['name']}/actions/workflows?per_page=100&page=1"
        with patch.object(mod, "gh_json", side_effect=lambda args: binding if args == ["api", endpoint] else incidents.query(args, responses)):
            assert not mod.upsert_request(task / "kanban.json", light)["changed"]
        assert (task / "kanban.json").read_bytes() == settled


def assert_captured_settlement(tasks, before):
    for key, task in tasks.items():
        after = json.loads((task / 'kanban.json').read_text())
        assert {k: v for k, v in after.items() if k != 'remoteCi'} == {
            k: v for k, v in before[key].items() if k != 'remoteCi'}
        for old in before[key]['remoteCi']['runHistory']:
            assert any({k: v for k, v in old.items() if k != 'requestIds'} ==
                       {k: v for k, v in current.items() if k != 'requestIds'}
                       for current in after['remoteCi']['runHistory'])
        # T1465 settles at the first applicable successful outcome rather than
        # waiting for complementary job/input witnesses; exact raw history stays.
        expected = {'T1223': 37600555874, 'T1245': 37743621292}.get(key, incidents.REPLAY_WITNESSES[key])
        assert after['remoteCi']['runHistory'][-1]['runId'] == expected
    return {key: (task / 'kanban.json').read_bytes() for key, task in tasks.items()}


def test_captured_workspace_settles_all_five_without_resurrection(tmp_path):
    # Joint enumeration/settlement is an observer contract, not five serial
    # managed-adapter workloads inside one child's failure deadline.
    dataset = incidents.process_replay_dataset()
    tasks = incidents.setup(tmp_path, dataset=dataset)
    before = {key: json.loads((task / 'kanban.json').read_text()) for key, task in tasks.items()}
    with patch.object(mod, '_gh_json', side_effect=lambda args: incidents.query(args, dataset['responses'])):
        first = mod.observe_workspace_result(tmp_path)
        assert (first['active'], first['failed'], first['resolved']) == (0, 0, 5)
        settled = assert_captured_settlement(tasks, before)
        second = mod.observe_workspace_result(tmp_path)
        assert (second['active'], second['resolved'], second['changed']) == (0, 0, 0)
    assert {key: (task / 'kanban.json').read_bytes() for key, task in tasks.items()} == settled


@pytest.mark.parametrize(('task_id', 'query_budget'), [
    ('T1223', 16), ('T1239', 15), ('T1242', 8), ('T1244', 8), ('T1245', 16),
])
def test_public_captured_replay_restart(tmp_path, task_id, query_budget):
    # Every original incident crosses the actual CLI/provider/restart boundary.
    # One representative retains managed adapter/version probes; other cases
    # exercise provider decisions without repeating that orthogonal policy.
    dataset = incidents.process_replay_dataset()
    dataset['contracts'] = {task_id: dataset['contracts'][task_id]}
    tasks = incidents.setup(tmp_path, dataset=dataset)
    assert set(tasks) == {task_id}
    before = {key: json.loads((task / 'kanban.json').read_text()) for key, task in tasks.items()}
    adapter_case = task_id == 'T1223'
    command = [sys.executable, '-S', str(async_ci_native.__file__),
               '--cli' if adapter_case else '--provider-cli',
               'kanban-remote-ci', 'observe', '--workspace', str(tmp_path)]
    def observe():
        result = captured_process.run(command, cwd=tmp_path, env=async_ci_native.environment(tmp_path))
        assert result.returncode == 0, result.stdout + result.stderr
        return json.loads(result.stdout)
    first = observe()
    assert (first['active'], first['failed'], first['resolved']) == (0, 0, 1)
    settled = assert_captured_settlement(tasks, before)
    query_log = (tmp_path / 'queries.jsonl').read_bytes()
    queries = [json.loads(line) for line in query_log.splitlines()]
    provider_queries = [args for args in queries if args != ['--version']]
    # Keep query amplification and the selected boundary explicit. Domain-only
    # cases must not accidentally reacquire per-query managed version probes.
    assert 0 < len(provider_queries) <= query_budget
    assert queries.count(['--version']) == (len(provider_queries) if adapter_case else 0)
    second = observe()
    assert (second['active'], second['resolved'], second['changed']) == (0, 0, 0)
    assert {key: (task / 'kanban.json').read_bytes() for key, task in tasks.items()} == settled
    assert (tmp_path / 'queries.jsonl').read_bytes() == query_log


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
            assert actual['data'] == [run for run in receipt['data']
                                      if run['databaseId'] in incidents.REPLAY_REPLACEMENTS]
            retained.update(run['databaseId'] for run in actual['data'])
            assert all(run in receipt['data'] for run in actual['data'])
        else:
            assert actual == receipt
    assert retained == incidents.REPLAY_REPLACEMENTS


@pytest.mark.parametrize("fault", ["no-success", "unsupported-inputs", "truncated-inputs", "failed-job", "foreign-inclusion"])
def test_real_data_perturbations_retain_missing_proof(tmp_path, fault):
    tasks = incidents.setup(tmp_path)
    task = tasks["T1242" if "inputs" in fault else "T1245"]
    before = json.loads((task / "kanban.json").read_text())
    responses = incidents.load()["responses"]
    for key, receipt in responses.items():
        args = json.loads(key)
        data = receipt.get("data")
        if fault == "no-success" and args[:2] == ["run", "list"]:
            receipt["data"] = [run for run in data if run["conclusion"] != "success"]
        elif fault in {"unsupported-inputs", "truncated-inputs"} and args[0] == "api" and "/git/trees/" in args[1]:
            if fault == "truncated-inputs": data["truncated"] = True
            else:
                for item in data["tree"]:
                    if item["path"] == ".github/workflows/ci.yaml": item["sha"] = "unknown-workflow"
        elif fault == "failed-job" and args[:2] == ["run", "view"]:
            data["jobs"] = [job for job in data["jobs"] if job["name"] != "Harness tooling (Linux)" or job["conclusion"] != "success"]
        elif fault == "foreign-inclusion" and args[0] == "api" and "/compare/" in args[1]:
            data["status"] = "diverged"
    with patch.object(mod, "gh_json", side_effect=lambda args: incidents.query(args, responses)):
        result = mod.observe_kanban(task / "kanban.json")
    recovered = fault in {"unsupported-inputs", "truncated-inputs", "failed-job"}
    assert result["active"] == (0 if recovered else 1)
    after = json.loads((task / "kanban.json").read_text())
    for old in before["remoteCi"]["runHistory"]:
        assert any({k:v for k,v in old.items() if k != "requestIds"} ==
                   {k:v for k,v in saved.items() if k != "requestIds"} for saved in after["remoteCi"]["runHistory"])


@pytest.mark.parametrize("fault", ["attempt", "repository", "workflow", "branch", "head", "id", "conclusion", "unavailable"])
def test_exact_historical_witness_checks_actual_identity(tmp_path, fault):
    tasks = incidents.setup(tmp_path)
    task = tasks["T1223"]
    responses = incidents.load()["responses"]
    key = json.dumps(["api", "repos/eye1/pivan/actions/runs/37596577356"], separators=(",", ":"))
    receipt = responses[key]
    if fault == "unavailable": receipt.clear(); receipt["error"] = "captured witness unavailable"
    else:
        field, value = {"attempt": ("run_attempt", 2), "repository": ("repository", {"full_name": "foreign/repo"}),
                        "workflow": ("path", ".github/workflows/foreign.yaml"), "branch": ("head_branch", "foreign"),
                        "head": ("head_sha", "foreign"), "id": ("id", 1), "conclusion": ("conclusion", "success")}[fault]
        receipt["data"][field] = value
    with patch.object(mod, "gh_json", side_effect=lambda args: incidents.query(args, responses)):
        result = mod.observe_kanban(task / "kanban.json")
    assert result["active"] == 1
    current = json.loads((task / "kanban.json").read_text())["remoteCi"]["activeRequests"][0]
    assert "missing/ambiguous original provider run or attempt" in current["lastObservation"]["error"]


@pytest.mark.parametrize("fault", ["duplicate-slot", "missing-child", "skipped-child", "pending-child"])
def test_actual_matrix_slots_do_not_hide_missing_executable_coverage(tmp_path, fault):
    task = incidents.setup(tmp_path)["T1242"]
    responses = incidents.load()["responses"]
    for key, receipt in responses.items():
        args = json.loads(key)
        if args[:2] == ["run", "list"]:
            receipt["data"] = [run for run in receipt["data"] if run["databaseId"] == 37743621292]
    key = json.dumps(["run", "view", "37743621292", "--repo", "eye1/pivan", "--json", "jobs"], separators=(",", ":"))
    jobs = responses[key]["data"]["jobs"]
    if fault == "duplicate-slot": jobs.append(copy.deepcopy(next(job for job in jobs if job["name"] == "matrix.name")))
    elif fault == "missing-child": jobs[:] = [job for job in jobs if job["name"] != "Frontend Tests (Vitest 1/2)"]
    else:
        job = next(job for job in jobs if job["name"] == "Frontend Tests (Vitest 1/2)")
        job.update(status="in_progress" if fault == "pending-child" else "completed", conclusion=None if fault == "pending-child" else "skipped")
    with patch.object(mod, "gh_json", side_effect=lambda args: incidents.query(args, responses)):
        result = mod.observe_kanban(task / "kanban.json")
    # Job topology/content is no longer the historical alarm contract; actual
    # pending current jobs still contradict a completed successful outcome.
    assert result["active"] == (1 if fault == "pending-child" else 0)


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
                with pytest.raises(RuntimeError) as expected:
                    incidents.query(args, responses)
                with pytest.raises(RuntimeError) as actual:
                    incidents.captured_query(args, tmp_path)
                assert str(actual.value) == str(expected.value)
            else:
                assert json.dumps(incidents.captured_query(args, tmp_path)) == json.dumps(incidents.query(args, responses))


def test_shell_provider_matches_all_captured_receipts_and_exact_arguments(tmp_path):
    incidents.setup(tmp_path)
    provider = str(tmp_path / '.test-bin/gh')
    env = async_ci_native.environment(tmp_path)
    for key, receipt in incidents.load()['responses'].items():
        args = json.loads(key)
        result = captured_process.run([provider, *args], cwd=tmp_path, env=env, timeout=2)
        if 'error' in receipt:
            assert result.returncode == 2
            assert result.stderr.strip() == receipt['error']
        else:
            assert result.returncode == 0, result.stderr
            assert json.loads(result.stdout) == receipt['data']
    # Joining argv with spaces would incorrectly admit this different query.
    args = next(json.loads(key) for key in incidents.load()['responses'])
    result = captured_process.run([provider, ' '.join(args)], cwd=tmp_path, env=env, timeout=2)
    assert result.returncode == 2
    assert 'uncaptured provider query' in result.stderr


def test_indexed_provider_refuses_foreign_query_binding(tmp_path):
    incidents.setup(tmp_path)
    entry = next((tmp_path / 'responses').glob('*.json'))
    raw = json.loads(entry.read_text())
    args = json.loads(raw['key'])
    raw['key'] = '["foreign"]'
    entry.write_text(json.dumps(raw))
    with pytest.raises(RuntimeError, match='query binding mismatch'):
        incidents.captured_query(args, tmp_path)


def test_captured_provider_does_not_reenter_path_python_adapter(tmp_path):
    incidents.setup(tmp_path)
    trap = tmp_path / '.test-bin/python3'
    trap.write_text('#!/bin/sh\necho unexpected PATH Python adapter >&2\nexit 91\n')
    trap.chmod(0o755)
    provider = str(tmp_path / '.test-bin/gh')
    environment = async_ci_native.environment(tmp_path)
    def invoke(args):
        return subprocess.run([provider, *args], cwd=tmp_path, env=environment,
                              capture_output=True, text=True, timeout=5)
    version = invoke(['--version'])
    assert version.returncode == 0, version.stderr
    assert version.stdout.strip() == 'gh version 2.98.0'
    responses = incidents.load()['responses']
    args = next(json.loads(key) for key, receipt in responses.items() if 'data' in receipt)
    actual = invoke(args)
    assert actual.returncode == 0, actual.stderr
    assert json.loads(actual.stdout) == incidents.query(args, responses)
    unknown = invoke(['api', 'repos/foreign/repo/compare/a...b'])
    assert unknown.returncode == 2
    assert 'uncaptured provider query' in unknown.stderr


def test_unknown_provider_query_is_not_generic_green():
    with pytest.raises(RuntimeError, match="uncaptured"):
        incidents.query(["api", "repos/foreign/repo/compare/a...b"], incidents.load()["responses"])
