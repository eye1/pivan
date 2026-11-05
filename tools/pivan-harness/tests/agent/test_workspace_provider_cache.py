"""Sweep-local provider reuse: real observer/persistence, only _gh_json replaced."""
import copy
import json
import subprocess
from collections import Counter
from unittest.mock import patch

import pytest

from fixtures.observer_workload import workload, Provider
import test_rh_kanban_remote_ci as remote
from incremental_ci_jobs import job
from test_exact_merge_delegation import queued, control, execute, stored, seed

mod = remote.mod
NOW = "2026-10-10T16:30:00Z"


def observe(root, provider, observer=None):
    with patch.object(mod, "_gh_json", side_effect=provider), patch.object(mod, "now_iso", return_value=NOW), patch.object(
            mod, "gh_command", side_effect=AssertionError("evidence-only sweep cannot merge")):
        return (observer or mod.observe_workspace_result)(root)


def restore(saved):
    for path, content in saved.items():
        path.write_bytes(content)


def test_shared_queries_and_semantic_parity(tmp_path):
    saved = workload(tmp_path)
    provider = Provider()
    result = observe(tmp_path, provider)
    assert (result["tasks"], result["resolved"], result["active"], result["unavailable"]) == (8, 5, 0, 1)
    assert "delegations" not in result
    assert len(provider.calls) == 8  # Four identities/group; no alarm input-tree equivalence reads.
    assert sum(provider.calls.values()) == 8
    after = {path: path.read_bytes() for path in saved}
    for path in list(saved)[:5]:
        history = json.loads(after[path])["remoteCi"]["runHistory"]
        assert {entry["conclusion"] for entry in history} == {"failure", "success"}
        assert history[-1]["checks"] == [job("Rust Build")]
        assert json.loads(after[path])["handoffEvidence"] == "baseline"
    # Compare against the original per-task cache lifetime under identical evidence.
    restore(saved)
    baseline = Provider()
    original = getattr(mod.observe_workspace_result, "__wrapped__", mod.observe_workspace_result)
    assert observe(tmp_path, baseline, original) == result
    assert {path: path.read_bytes() for path in saved} == after
    assert sum(baseline.calls.values()) == 20  # Five decisions × four query identities.
    # Idle/history-only/malformed and settled records perform no provider work or writes.
    empty = Provider()
    assert observe(tmp_path, empty)["changed"] == 0
    assert not empty.calls
    assert {path: path.read_bytes() for path in saved} == after


def test_next_sweep_and_standalone_read_changed_provider_facts(tmp_path):
    saved = workload(tmp_path)
    failed = Provider(repaired=False)
    assert observe(tmp_path, failed)["failed"] == 5
    assert mod._PROVIDER_CACHE is None
    repaired = Provider()
    assert observe(tmp_path, repaired)["resolved"] == 5
    assert sum(repaired.calls.values()) == 8
    restore(saved)
    fresh = Provider()
    with patch.object(mod, "_gh_json", side_effect=fresh):
        assert mod.observe_kanban(next(iter(saved)))["resolved"] == 1
        assert mod.observe_kanban(list(saved)[1])["resolved"] == 1
    assert sum(fresh.calls.values()) == 8  # Independent standalone decisions.


@pytest.mark.parametrize("error", [RuntimeError("provider unavailable"), subprocess.TimeoutExpired("gh", 30)])
def test_shared_errors_do_not_leak_into_next_sweep(tmp_path, error):
    workload(tmp_path)
    with patch.object(mod, "_gh_json", side_effect=error) as provider:
        result = mod.observe_workspace_result(tmp_path)
        assert result["unavailable"] == 6 and provider.call_count == 2
    assert mod._PROVIDER_CACHE is None
    assert observe(tmp_path, Provider())["resolved"] == 5


def test_deep_copy_exact_keys_saturation_and_exception_cleanup():
    calls = Counter()
    def query(args):
        calls[tuple(args)] += 1
        return {"nested": ["original"]}
    @mod.provider_cached
    def nested():
        value = mod.gh_json(["repo", "ref", "workflow", "sha"])
        value["nested"].append("changed")
        return mod.gh_json(["repo", "ref", "workflow", "sha"])
    @mod.provider_cached
    def operation():
        cache = mod._PROVIDER_CACHE
        assert nested() == {"nested": ["original"]}
        assert mod._PROVIDER_CACHE is cache
        for position in range(4):
            args = ["repo", "ref", "workflow", "sha"]
            args[position] += "-distinct"
            mod.gh_json(args)
        for index in range(130):
            mod.gh_json([str(index)])
        assert len(cache) == 128
        mod.gh_json(["129"])
        assert calls[("129",)] == 2
        raise ValueError("abort decision")
    with patch.object(mod, "_gh_json", side_effect=query):
        with pytest.raises(ValueError, match="abort decision"):
            operation()
        assert mod._PROVIDER_CACHE is None
        nested()
    assert calls[("repo", "ref", "workflow", "sha")] == 2


def test_workspace_exception_restores_outer_cache(tmp_path):
    @mod.provider_cached
    def outer():
        cache = mod._PROVIDER_CACHE
        with pytest.raises(RuntimeError, match="not a directory"):
            mod.observe_workspace_result(tmp_path / "missing")
        assert mod._PROVIDER_CACHE is cache
    outer()
    assert mod._PROVIDER_CACHE is None


def test_fresh_legacy_provider_reconciliation_bypasses_evidence_cache_without_effects(queued):
    path, request, pr = queued
    seed(queued)
    merged = {**pr, "state": "MERGED", "mergedAt": NOW, "mergeCommit": {"oid": "b" * 40}}
    reads = []
    def provider(args):
        reads.append(args)
        if args == ["cached-evidence"]:
            return {"state": "before"}
        return copy.deepcopy(pr if len(reads) == 2 else merged)
    @mod.provider_cached
    def sweep():
        assert mod.gh_json(["cached-evidence"])["state"] == "before"
        with pytest.raises(RuntimeError, match="retired"):
            control(queued)
        assert mod.observe_kanban(path)["resolved"] == 0
        assert mod.observe_kanban(path)["resolved"] == 1  # Fresh provider confirmation, not a merge effect.
        assert mod.gh_json(["cached-evidence"])["state"] == "before"
    with patch.object(mod, "_gh_json", side_effect=provider), patch.object(mod, "now_iso", return_value=NOW), patch.object(mod, "gh_command") as mutation:
        sweep()
        mutation.assert_not_called()
    assert len(reads) == 3
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"]["state"] == "merged"


def test_sweep_never_merges_and_revocation_survives_cached_evidence(queued):
    path, _, pr = queued
    with patch.object(mod, "_gh_json", return_value=pr), patch.object(mod, "gh_command") as merge:
        seed(queued)
        assert "delegations" not in mod.observe_workspace_result(path.parents[3])
        control(queued, "revoke", 1)
        assert "delegations" not in mod.observe_workspace_result(path.parents[3])
        # Neither old grants nor cached evidence can revive an executor.
        with pytest.raises(RuntimeError, match="retired"):
            mod.observe_workspace_result(path.parents[3], allow_merge=True)
        merge.assert_not_called()
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"]["state"] == "revoked"
