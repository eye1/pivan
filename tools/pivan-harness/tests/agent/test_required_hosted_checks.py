"""Authoritative current-head requirements, plus both actual merge entrypoints."""
import base64
import copy
import json
from types import SimpleNamespace

import pytest

import required_hosted_checks as gate
from hosted_check_fixtures import no_workflows
from test_rh_task_pr_merge import POLICY, Fixture
from test_rh_kanban_remote_ci import mod, canonical

HEAD = "a" * 40
PR = dict(number=42, url="https://github.com/example/fixture/pull/42", state="OPEN", isDraft=False,
          headRefOid=HEAD, headRefName="feature", baseRefName="main", reviewDecision="", mergeStateStatus="CLEAN",
          statusCheckRollup=[])


class Provider:
    def __init__(self, mode="success", workflow=False):
        self.mode, self.workflow, self.calls = mode, workflow, []
        self.pr = copy.deepcopy(PR)
        self.pr["statusCheckRollup"] = [{"name": "required", "status": "completed", "conclusion": "success"}]
        self.base = no_workflows(self.pr)
        self.inputs = dict(gate.coverage.SUPPORTED_INPUTS)
        self.inputs["src/file.ts"] = "b" * 40
        self.run = dict(id=20, head_sha=HEAD, head_branch="feature", event="push", path=".github/workflows/ci.yaml",
                        repository={"full_name": "example/fixture"}, run_attempt=2, status="completed", conclusion="success")
        self.jobs = [dict(id=i + 1, name=name, run_id=20, head_sha=HEAD, run_attempt=2,
                          status="completed", conclusion="success") for i, name in enumerate(
                              ["Classify changed paths", *gate.coverage.DOMAINS])]

    def query(self, args):
        endpoint = args[1]
        self.calls.append(endpoint)
        if self.mode == "api":
            raise RuntimeError("credentials/API unavailable")
        if "/git/trees/" in endpoint:
            values = self.inputs if self.workflow else {}
            if "/" + "c" * 40 + "?" in endpoint:
                values = dict(gate.coverage.SUPPORTED_INPUTS)
            return {"truncated": self.mode == "truncated-tree", "tree": [
                dict(path=k, sha=v, type="blob") for k, v in values.items()]}
        if "/compare/" in endpoint:
            return {"merge_base_commit": {"sha": "c" * 40}}
        if "/actions/workflows/" in endpoint:
            return {"total_count": 1, "workflow_runs": [copy.deepcopy(self.run)]}
        if "/actions/runs/20/jobs" in endpoint:
            return {"total_count": len(self.jobs), "jobs": copy.deepcopy(self.jobs)}
        if "/actions/runs/20" in endpoint:
            return copy.deepcopy(self.run)
        raw = self.base(args)
        if "/protection" in endpoint:
            if self.mode == "ruleset":
                raw["required_status_checks"] = None
            if self.mode == "legacy":
                raw["required_status_checks"]["checks"] = [{"context": "required", "app_id": -1}]
        if "/rules/branches/" in endpoint and self.mode == "ruleset":
            return [{"type": "required_status_checks", "parameters": {
                "required_status_checks": [{"context": "required", "integration_id": 1}]}}]
        if "/check-runs" in endpoint:
            check = raw["check_runs"][0]
            if self.mode in {"pending", "queued", "in_progress"}:
                check.update(status=self.mode, conclusion=None)
            if self.mode in {"failure", "cancelled", "timed_out", "action_required", "skipped", "neutral"}:
                check["conclusion"] = self.mode
            if self.mode == "stale":
                check["head_sha"] = "f" * 40
            if self.mode == "wrong-app":
                check["app"]["id"] = 2
            if self.mode in {"missing", "legacy"}:
                raw = {"total_count": 0, "check_runs": []}
            if self.mode == "malformed":
                raw = []
            if self.mode == "truncated-checks":
                raw["total_count"] = 2
        if "/statuses" in endpoint and self.mode == "legacy":
            return [{"id": 8, "context": "required", "state": "success"},
                    {"id": 7, "context": "required", "state": "failure"}]
        return raw


@pytest.mark.parametrize("mode,state", [("success", "success"), ("ruleset", "success"), ("legacy", "success"),
    ("pending", "pending"), ("queued", "pending"), ("in_progress", "pending"), ("missing", "pending"),
    *[(name, "failed") for name in ("failure", "cancelled", "timed_out", "action_required", "skipped", "neutral")],
    *[(name, "unknown") for name in ("api", "stale", "malformed", "truncated-tree", "truncated-checks")]])
def test_same_provider_matrix_at_both_merge_entrypoints(tmp_path, monkeypatch, capsys, mode, state):
    exercise_merge_entrypoints(tmp_path, monkeypatch, capsys, Provider(mode), state)


