"""Rerun-safe detail reuse and observation budgets through the real observer."""
import json
import os
from pathlib import Path
import subprocess
import sys
from unittest.mock import patch

import pytest

import test_workspace_provider_cache as fixture

mod = fixture.mod


def test_offline_fixture_probe_failure_never_falls_back_to_ambient_github(tmp_path, monkeypatch):
    from fixtures import async_ci_native
    provider = tmp_path / '.test-bin/gh'
    provider.parent.mkdir()
    provider.write_text('#!/bin/sh\nexit 2\n')
    provider.chmod(0o755)
    ambient = tmp_path / 'ambient'
    ambient.mkdir()
    marker = tmp_path / 'ambient-selected'
    other = ambient / 'gh'
    other.write_text(f'#!/bin/sh\nprintf selected > "{marker}"\nprintf "gh version 2.98.0\\n"\n')
    other.chmod(0o755)
    monkeypatch.setenv('GH_TOKEN', 'fixture-token-must-not-forward')
    env = async_ci_native.environment(tmp_path)
    assert 'GH_TOKEN' not in env
    env.update(PATH=str(ambient) + os.pathsep + env['PATH'], PIVAN_FIXTURE_GH=str(provider))
    adapter = Path(async_ci_native.__file__).with_name('fixture_managed_tools.py')
    result = subprocess.run([sys.executable, '-I', '-B', str(adapter), 'run', 'gh', '--managed-root',
                             str(tmp_path / 'empty-managed-root'), '--', 'api', 'user'],
                            env=env, text=True, capture_output=True, timeout=10)
    assert result.returncode == 127 and 'No compatible gh' in result.stderr
    assert not marker.exists()


def test_frozen_manifest_projection_preserves_receipts_and_rejects_other_queries():
    from fixtures import real_ci_incidents as incidents
    responses = incidents.load()["responses"]
    key = next(key for key in responses if json.loads(key)[:2] == ["run", "list"])
    original = json.loads(key)
    additive = incidents.manifest_projection(original, current=True)
    assert incidents.query(additive, responses) == responses[key]["data"]
    # Missing attempt/version remains missing, never synthesized as attempt one.
    assert incidents.query(original, responses) == incidents.query(additive, responses)
    unknown = additive[:-1] + [additive[-1] + ",actor"]
    with pytest.raises(RuntimeError, match="uncaptured provider query"):
        incidents.query(unknown, responses)


from fixtures.observer_workload import VersionedProvider


def test_native_fixture_has_no_site_package_dependency(tmp_path):
    fixture_script = Path(__file__).resolve().parents[1] / 'fixtures/observer_reuse_native.py'
    request = dict(version=1, id='stdlib-fixture', operation='remote-ci.observe', workspace=str(tmp_path), payload={})
    result = subprocess.run([sys.executable, '-S', str(fixture_script), 'app'], input=json.dumps(request),
                            text=True, capture_output=True, timeout=30)
    assert result.returncode == 0, result.stdout + result.stderr
    assert json.loads(result.stdout)['result']['failed'] == 5


def test_consecutive_sweeps_reuse_terminal_jobs_without_changing_failure_history(tmp_path):
    fixture.workload(tmp_path)
    first = VersionedProvider(repaired=False)
    before = fixture.observe(tmp_path, first)
    history = {p: json.loads(p.read_text()).get("remoteCi") for p in tmp_path.glob("epics/*/T000[1-5]*/kanban.json")}
    second = VersionedProvider(repaired=False)
    after = fixture.observe(tmp_path, second)
    assert (after["active"], after["failed"], after["unavailable"]) == (5, 5, 1)
    assert before["failed"] == after["failed"] and after["changed"] == 0
    assert {p: json.loads(p.read_text()).get("remoteCi") for p in history} == history
    assert sum(n for args, n in first.calls.items() if args[:2] == ("run", "view")) == 2
    assert not any(args[:2] == ("run", "view") for args in second.calls)
    assert sum(n for args, n in second.calls.items() if args[:2] == ("run", "list")) == 2


