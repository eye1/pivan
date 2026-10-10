"""Sweep-local provider reuse: real observer/persistence, only _gh_json replaced."""
import copy
import json
import subprocess
from collections import Counter
from unittest.mock import patch

import pytest

import test_incremental_ci_inputs as inputs
import test_rh_kanban_remote_ci as remote
from incremental_ci_jobs import job
from test_exact_merge_delegation import queued, control, execute, stored

mod = remote.mod
NOW = "2026-10-10T16:30:00Z"


def workload(root):
    """Four shared base contracts, one distinct repo/ref/workflow/revision + idle neighbors."""
    saved = {}
    helper = remote.RemoteCiRegistrationTests()
    for index in range(1, 9):
        task = root / f"epics/E0005-fixture/T{index:04d}-fixture"
        task.mkdir(parents=True)
        path = task / "kanban.json"
        data = remote.canonical()
        if index <= 5:
            request = helper.make_base_request(task, required_checks=["Rust Build", "Frontend Tests (Vitest 1/2)"])
            if index == 5:
                request["repository"]["name"] = "distinct"
                request["workflow"] = {"name": "Other", "path": ".github/workflows/other.yaml", "id": None}
                request.update(targetBranch="other", targetRef="refs/heads/other", requiredSha="distinct-before")
                request["pullRequest"] = {"number": 1, "url": "https://github.com/example-org/distinct/pull/1"}
                request["requestId"] = mod.deterministic_request_id(request)
            data["remoteCi"] = {"activeRequests": [request], "runHistory": []}
        elif index == 7:
            data["remoteCi"] = {"activeRequests": [], "runHistory": []}
        path.write_text("{" if index == 8 else json.dumps(data, indent=2) + "\n")
        saved[path] = path.read_bytes()
    return saved


class Provider:
    def __init__(self, *, repaired=True):
        self.repaired = repaired
        self.calls = Counter()

    def __call__(self, args):
        self.calls[tuple(args)] += 1
        distinct = "distinct" in " ".join(args)
        repo = "example-org/distinct" if distinct else "example-org/repohub-gui"
        before, after = ("distinct-before", "distinct-after") if distinct else ("abc123", "def456")
        if args[:2] == ["run", "list"]:
            branch = args[args.index("--branch") + 1]
            return [dict(databaseId=rid, url=f"https://github.com/{repo}/actions/runs/{rid}",
                         headSha=sha, headBranch=branch, status="completed", conclusion=conclusion,
                         workflowName="Other" if distinct else "CI", createdAt=created)
                    for rid, sha, conclusion, created in ([(100, before, "failure", "2026-07-22T12:00:00Z")]
                        + ([(101, after, "success", "2026-07-22T12:05:00Z")] if self.repaired else []))]
        if args[:2] == ["run", "view"]:
            original = args[2] == "100"
            jobs = [job("Rust Build", "failure" if original or not self.repaired else "success")]
            if original:
                jobs.append(job("Frontend Tests (Vitest 1/2)"))
            return {"jobs": jobs}
        if args[0] == "api" and "/compare/" in args[1]:
            return {"status": "ahead"}
        if args[0] == "api" and "/git/trees/" in args[1]:
            return inputs.tree({"src/App.tsx": "same", "src-tauri/src/measurement_storage.rs":
                                "old" if before + "?" in args[1] else "new"})
        raise AssertionError(f"unexpected provider query: {args}")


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
    assert result["delegations"] == []
    assert len(provider.calls) == 12  # six query identities per group
    assert sum(provider.calls.values()) == 12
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
    assert sum(baseline.calls.values()) == 30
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
    assert sum(repaired.calls.values()) == 12
    restore(saved)
    fresh = Provider()
    with patch.object(mod, "_gh_json", side_effect=fresh):
        assert mod.observe_kanban(next(iter(saved)))["resolved"] == 1
        assert mod.observe_kanban(list(saved)[1])["resolved"] == 1
    assert sum(fresh.calls.values()) == 12  # Independent standalone decisions.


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


def test_fresh_grant_admission_reconciliation_and_mutation_invalidation(queued):
    path, request, pr = queued
    merged = {**pr, "state": "MERGED", "mergedAt": NOW, "mergeCommit": {"oid": "b" * 40}}
    reads = []
    def provider(args):
        reads.append(args)
        if args == ["cached-evidence"]:
            return {"state": "before" if len(reads) == 1 else "after"}
        return copy.deepcopy(merged if len(reads) >= 5 else pr)
    @mod.provider_cached
    def sweep():
        assert mod.gh_json(["cached-evidence"])["state"] == "before"
        control(queued)  # fresh grant
        assert execute(queued)["resolved"] == 1  # fresh observation, admission, reconciliation
        assert mod.gh_json(["cached-evidence"])["state"] == "after"
    with patch.object(mod, "_gh_json", side_effect=provider), patch.object(mod, "now_iso", return_value=NOW), patch.object(mod.subprocess, "run",
            return_value=subprocess.CompletedProcess([], 0, "", "")) as mutation:
        sweep()
    assert len(reads) == 6
    assert mutation.call_args.args[0][-2:] == ["--match-head-commit", request["requiredSha"]]
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"]["state"] == "merged"


def test_sweep_never_merges_and_revocation_survives_cached_evidence(queued):
    path, _, pr = queued
    with patch.object(mod, "_gh_json", return_value=pr), patch.object(mod, "gh_command") as merge:
        control(queued)
        assert len(mod.observe_workspace_result(path.parents[3])["delegations"]) == 1
        control(queued, "revoke", 1)
        assert mod.observe_workspace_result(path.parents[3])["delegations"] == []
        # Legacy mutating sweep has no exact execution identity and cannot gain one from the cache.
        mod.observe_workspace_result(path.parents[3], allow_merge=True)
        merge.assert_not_called()
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"]["state"] == "revoked"