def exercise_merge_entrypoints(tmp_path, monkeypatch, capsys, provider, state):
    repository = getattr(provider, "repository", "example/fixture")
    # Real foreground main with a disposable Git root; only provider I/O replaced.
    (tmp_path / "git").mkdir()
    fixture = Fixture(tmp_path / "git")
    fixture.git(fixture.primary, "remote", "set-url", "origin", f"https://github.com/{repository}.git")
    current = {**provider.pr, "headRefOid": fixture.head}
    if repository == "example/fixture":
        provider.pr["headRefOid"] = fixture.head
        provider.base = no_workflows(provider.pr)
    else:
        provider.rebind_head(fixture.head)
    calls = []
    actual_run = POLICY.run
    def foreground(args, cwd, **kwargs):
        if args[0] != "gh":
            return actual_run(args, cwd, **kwargs)
        if args[1] == "api":
            return SimpleNamespace(stdout=json.dumps(provider.query(args[1:])), returncode=0)
        calls.append(args)
        response = current
        if any(call[1:3] == ["pr", "merge"] for call in calls):
            response = {**current, "state": "MERGED", "mergedAt": "2026-11-04T00:00:00Z", "mergeCommit": {"oid": fixture.head}}
        return SimpleNamespace(stdout=json.dumps(response), stderr="", returncode=0)
    monkeypatch.setattr(POLICY, "run", foreground)
    code = POLICY.main(["--repo", str(fixture.feature), "--pr", "42", "--head", fixture.head, "--squash", "--skip-main-sync"])
    report = json.loads(capsys.readouterr().out)
    assert report["merge"]["hostedChecks"]["state"] == state
    assert (code == 0) == (state == "success")
    assert sum(call[1:3] == ["pr", "merge"] for call in calls) == (state == "success")

    # Each entrypoint observes the same race from its own fresh discovery.
    if hasattr(provider, "detail_reads"):
        provider.detail_reads = 0
    # Real delayed processing with real task/control identity and the same evidence.
    path = tmp_path / "epics/E0005-fixture/T1230-fixture/kanban.json"
    path.parent.mkdir(parents=True)
    owner, name = repository.split("/")
    request = mod.build_request(kanban_path=path, owner=owner, name=name, repo_label=name, kind="feature",
        workflow={"name": "CI", "path": None, "id": None}, required_checks=[], target_branch="feature",
        target_ref="refs/heads/feature", required_sha=fixture.head, pull_request={"number": 42, "url": current["url"]},
        registered_at="2026-11-04T00:00:00Z", state="merge-pending")
    request["mergeDelegation"] = {"state": "granted", "headSha": fixture.head, "baseBranch": "main", "version": 1}
    data = canonical()
    path.write_text(json.dumps(data))
    monkeypatch.setattr(mod, "_gh_json", provider.query)
    merged = {**current, "state": "MERGED", "mergeCommit": {"oid": fixture.head}, "mergedAt": "2026-11-04T00:00:00Z"}
    views = iter([current, merged])
    monkeypatch.setattr(mod, "pr_view_for_request", lambda _: next(views))
    effects = []
    monkeypatch.setattr(mod, "gh_command", lambda args: effects.append(args) or SimpleNamespace(returncode=0))
    if state == "unknown":
        with pytest.raises(RuntimeError, match="unavailable"):
            mod.process_merge_pending_request(path, data, request, [], begin_execution=lambda _: None)
    else:
        action, updated, _ = mod.process_merge_pending_request(path, data, request, [], begin_execution=lambda _: None)
        assert (action == "merged") == (state == "success")
        if state != "success":
            assert updated["state"] == ("failed" if state == "failed" else "merge-pending")
    assert len(effects) == (state == "success")
    if effects:
        assert effects[0][-2:] == ["--match-head-commit", fixture.head]
    if repository != "example/fixture" and state == "success":
        assert report["merge"]["hostedChecks"]["policy"] == "trainer-pr-v1"
        assert report["merge"]["hostedChecks"]["run"] == 20
        assert report["merge"]["hostedChecks"]["attempt"] == 2


def test_workflow_scope_conditional_na_and_optional_failure():
    provider = Provider(workflow=True)
    # Only frontend changed relative to merge-base: harness/Rust explicitly N/A.
    provider.jobs = [job for job in provider.jobs if job["name"] == "Classify changed paths" or gate.coverage.DOMAINS.get(job["name"]) == "node_ci"]
    provider.jobs.append(dict(id=90, name="Optional experiment", run_id=20, head_sha=HEAD, run_attempt=2,
                              status="completed", conclusion="failure"))
    result = gate.evaluate(provider.query, "example/fixture", PR)
    assert result["state"] == "success", result
    assert set(gate.coverage.HARNESS_CHECKS) <= set(result["notApplicable"])
    assert result["attempt"] == 2 and result["run"] == 20