@pytest.mark.parametrize("field,value", [("attempt", 2), ("updated", "2026-10-11T08:00:00Z"), ("account", 8)])
def test_changed_identity_invalidates(tmp_path, field, value):
    fixture.workload(tmp_path)
    fixture.observe(tmp_path, VersionedProvider(repaired=False))
    changed = VersionedProvider(repaired=False)
    setattr(changed, field, value)
    assert fixture.observe(tmp_path, changed)["failed"] == 5
    if field == "attempt":
        # Two repositories: fresh attempt-2 jobs plus exact attempt-1 adverse
        # association. Old cached CLI jobs must not replace either proof.
        assert sum(n for args, n in changed.calls.items() if args[0] == "api" and "/jobs?" in args[-1]) == 4
        assert not any(args[:2] == ("run", "view") for args in changed.calls)
    else:
        assert sum(n for args, n in changed.calls.items() if args[:2] == ("run", "view")) == 2


def test_new_repair_evidence_is_not_hidden(tmp_path):
    fixture.workload(tmp_path)
    fixture.observe(tmp_path, VersionedProvider(repaired=False))
    repaired = VersionedProvider()
    assert fixture.observe(tmp_path, repaired)["resolved"] == 5
    assert any(args[:3] == ("run", "view", "101") for args in repaired.calls)


def test_unknown_identity_remains_a_miss(tmp_path):
    fixture.workload(tmp_path)
    fixture.observe(tmp_path, VersionedProvider(repaired=False))
    unknown = fixture.Provider(repaired=False)
    assert fixture.observe(tmp_path, unknown)["failed"] == 5
    assert sum(n for args, n in unknown.calls.items() if args[:2] == ("run", "view")) == 2


@pytest.mark.parametrize("mutation", ["missing-attempt", "invalid-date", "pending", "changed-workflow", "changed-checks"])
def test_manifest_and_contract_changes_are_conservative(tmp_path, mutation):
    fixture.workload(tmp_path)
    fixture.observe(tmp_path, VersionedProvider(repaired=False))
    provider = VersionedProvider(repaired=False)
    def changed(args):
        value = provider(args)
        if args[:2] == ["run", "list"]:
            for run in value:
                if mutation == "missing-attempt":
                    del run["attempt"]
                elif mutation == "invalid-date":
                    run["updatedAt"] = "unknown"
                elif mutation == "pending":
                    run.update(status="in_progress", conclusion=None)
                elif mutation == "changed-workflow":
                    run["workflowDatabaseId"] = 10
        return value
    if mutation == "changed-checks":
        for path in tmp_path.glob("epics/*/T000[1-5]*/kanban.json"):
            data = json.loads(path.read_text())
            request = data["remoteCi"]["activeRequests"][0]
            request["requiredChecks"].append("Additional required check")
            request["requestId"] = mod.deterministic_request_id(request)
            path.write_text(json.dumps(data, indent=2) + "\n")
    result = fixture.observe(tmp_path, changed)
    assert result["active"] == 5 and result["resolved"] == 0
    assert sum(n for args, n in provider.calls.items() if args[:2] == ("run", "view")) == 2


@pytest.mark.parametrize("damage", ["deleted", "corrupt", "valid-json-corruption", "oversized", "unsupported", "symlink"])
def test_disposable_storage_faults_safely_miss(tmp_path, damage):
    fixture.workload(tmp_path)
    fixture.observe(tmp_path, VersionedProvider(repaired=False))
    path = tmp_path / "tmp/.remote-ci-observer/details.json"
    if damage == "deleted":
        path.unlink()
    elif damage == "corrupt":
        path.write_text("{")
    elif damage == "valid-json-corruption":
        data = json.loads(path.read_text())
        for entry in data['entries'].values():
            entry['jobs'][0]['conclusion'] = 'success'
        path.write_text(json.dumps(data))
    elif damage == "oversized":
        path.write_bytes(b"x" * (2 * 1024 * 1024 + 1))
    elif damage == "unsupported":
        path.write_text('{"version": 999, "entries": {}}')
    else:
        outside = tmp_path / "outside"
        outside.write_text("must remain unchanged")
        path.unlink()
        path.symlink_to(outside)
    provider = VersionedProvider(repaired=False)
    assert fixture.observe(tmp_path, provider)["failed"] == 5
    assert sum(n for args, n in provider.calls.items() if args[:2] == ("run", "view")) == 2
    if damage == "symlink":
        assert outside.read_text() == "must remain unchanged"