@pytest.mark.parametrize("change,state", [("wrong-branch", "unknown"), ("old-head", "unknown"), ("wrong-workflow", "unknown"),
    ("old-attempt", "unknown"), ("pending", "pending"), ("failed", "failed"), ("missing", "pending"),
    ("skipped", "failed"), ("unknown-workflow", "unknown"), ("unsupported-input", "unknown")])
def test_declared_workflow_rejects_incomplete_or_unrelated_evidence(change, state):
    provider = Provider(workflow=True)
    if change == "wrong-branch": provider.run["head_branch"] = "main"
    if change == "old-head": provider.run["head_sha"] = "f" * 40
    if change == "wrong-workflow": provider.run["path"] = ".github/workflows/nightly.yaml"
    if change == "old-attempt": provider.run["run_attempt"] = 0
    if change == "pending": provider.run["status"] = "in_progress"
    if change == "failed": provider.run["conclusion"] = "failure"
    if change == "missing": provider.jobs = [j for j in provider.jobs if j["name"] != "Frontend Tests (Vitest 2/2)"]
    if change == "skipped": provider.jobs[1]["conclusion"] = "skipped"
    if change == "unknown-workflow": provider.inputs[".github/workflows/unknown.yaml"] = "f" * 40
    if change == "unsupported-input": provider.inputs[".github/workflows/ci.yaml"] = "f" * 40
    assert gate.evaluate(provider.query, "example/fixture", PR)["state"] == state


def test_both_harness_batches_are_required():
    provider = Provider(workflow=True)
    provider.inputs["tools/pivan-harness/runtime/agent/new.py"] = "d" * 40
    provider.jobs = [job for job in provider.jobs if job["name"] != "Harness tests (Linux 2/2)"]
    result = gate.evaluate(provider.query, "example/fixture", PR)
    assert result["state"] == "pending" and "Linux 2/2" in result["reason"]


def test_paginated_complete_evidence_and_truncation():
    items = [{"id": i + 1} for i in range(101)]
    calls = []
    def query(args):
        calls.append(args)
        return {"total_count": 101, "items": items[:100] if len(calls) == 1 else items[100:]}
    assert gate.pages(query, "fixture", "items") == items and len(calls) == 2
    with pytest.raises(gate.Gate, match="truncated"):
        gate.pages(lambda _: {"total_count": 101, "items": items[:99]}, "fixture", "items")


def test_declared_conditional_na_is_not_skipped_required_success():
    provider = Provider(workflow=True)
    provider.pr["statusCheckRollup"][0]["name"] = "Harness tooling (Linux)"
    provider.base = no_workflows(provider.pr)
    base = provider.query
    def query(args):
        raw = base(args)
        if "/check-runs" in args[1]:
            raw["check_runs"][0].update(conclusion="skipped", app={"id": 1, "slug": "github-actions"},
                details_url="https://github.com/example/fixture/actions/runs/20/job/200")
        return raw
    result = gate.evaluate(query, "example/fixture", PR)
    assert result["state"] == "success", result
    assert "Harness tooling (Linux)" in result["notApplicable"]
    provider.inputs["tools/pivan-harness/runtime/agent/new.py"] = "d" * 40
    assert gate.evaluate(query, "example/fixture", PR)["state"] == "failed"


def test_changed_attempt_during_job_discovery_refuses():
    provider = Provider(workflow=True)
    base = provider.query
    reads = 0
    def query(args):
        nonlocal reads
        raw = base(args)
        if args[1].endswith("actions/runs/20"):
            reads += 1
            if reads > 1: raw["run_attempt"] = 3
        return raw
    assert gate.evaluate(query, "example/fixture", PR)["state"] == "unknown"


def test_merge_evaluation_never_uses_observer_cached_dtos(monkeypatch):
    provider = Provider()
    monkeypatch.setattr(mod, "gh_json", lambda _: pytest.fail("merge admission reused observer cache"))
    monkeypatch.setattr(mod, "_gh_json", provider.query)
    failed, pending = mod.merge_check_summary(PR, {"repository": {"owner": "example", "name": "fixture"}})
    assert failed == pending == []
    assert any("/rules/branches/" in call for call in provider.calls)