def test_directory_symlink_cannot_redirect_cache_writes(tmp_path):
    fixture.workload(tmp_path)
    outside = tmp_path / "outside"
    outside.mkdir()
    (tmp_path / "tmp").mkdir()
    (tmp_path / "tmp/.remote-ci-observer").symlink_to(outside)
    assert fixture.observe(tmp_path, VersionedProvider(repaired=False))["failed"] == 5
    assert not list(outside.iterdir())


def test_interrupted_write_residue_is_bounded_and_busy_writer_is_a_safe_miss(tmp_path):
    import fcntl
    from remote_ci_details import DetailStore, MAX_BYTES
    store = DetailStore(tmp_path)
    store.open()
    cache = tmp_path / 'tmp/.remote-ci-observer'
    pending = cache / 'details.pending'
    pending.write_text('interrupted previous write')
    jobs = [{"name": "Rust Build", "status": "completed", "conclusion": "failure", "detailsUrl": None}]
    store.put(['identity'], jobs)
    store.close()
    assert not pending.exists() and (cache / 'details.json').stat().st_size <= MAX_BYTES
    with (cache / 'write.lock').open('r+') as writer:
        fcntl.flock(writer.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        pending.write_text('owned in-flight slot')
        busy = DetailStore(tmp_path)
        busy.open()
        busy.put(['other'], jobs)
        busy.close()
        assert pending.read_text() == 'owned in-flight slot'
    reader = DetailStore(tmp_path)
    reader.open()
    assert reader.get(['other']) is None and reader.get(['identity']) == jobs
    reader.close()


def test_store_expiry_eviction_clock_rollback_and_concurrent_replacement(tmp_path):
    from remote_ci_details import DetailStore, MAX_ENTRIES
    jobs = [{"name": "Rust Build", "status": "completed", "conclusion": "failure", "detailsUrl": None}]
    left, right = DetailStore(tmp_path), DetailStore(tmp_path)
    with patch("remote_ci_details.time.time", return_value=10000):
        left.open()
        right.open()
        for index in range(MAX_ENTRIES + 1):
            left.put([index], jobs)
        assert left.get([0]) is None and left.get([MAX_ENTRIES]) == jobs
        left.close()
        right.put(["concurrent"], jobs)
        right.close()  # A concurrent lost insertion is a safe miss, never corruption.
        reader = DetailStore(tmp_path)
        reader.open()
        assert reader.get([MAX_ENTRIES]) is None and reader.get(["concurrent"]) == jobs
    with patch("remote_ci_details.time.time", return_value=9999):
        assert reader.get(["concurrent"]) is None
    with patch("remote_ci_details.time.time", return_value=13601):
        assert reader.get(["concurrent"]) is None
    reader.close()


def test_fresh_helper_processes_and_workspace_isolation(tmp_path):
    fixture.workload(tmp_path)
    script = '''
import json, sys
from pathlib import Path
sys.path[:0] = sys.argv[1:4]
from test_observer_detail_reuse import VersionedProvider
import test_workspace_provider_cache as fixture
provider = VersionedProvider(repaired=False)
result = fixture.observe(Path(sys.argv[4]), provider)
print(json.dumps({"failed": result["failed"], "details": sum(n for args, n in provider.calls.items() if args[:2] == ("run", "view"))}))
'''
    tests = Path(__file__).resolve().parents[1]
    runtime = tests.parent / "runtime/agent"
    def process(root):
        result = subprocess.run([sys.executable, "-c", script, str(runtime), str(tests), str(tests / "agent"), str(root)],
                                env={k: v for k, v in os.environ.items() if not k.startswith("PIVAN_")},
                                text=True, capture_output=True, check=True, timeout=30)
        return json.loads(result.stdout)
    assert process(tmp_path) == {"failed": 5, "details": 2}
    assert process(tmp_path) == {"failed": 5, "details": 0}
    other = tmp_path / "other-workspace"
    fixture.workload(other)
    assert process(other) == {"failed": 5, "details": 2}


def test_budget_clips_reads_and_reports_exhaustion_without_retry():
    from remote_ci_details import Budget, ObservationBudgetExceeded
    with patch("remote_ci_details.time.monotonic", return_value=0):
        budget = Budget()
        budget.begin_task()
    with patch.object(mod, "_OBSERVATION_BUDGET", budget), patch("remote_ci_details.time.monotonic", return_value=40), patch.object(
            mod.subprocess, "run", side_effect=subprocess.TimeoutExpired("gh", 5)) as provider:
        with pytest.raises(ObservationBudgetExceeded, match="provider read budget"):
            mod._gh_json(["api", "user"])
        assert provider.call_count == 1 and provider.call_args.kwargs["timeout"] == 5
    with patch("remote_ci_details.time.monotonic", return_value=150):
        with pytest.raises(ObservationBudgetExceeded, match="exhausted"):
            budget.timeout()


def test_slow_sweeps_preserve_counts_receipts_and_make_tail_progress(tmp_path):
    from remote_ci_details import ObservationBudgetExceeded
    fixture.workload(tmp_path)
    fixture.observe(tmp_path, VersionedProvider(repaired=False))
    # Make all five contracts distinct to expose tail progress rather than sharing.
    for index, path in enumerate(tmp_path.glob("epics/*/T000[1-5]*/kanban.json")):
        data = json.loads(path.read_text())
        request = data["remoteCi"]["activeRequests"][0]
        request["repository"]["name"] = f"repo{index}"
        request["pullRequest"]["url"] = f"https://github.com/example-org/repo{index}/pull/1"
        request["requestId"] = mod.deterministic_request_id(request)
        path.write_text(json.dumps(data, indent=2) + "\n")
    saved = {p: p.read_bytes() for p in tmp_path.glob("epics/*/T000[1-5]*/kanban.json")}
    visited = []
    for sweep in range(2):
        clock = [0]
        def slow(args):
            remaining = mod._OBSERVATION_BUDGET.timeout()
            delay = 20
            clock[0] += min(delay, remaining)
            visited.append(args[args.index("--repo") + 1] if "--repo" in args else "account")
            if delay >= remaining:
                raise ObservationBudgetExceeded("remote CI observation provider budget exhausted")
            # Empty fresh manifests: no invented success or overwritten receipts.
            return []
        with patch("remote_ci_details.SWEEP_SECONDS", 50), patch("remote_ci_details.TASK_SECONDS", 25), patch(
                "remote_ci_details.time.monotonic", side_effect=lambda: clock[0]):
            result = fixture.observe(tmp_path, slow)
        assert clock[0] <= 50
        assert result["active"] == 5 and result["failed"] == 5 and result["resolved"] == 0
        assert result["unavailable"] >= 3
        assert {p: p.read_bytes() for p in saved} == saved
        assert any("budget" in item.get("error", "") for item in result["items"])
    assert len(set(visited)) == 5  # Second normal sweep begins at the deferred tail.


@pytest.mark.parametrize('stage', ['preflight-proof', 'postprocessing-proof'])
def test_proof_budget_outside_request_loop_reports_persisted_facts(tmp_path, stage):
    from remote_ci_details import ObservationBudgetExceeded
    fixture.workload(tmp_path)
    fixture.observe(tmp_path, VersionedProvider(repaired=False))
    saved = {path: path.read_bytes() for path in tmp_path.glob('epics/*/T*/kanban.json')}
    original = mod.remove_superseded_feature_requests
    calls = [0]
    def proof(metadata, active, history):
        calls[0] += 1
        if stage == 'preflight-proof' or calls[0] % 2 == 0:
            raise ObservationBudgetExceeded('remote CI observation proof budget exhausted')
        return original(metadata, active, history)
    with patch.object(mod, 'remove_superseded_feature_requests', side_effect=proof):
        result = fixture.observe(tmp_path, VersionedProvider())
    assert (result['active'], result['failed'], result['unavailable'], result['changed']) == (5, 5, 6, 0)
    assert {path: path.read_bytes() for path in saved} == saved
    assert all('budget' in item.get('error', '') for item in result['items'][:5])


def test_full_read_timeout_preserves_red_facts_and_is_shared_only_within_sweep(tmp_path):
    fixture.workload(tmp_path)
    fixture.observe(tmp_path, VersionedProvider(repaired=False))
    with patch.object(mod, "_run_gh_json", side_effect=subprocess.TimeoutExpired("gh", 30)) as transport:
        result = mod.observe_workspace_result(tmp_path)
    assert (result["active"], result["failed"], result["unavailable"]) == (5, 5, 6)
    assert transport.call_count == 2  # Shared read failure, not four repeated 30-second reads.
    assert mod._PROVIDER_CACHE is None
    assert fixture.observe(tmp_path, VersionedProvider())["resolved"] == 5


@pytest.mark.parametrize("interruption", ["budget", "cancel"])
def test_partial_progress_and_context_restoration(tmp_path, interruption):
    from remote_ci_details import ObservationBudgetExceeded
    fixture.workload(tmp_path)
    fixture.observe(tmp_path, VersionedProvider(repaired=False))
    provider = VersionedProvider()
    def interrupted(args):
        if "distinct" in " ".join(args):
            if interruption == "budget":
                raise ObservationBudgetExceeded("remote CI observation provider budget exhausted")
            raise KeyboardInterrupt("owned observation cancellation")
        return provider(args)
    if interruption == "cancel":
        with pytest.raises(KeyboardInterrupt):
            fixture.observe(tmp_path, interrupted)
    else:
        result = fixture.observe(tmp_path, interrupted)
        assert (result["resolved"], result["active"], result["failed"], result["unavailable"]) == (4, 1, 1, 2)
    assert mod._PROVIDER_CACHE is None and mod._DETAIL_STORE is None and mod._OBSERVATION_BUDGET is None
    for path in tmp_path.glob("epics/*/T000[1-4]*/kanban.json"):
        data = json.loads(path.read_text())["remoteCi"]
        assert data["activeRequests"] == []
        assert {run["conclusion"] for run in data["runHistory"]} == {"failure", "success"}
    last = json.loads(next(tmp_path.glob("epics/*/T0005*/kanban.json")).read_text())["remoteCi"]
    assert last["activeRequests"][0]["state"] == "failed"


@pytest.mark.parametrize("damage", ["empty", "nonterminal"])
def test_empty_or_nonterminal_cached_jobs_and_unavailable_account_are_misses(tmp_path, damage):
    fixture.workload(tmp_path)
    fixture.observe(tmp_path, VersionedProvider(repaired=False))
    path = tmp_path / "tmp/.remote-ci-observer/details.json"
    data = json.loads(path.read_text())
    for entry in data["entries"].values():
        if damage == "empty":
            entry["jobs"] = []
        else:
            entry["jobs"][0]["status"] = "in_progress"
    path.write_text(json.dumps(data))
    provider = VersionedProvider(repaired=False)
    assert fixture.observe(tmp_path, provider)["failed"] == 5
    assert sum(n for args, n in provider.calls.items() if args[:2] == ("run", "view")) == 2
    unavailable = VersionedProvider(repaired=False)
    def auth_unavailable(args):
        if args == ["api", "user"]:
            raise RuntimeError("account freshness unavailable")
        return unavailable(args)
    assert fixture.observe(tmp_path, auth_unavailable)["failed"] == 5
    assert sum(n for args, n in unavailable.calls.items() if args[:2] == ("run", "view")) == 2