class ReleaseProvider(Provider):
    def __init__(self, after=None):
        super().__init__(workflow=True)
        from scripts.tests.test_release_metadata import snapshots
        old, new, self.blobs = snapshots(after=after)
        self.trees = {"c" * 40: old, HEAD: new}
        self.jobs = [self.jobs[0]]
        self.jobs.append(dict(id=90, name="Release-note fragments", run_id=20, head_sha=HEAD, run_attempt=2,
                              status="completed", conclusion="success"))

    def query(self, args):
        endpoint = args[1]
        if "/git/trees/" in endpoint:
            revision = endpoint.split("/git/trees/", 1)[1].split("?", 1)[0]
            values = {**{path: ("100644", sha) for path, sha in gate.coverage.SUPPORTED_INPUTS.items()},
                      **self.trees[revision]}
            return {"truncated": False, "tree": [dict(path=path, mode=mode, sha=sha, type="blob")
                                                    for path, (mode, sha) in values.items()]}
        if "/git/blobs/" in endpoint:
            sha = endpoint.rsplit("/", 1)[1]
            content = self.blobs[sha].encode()
            return dict(sha=sha, encoding="base64", size=len(content), content=base64.b64encode(content).decode())
        return super().query(args)


def test_release_current_head_requires_real_lightweight_success_without_heavy_jobs():
    provider = ReleaseProvider()
    result = gate.evaluate(provider.query, "example/fixture", PR)
    assert result["state"] == "success", result
    assert result["checks"] == ["Classify changed paths"]
    assert set(gate.coverage.DOMAINS) <= set(result["notApplicable"])
    provider.jobs[0]["conclusion"] = "failure"
    assert gate.evaluate(provider.query, "example/fixture", PR)["state"] == "failed"
    provider.jobs = []
    assert gate.evaluate(provider.query, "example/fixture", PR)["state"] == "pending"


@pytest.mark.parametrize("fault", ["missing-mode", "mode-change", "wrong-sha", "truncated-blob", "oversize", "api", "unsupported", "stale-head", "old-attempt", "drift"])
def test_release_provider_unknown_or_substantive_inputs_never_skip(fault):
    from scripts.tests.test_release_metadata import metadata
    after = metadata("0.3.3")
    if fault == "drift":
        after["package-lock.json"] = after["package-lock.json"].replace('"version": "0.3.3"', '"version": "0.3.4"', 1)
    provider = ReleaseProvider(after)
    base = provider.query
    def query(args):
        if fault == "api" and "/git/blobs/" in args[1]:
            raise RuntimeError("content unavailable")
        raw = base(args)
        if "/git/trees/" in args[1]:
            item = next(item for item in raw["tree"] if item["path"] == "package.json")
            if fault == "missing-mode": item.pop("mode")
            if fault == "mode-change": item["mode"] = "100755"
            if fault == "unsupported": raw["tree"][0]["sha"] = "f" * 40
        if "/git/blobs/" in args[1]:
            if fault == "wrong-sha": raw["sha"] = "f" * 40
            if fault == "truncated-blob": raw["content"] = "eA=="
            if fault == "oversize": raw["size"] = 10_000_000
        return raw
    if fault == "stale-head": provider.run["head_sha"] = "f" * 40
    if fault == "old-attempt": provider.run["run_attempt"] = 0
    result = gate.evaluate(query, "example/fixture", PR)
    assert result["state"] in {"unknown", "pending"}, result
    assert result["state"] != "success"


def test_release_mixed_source_and_notes_followup_remains_heavy():
    from scripts.tests.test_release_metadata import metadata
    provider = ReleaseProvider({**metadata("0.3.3"), "src/source.ts": "source", "release-notes/notes.md": "followup"})
    result = gate.evaluate(provider.query, "example/fixture", PR)
    assert result["state"] == "pending"
    assert set(gate.coverage.DOMAINS) <= set(result["checks"])


def test_release_legacy_decoder_stays_path_only_and_main_push_base_is_not_guessed():
    provider = ReleaseProvider()
    base = provider.query
    legacy = gate.coverage.SUPPORTED_INPUT_VERSIONS[1]
    def query(args):
        if args[1].endswith("/commits/" + HEAD):
            return {"sha": HEAD, "parents": [{"sha": "c" * 40}]}
        raw = base(args)
        if "/git/trees/" in args[1]:
            for item in raw["tree"]:
                if item["path"] in legacy: item["sha"] = legacy[item["path"]]
        return raw
    result = gate.evaluate(query, "example/fixture", PR)
    assert result["state"] == "pending" and set(gate.coverage.DOMAINS) <= set(result["checks"])
    def current(args):
        if args[1].endswith("/commits/" + HEAD):
            return {"sha": HEAD, "parents": [{"sha": "c" * 40}]}
        return base(args)
    with pytest.raises(RuntimeError, match="actual main push base unavailable"):
        gate.coverage.push_classification(current, {"owner": "example", "name": "fixture"}, HEAD)


def test_provider_source_mismatch_never_counts_as_success():
    provider = Provider("ruleset")
    base = provider.query
    def query(args):
        raw = base(args)
        if "/check-runs" in args[1]: raw["check_runs"][0]["app"]["id"] = 2
        return raw
    assert gate.evaluate(query, "example/fixture", PR)["state"] == "pending"
