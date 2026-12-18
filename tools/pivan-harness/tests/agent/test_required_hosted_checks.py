import remote_ci_receipt_compat as records
import copy
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

import required_hosted_checks as gate
from test_rh_task_pr_merge import Fixture
from kanban_writer import PR_RECORD_FAILURE
from task_pr_merge import MergeRequest, merge_pr
from task_pr_merge_rules import exit_code
import repo_ci_expectations
import task_pr_merge_io as merge_io
from harness_kit import build_task, build_workspace
from remote_ci_fixture import canonical
import remote_ci_observation as observation
import remote_ci_registration as registration

HEAD = "a" * 40
PR = dict(number=42, url="https://github.com/example/fixture/pull/42", state="OPEN", isDraft=False,
          headRefOid=HEAD, headRefName="feature", baseRefName="main", reviewDecision="", mergeStateStatus="CLEAN",
          statusCheckRollup=[])


class Provider:
    completion_context = 'Required CI'

    def __init__(self, mode="success", workflow=False, repository="example/fixture"):
        self.repository, self.mode, self.workflow, self.calls = repository, mode, workflow, []
        self.pr = {**copy.deepcopy(PR), "url": f"https://github.com/{repository}/pull/42"}
        repo = {"id": 99, "full_name": repository}
        self.pull = dict(number=42, state="open", html_url=self.pr["url"],
                         head=dict(ref="feature", sha=HEAD, repo=repo), base=dict(ref="main", repo=repo))
        self.protected = True
        self.requirements = [{"context": "Required CI", "app_id": 15368 if workflow else 1}]
        self.rules = []
        self.check = dict(id=50, name="Required CI", head_sha=HEAD,
                          app=dict(id=15368 if workflow else 1, slug="github-actions" if workflow else "fixture-ci"),
                          check_suite=dict(id=40), status="completed", conclusion="success",
                          url=f"https://api.github.com/repos/{repository}/check-runs/50",
                          details_url=f"https://github.com/{repository}/actions/runs/20/job/50" if workflow else "https://ci.example.invalid/run/20")
        self.checks = [self.check]
        self.suite = dict(id=40, head_sha=HEAD, app=self.check["app"])
        self.statuses = []
        self.run = dict(id=20, workflow_id=30, check_suite_id=40, head_sha=HEAD, head_branch="feature",
                        event="push", path=".github/workflows/ci.yaml", repository=repo, head_repository=repo,
                        run_attempt=2, status="completed", conclusion="success", pull_requests=[])
        self.runs = [self.run]
        self.workflow_info = dict(id=30, path=".github/workflows/ci.yaml", state="active")
        self.jobs = [dict(id=50, name="Required CI", run_id=20, head_sha=HEAD, run_attempt=2,
                          status="completed", conclusion="success",
                          check_run_url=f"https://api.github.com/repos/{repository}/check-runs/50")]
        self.transform = lambda endpoint, value: value
        self.detail_reads = 0
        if mode in {"pending", "queued", "in_progress"}: self.set_required(mode, None)
        if mode in {"failure", "cancelled", "timed_out", "action_required", "skipped", "neutral"}:
            self.set_required("completed", mode)
        if mode == "missing": self.checks = []
        if mode == "empty": self.requirements = []
        if mode == "wrong-app": self.check["app"] = {"id": 2, "slug": "wrong"}
        if mode == "stale": self.check["head_sha"] = "f" * 40
        if mode == "ruleset":
            self.requirements = []
            self.rules = [dict(type="required_status_checks", parameters={
                "required_status_checks": [{"context": "Required CI", "integration_id": self.check["app"]["id"]}]})]
        if mode == "legacy":
            self.requirements = [{"context": "Required CI", "app_id": -1}]
            self.checks = []
            self.statuses = [dict(id=8, context="Required CI", state="success", creator={"id": 7}),
                             dict(id=7, context="Required CI", state="failure", creator={"id": 7})]

    def setup(self):
        from saved_ci_fixtures import record
        checks = [dict(context=self.completion_context, appId=15368 if self.workflow else 1)]
        if self.mode == 'legacy': checks = [dict(context='Required CI', statusCreatorId=7)]
        if self.mode == 'empty': checks = []
        return record(self.repository, self.pr['baseRefName'], checks=checks)

    def observe(self):
        return gate.evaluate(self.query, self.repository, self.pr, self.setup())

    def set_required(self, status, conclusion):
        self.check.update(status=status, conclusion=conclusion)
        self.jobs[0].update(status=status, conclusion=conclusion)

    def rebind_head(self, head):
        def replace(value):
            if isinstance(value, dict): return {key: replace(item) for key, item in value.items()}
            if isinstance(value, list): return [replace(item) for item in value]
            return head if value == HEAD else value
        for key in ("pr", "pull", "check", "checks", "suite", "run", "runs", "jobs"):
            setattr(self, key, replace(getattr(self, key)))

    def query(self, args):
        endpoint = args[1]
        self.calls.append(endpoint)
        if self.mode == "api": raise RuntimeError("credentials/API unavailable")
        prefix = "repos/" + self.repository
        assert endpoint.startswith(prefix + "/"), endpoint
        tail = endpoint[len(prefix):]
        path = tail.split("?", 1)[0]
        if path == "/branches/" + self.pr["baseRefName"]:
            raw = dict(name=self.pr["baseRefName"], protected=self.protected)
        elif path.endswith("/protection"):
            raw = dict(url="https://api.github.com/fixture/protection", required_status_checks={
                "contexts": list(dict.fromkeys(item["context"] for item in self.requirements)), "checks": self.requirements})
        elif path.startswith("/rules/branches/"): raw = self.rules
        elif path == "/pulls/42": raw = self.pull
        elif path.endswith("/check-runs") and "/commits/" in path:
            raw = dict(total_count=len(self.checks), check_runs=self.checks)
            if self.mode == "malformed": raw = []
            if self.mode == "truncated-checks": raw["total_count"] += 1
        elif path.endswith("/statuses"): raw = self.statuses
        elif path.startswith("/check-runs/"):
            raw = next(item for item in self.checks if item["id"] == int(path.rsplit("/", 1)[1]))
        elif path == "/check-suites/40": raw = self.suite
        elif path == "/actions/workflows/30": raw = self.workflow_info
        elif path == "/actions/workflows/30/runs": raw = dict(total_count=len(self.runs), workflow_runs=self.runs)
        elif path == "/actions/runs/20":
            self.detail_reads += 1
            raw = self.run
        elif path.startswith("/actions/runs/20/attempts/") and path.endswith("/jobs"):
            raw = dict(total_count=len(self.jobs), jobs=self.jobs)
        else: raise AssertionError("unexpected provider query (including forbidden content/classification): " + endpoint)
        return self.transform(endpoint, copy.deepcopy(raw))


MATRIX = [("success", "success"), ("ruleset", "success"), ("legacy", "success"),
          *[(name, "pending") for name in ("pending", "queued", "in_progress", "missing")],
          *[(name, "failed") for name in ("failure", "cancelled", "timed_out", "action_required", "skipped", "neutral")],
          *[(name, "unknown") for name in ("api", "stale", "malformed", "truncated-checks", "empty", "wrong-app")]]


@pytest.mark.parametrize("mode,state", MATRIX)
def test_same_provider_matrix_at_foreground_and_retired_entrypoint(tmp_path, monkeypatch, capsys, mode, state):
    exercise_merge_entrypoints(tmp_path, monkeypatch, capsys, Provider(mode), state)


def exercise_merge_entrypoints(tmp_path, monkeypatch, capsys, provider, state):
    repository = provider.repository
    (tmp_path / "git").mkdir()
    fixture = Fixture(tmp_path / "git")
    fixture.git(fixture.primary, "remote", "set-url", "origin", f"https://github.com/{repository}.git")
    provider.rebind_head(fixture.head)
    current = copy.deepcopy(provider.pr)
    calls = []
    actual_run = merge_io.run
    def foreground(args, cwd, **kwargs):
        if args[0] != "gh": return actual_run(args, cwd, **kwargs)
        if args[1] == "api": return SimpleNamespace(stdout=json.dumps(provider.query(args[1:])), returncode=0)
        calls.append(args)
        response = current
        if any(call[1:3] == ["pr", "merge"] for call in calls):
            response = {**current, "state": "MERGED", "mergedAt": "2026-11-04T00:00:00Z", "mergeCommit": {"oid": fixture.head}}
        return SimpleNamespace(stdout=json.dumps(response), stderr="", returncode=0)
    monkeypatch.setattr(merge_io, "run", foreground)
    def recheck():
        if getattr(provider, 'setup_race', False):
            raise RuntimeError('saved CI setup changed during observation')
    monkeypatch.setattr(repo_ci_expectations, 'load', lambda *_: SimpleNamespace(record=provider.setup(), recheck=recheck))
    request = MergeRequest(fixture.feature, "42", fixture.head, "main", "squash", True, None)
    report, record_failed = merge_pr(request, error_output=lambda text: pytest.fail(text))
    code = exit_code(report, record_failed, pr_record_failure=PR_RECORD_FAILURE)
    assert report["merge"]["hostedChecks"]["state"] == state, report
    assert (code == 0) == (state == "success")
    assert sum(call[1:3] == ["pr", "merge"] for call in calls) == (state == "success")
    task = build_workspace(tmp_path, "E0005-fixture") / "T1230-fixture"
    path = task / "kanban.json"
    owner, name = repository.split("/")
    request = records.build_request(kanban_path=path, owner=owner, name=name, repo_label=name, kind="feature",
        workflow={"name": "CI", "path": None, "id": None}, required_checks=[], target_branch="feature",
        target_ref="refs/heads/feature", required_sha=fixture.head, pull_request={"number": 42, "url": current["url"]},
        registered_at="2026-11-04T00:00:00Z", state="merge-pending")
    request["mergeDelegation"] = {"state": "granted", "headSha": fixture.head, "baseBranch": "main", "version": 1}
    build_task(task, status="🟡 In progress", metadata=canonical())
    assert not hasattr(registration, "gh_command")
    monkeypatch.setattr(observation, "_gh_json", provider.query)
    before = path.read_bytes()
    assert not hasattr(registration, "process_merge_pending_request")
    assert path.read_bytes() == before
    return report


@pytest.mark.parametrize("shape", ["detail", "job", "rebind"])
def test_actions_result_transition_requires_reobservation(shape):
    provider = Provider(workflow=True)
    provider.set_required("in_progress", None)
    listings = 0

    def transform(endpoint, raw):
        nonlocal listings
        if "/check-runs?" in endpoint:
            listings += 1
            if shape == "rebind" and listings == 2:
                raw["check_runs"][0].update(status="completed", conclusion="success")
        if shape == "detail" and endpoint.endswith("/check-runs/50"):
            raw.update(status="completed", conclusion="success")
        if shape == "job" and "/attempts/2/jobs?" in endpoint:
            raw["jobs"][0].update(status="completed", conclusion="success")
        return raw

    provider.transform = transform
    result = provider.observe()
    assert result["state"] == "unknown", result
    assert result.get("reobserveEligible") is True, result
    assert result["identityBinding"] and result["resultTransitions"]


def test_transitional_evidence_never_authorizes_independent_merge(tmp_path, monkeypatch, capsys):
    provider = Provider(workflow=True)
    provider.set_required("in_progress", None)
    def transform(endpoint, raw):
        if endpoint.endswith("/check-runs/50"):
            raw.update(status="completed", conclusion="success")
        return raw
    provider.transform = transform
    exercise_merge_entrypoints(tmp_path, monkeypatch, capsys, provider, "unknown")


@pytest.mark.parametrize("second", ["failure", "source"])
def test_transient_context_never_masks_another_required_failure_or_source(second):
    provider = Provider(workflow=True)
    provider.set_required("in_progress", None)
    check = copy.deepcopy(provider.check)
    check.update(id=51, name="Z required", url=check["url"].replace("/50", "/51"),
                 details_url=check["details_url"].replace("/50", "/51"))
    job = copy.deepcopy(provider.jobs[0])
    job.update(id=51, name="Z required", check_run_url=job["check_run_url"].replace("/50", "/51"))
    if second == "failure":
        check.update(status="completed", conclusion="failure")
        job.update(status="completed", conclusion="failure")
    else:
        check["app"]["slug"] = "wrong-source"
    provider.checks.append(check)
    provider.jobs.append(job)
    setup = provider.setup()
    setup["checks"].append({"context": "Z required", "appId": 15368})
    provider.setup = lambda: setup
    def transform(endpoint, raw):
        if endpoint.endswith("/check-runs/50"):
            raw.update(status="completed", conclusion="success")
        return raw
    provider.transform = transform
    result = provider.observe()
    assert result["state"] == ("failed" if second == "failure" else "unknown"), result
    assert not result.get("reobserveEligible"), result


def test_actions_success_at_real_foreground_entrypoint(tmp_path, monkeypatch, capsys):
    exercise_merge_entrypoints(tmp_path, monkeypatch, capsys, Provider(workflow=True), "success")


def test_empty_contract_is_not_green_even_without_workflows_or_with_green_rollup():
    provider = Provider("empty")
    result = provider.observe()
    assert result["state"] == "unknown" and "saved CI" in result["reason"]
    assert not any("check-runs" in call or "git/trees" in call for call in provider.calls)


def test_actions_provider_and_arbitrary_workflow_bytes_do_not_import_classifier():
    provider = Provider(workflow=True)
    provider.run["path"] = provider.workflow_info["path"] = ".github/workflows/new-ci.yaml"
    provider.jobs.append(dict(id=90, name="Optional experiment", run_id=20, run_attempt=2,
                              head_sha=HEAD, status="completed", conclusion="failure"))
    provider.run["conclusion"] = "failure"
    result = provider.observe()
    assert result["state"] == "success", result
    assert result["checks"] == ["Required CI"] and result["run"] == 20 and result["attempt"] == 2
    assert not hasattr(gate, "coverage") and "notApplicable" not in result
    assert not any(marker in call for call in provider.calls for marker in ("/git/", "/contents/", "/compare/"))


FAULTS = ["wrong-pr", "wrong-base", "fork", "wrong-source-repo-id", "wrong-head", "wrong-branch", "wrong-path",
          "wrong-workflow-id", "wrong-suite", "wrong-app-slug", "wrong-job-url", "wrong-job-result", "wrong-job-head",
          "old-attempt-job", "duplicate-job", "truncated-jobs", "duplicate-runs", "newer-run", "attempt-race",
          "pr-race", "source-race", "setup-race", "wrong-event", "wrong-details-url", "wrong-check-url", "missing-check-url", "missing-workflow"]

LOOKUP_REFUSALS = {
    "competing-checks": (3, "ambiguous (2 matches; check 50, check 51)"),
    "empty-list": (7, "returned 0 rows; latest run is unverified"),
    "empty-after-jobs": (10, "after jobs (workflow 30, event push): complete list returned 0 rows"),
    "wrong-list-event": (7, "out-of-scope listing (row count 1; mismatched event)"),
    "malformed-list": (7, "malformed list envelope"),
    "truncated-list": (7, "truncated listing (0 of 1 declared rows)"),
    "lookup-error": (7, "provider read unavailable"),
    "newer-run": (7, "newer run/attempt supersedes the check (observed run 21 attempt 2; bound run 20 attempt 2)"),
    "attempt-race": (9, "newer run/attempt supersedes the check (observed run 20 attempt 3; bound run 20 attempt 2)"),
    "older-run": (7, "run identity differs (observed run 19 attempt 2; bound run 20 attempt 2)"),
}


def actions_case(fault):
    p = Provider(workflow=True)
    p.setup_race = fault == 'setup-race'
    if fault == "wrong-pr": p.pull["number"] = 99
    if fault == "wrong-base": p.pull["base"]["ref"] = "other"
    if fault == "fork": p.pull["head"]["repo"] = dict(id=1, full_name="fork/repo")
    if fault == "wrong-source-repo-id": p.run["head_repository"] = dict(id=1, full_name=p.repository)
    if fault == "wrong-head": p.run["head_sha"] = "f" * 40
    if fault == "wrong-branch": p.run["head_branch"] = "main"
    if fault == "wrong-path": p.run["path"] = ".github/workflows/nightly.yaml"
    if fault == "wrong-workflow-id": p.workflow_info["id"] = 31
    if fault == "wrong-suite": p.run["check_suite_id"] = 41
    if fault == "wrong-app-slug": p.check["app"]["slug"] = "other"
    if fault == "wrong-job-url": p.jobs[0]["check_run_url"] = "https://api.github.com/repos/other/repo/check-runs/50"
    if fault == "wrong-job-result": p.jobs[0]["conclusion"] = "failure"
    if fault == "wrong-job-head": p.jobs[0]["head_sha"] = "f" * 40
    if fault == "old-attempt-job": p.jobs[0]["run_attempt"] = 1
    if fault == "duplicate-job": p.jobs.append(copy.deepcopy(p.jobs[0]))
    if fault == "duplicate-runs": p.runs.append(copy.deepcopy(p.run))
    if fault == "newer-run": p.runs.append({**p.run, "id": 21})
    if fault == "older-run": p.runs = [{**p.run, "id": 19}]
    if fault == "wrong-list-event": p.runs = [{**p.run, "event": "fixture-secret\x1b[31m"}]
    if fault in {"empty-list", "truncated-list"}: p.runs = []
    if fault == "competing-checks": p.checks.append({**p.check, "id": 51, "check_suite": {"id": 41}})
    if fault == "wrong-event": p.run["event"] = "schedule"
    if fault == "wrong-details-url": p.check["details_url"] = p.check["details_url"].replace("example/fixture", "wrong/repository")
    if fault == "wrong-check-url": p.check["url"] = "https://api.github.com/repos/other/repo/check-runs/50"
    if fault == "missing-check-url": p.check.pop("url")
    if fault == "missing-workflow": p.workflow_info["state"] = "disabled_manually"
    reads = {}
    def transform(endpoint, raw):
        reads[endpoint] = reads.get(endpoint, 0) + 1
        if fault == "truncated-jobs" and "/jobs?" in endpoint: raw["total_count"] += 1
        if "/workflows/30/runs?" in endpoint:
            if fault == "lookup-error": raise RuntimeError("credential=fixture-secret\x1b[31m")
            if fault == "malformed-list": return []
            if fault == "truncated-list": raw["total_count"] = 1
            if fault == "empty-after-jobs" and reads[endpoint] == 2:
                return {"total_count": 0, "workflow_runs": []}
        if fault == "attempt-race" and endpoint.endswith("/actions/runs/20") and reads[endpoint] > 1:
            raw["run_attempt"] = 3
        if fault == "pr-race" and endpoint.endswith("/pulls/42") and reads[endpoint] > 1:
            raw["head"]["sha"] = "f" * 40
        if fault == "source-race" and "/check-runs?" in endpoint and reads[endpoint] > 1:
            raw["check_runs"][0]["app"]["id"] = 2
        return raw
    p.transform = transform
    return p


@pytest.mark.parametrize("fault", sorted(set(FAULTS).union(LOOKUP_REFUSALS)))
def test_actions_negative_entrypoints_never_issue_merge(tmp_path, monkeypatch, capsys, fault):
    provider = actions_case(fault)
    report = exercise_merge_entrypoints(tmp_path, monkeypatch, capsys, provider,
                                        "failed" if fault == "wrong-job-result" else "unknown")
    if fault in LOOKUP_REFUSALS:
        requests, fragment = LOOKUP_REFUSALS[fault]
        merge = report["merge"]
        assert merge["hostedChecks"]["reason"] == merge["reason"]
        assert fragment in merge["hostedChecks"]["observationError"]
        encoded = json.dumps(report)
        assert "fixture-secret" not in encoded and "\\u001b" not in encoded
        assert len(provider.calls) == requests


@pytest.mark.parametrize("status,conclusion,state", [("in_progress", None, "pending"), ("completed", "success", "success"),
    *[("completed", conclusion, "failed") for conclusion in ("failure", "cancelled", "skipped", "neutral", "timed_out")]])
def test_required_verdict_state_and_diagnostics(status, conclusion, state):
    provider = Provider(workflow=True)
    provider.set_required(status, conclusion)
    result = provider.observe()
    assert result["state"] == state, result
    assert result["jobs"][0]["conclusion"] == conclusion


def test_superseded_job_never_transfers_previous_attempt_green():
    provider = Provider(workflow=True)
    provider.jobs[0]["id"] = 51
    provider.jobs[0]["check_run_url"] = provider.jobs[0]["check_run_url"].replace("/50", "/51")
    provider.jobs[0].update(status="in_progress", conclusion=None)
    result = provider.observe()
    assert result["state"] == "pending" and "no prior-attempt pass" in result["reason"]


@pytest.mark.parametrize("run_pending", [False, True])
def test_known_required_failure_remains_primary_after_later_observation_error(run_pending):
    provider = Provider(workflow=True)
    if run_pending:
        provider.run.update(status="in_progress", conclusion=None)
    provider.set_required("completed", "failure")
    def transform(endpoint, raw):
        if endpoint.endswith("/actions/runs/20") and provider.detail_reads > 1:
            raise RuntimeError("detail deadline exhausted")
        return raw
    provider.transform = transform
    result = provider.observe()
    assert result["state"] == "failed" and result["failures"] and result["jobs"]
    assert result["reason"].startswith("required hosted checks failed:")
    assert "Actions run recheck after jobs" in result["observationError"]


@pytest.mark.parametrize("status,conclusion,required,expected", [
    ("completed", "success", ("in_progress", None), "pending"),
    ("in_progress", None, ("completed", "success"), "success"),
    ("completed", "failure", ("completed", "success"), "success"),
])
def test_optional_job_failure_cannot_replace_repository_owned_verdict(status, conclusion, required, expected):
    provider = Provider(workflow=True)
    provider.run.update(status=status, conclusion=conclusion)
    provider.set_required(*required)
    provider.jobs.append(dict(id=90, name="Optional", run_id=20, run_attempt=2, head_sha=HEAD,
                              status="completed", conclusion="failure"))
    result = provider.observe()
    assert result["state"] == expected and not result["failures"]
    assert result["jobs"][1]["conclusion"] == "failure"


def test_legacy_collision_and_source_supersession_refuse():
    provider = Provider("legacy")
    provider.checks = [provider.check]
    assert provider.observe()["state"] == "unknown"
    provider.checks = []
    reads = 0
    def transform(endpoint, raw):
        nonlocal reads
        if "/statuses?" in endpoint:
            reads += 1
            if reads > 1: raw.insert(0, dict(id=9, context="Required CI", state="pending", creator={"id": 8}))
        return raw
    provider.transform = transform
    assert provider.observe()["state"] == "unknown"


@pytest.mark.parametrize("fault", ["unsupported-workflow-rule", "duplicate-required", "malformed-source", "malformed-status", "api-403"])
def test_provider_requirement_errors_never_become_empty_success(fault):
    p = Provider()
    if fault == "unsupported-workflow-rule": p.rules = [{"type": "workflows", "parameters": {}}]
    if fault == "duplicate-required": p.requirements.append(copy.deepcopy(p.requirements[0]))
    if fault == "malformed-source": p.requirements[0]["app_id"] = True
    def transform(endpoint, raw):
        if endpoint.endswith("/protection"):
            if fault == "malformed-status": raw["required_status_checks"] = []
            if fault == "api-403": raise RuntimeError("HTTP403")
        return raw
    p.transform = transform
    with pytest.raises(RuntimeError):
        gate.provider_requirements(p.query, 'repos/' + p.repository, p.pr['baseRefName'])


@pytest.mark.parametrize("fault", ["context-alias", "invalid-status", "suite-head", "suite-app", "check-detail", "result-race", "base-race"])
def test_check_source_and_final_result_rebinding_refuses_malformed_or_changed_data(fault):
    provider = Provider()
    if fault == "context-alias": provider.check["context"] = "Required CI"
    if fault == "invalid-status": provider.check["status"] = "success"
    if fault == "suite-head": provider.suite["head_sha"] = "f" * 40
    if fault == "suite-app": provider.suite["app"] = {"id": 9}
    reads = {}
    def transform(endpoint, raw):
        reads[endpoint] = reads.get(endpoint, 0) + 1
        if fault == "check-detail" and endpoint.endswith("/check-runs/50"):
            raw["check_suite"]["id"] = 41
        if fault == "result-race" and "/check-runs?" in endpoint and reads[endpoint] > 1:
            raw["check_runs"][0].update(status="in_progress", conclusion=None)
        if fault == "base-race" and endpoint.endswith("/pulls/42") and reads[endpoint] > 1:
            raw["base"]["ref"] = "other"
        return raw
    provider.transform = transform
    assert provider.observe()["state"] == "unknown"


def test_actions_check_appearing_at_final_rebind_is_not_eligible():
    provider = Provider(workflow=True)
    reads = 0
    def transform(endpoint, raw):
        nonlocal reads
        if "/check-runs?" in endpoint:
            reads += 1
            if reads == 1:
                return {"total_count": 0, "check_runs": []}
        return raw
    provider.transform = transform
    result = provider.observe()
    assert result["state"] == "unknown" and not result.get("reobserveEligible"), result


def test_neutral_base_tip_advance_does_not_transfer_or_invalidate_same_head_proof():
    provider = Provider()
    reads = 0
    def transform(endpoint, raw):
        nonlocal reads
        if endpoint.endswith("/pulls/42"):
            reads += 1
            raw["base"]["sha"] = ("b" if reads == 1 else "c") * 40
        return raw
    provider.transform = transform
    result = provider.observe()
    assert result["state"] == "success" and result["target"]["headRefOid"] == HEAD
    assert result["expectedSources"] == [{"context": "Required CI", "appId": 1}]
    assert result["providerSources"] == []
    assert result["sources"][0]["appId"] == 1 and reads == 2


def test_actions_pr_base_tip_and_unrelated_repository_metadata_can_advance():
    provider = Provider(workflow=True)
    provider.run["event"] = "pull_request"
    provider.run["pull_requests"] = [dict(number=42, head=dict(ref="feature", sha=HEAD, repo={"id": 99}),
                                         base=dict(ref="main", sha="b" * 40, repo={"id": 99}))]
    def transform(endpoint, raw):
        if provider.detail_reads > 1:
            for run in raw.get("workflow_runs", [raw]) if isinstance(raw, dict) else []:
                if run.get("workflow_id") == 30:
                    run["pull_requests"][0]["base"]["sha"] = "c" * 40
                    run["repository"]["pushed_at"] = "newer-unrelated-base-push"
        return raw
    provider.transform = transform
    result = provider.observe()
    assert result["state"] == "success" and result["attempt"] == 2, result


def test_paginated_evidence_requires_complete_counts_and_unique_ids():
    items = [{"id": i + 1} for i in range(101)]
    calls = []
    def query(args):
        calls.append(args)
        return {"total_count": 101, "items": items[:100] if len(calls) == 1 else items[100:]}
    assert gate.pages(query, "fixture", "items") == items and len(calls) == 2
    for raw in ({"total_count": 101, "items": items[:99]}, {"total_count": 0, "items": items[:1]},
                {"total_count": 2, "items": [items[0], items[0]]}, {"total_count": True, "items": []}):
        with pytest.raises(gate.Gate): gate.pages(lambda _: raw, "fixture", "items")


def test_merge_evaluation_never_uses_observer_cached_dtos(tmp_path, monkeypatch, capsys):
    provider = Provider("pending")
    monkeypatch.setattr(observation, "gh_json", lambda _: pytest.fail("merge admission reused observer cache"))
    monkeypatch.setattr(registration, "observe_workspace_result", lambda *_: pytest.fail("branch health used as merge approval"))
    assert not hasattr(registration, "merge_check_summary")
    exercise_merge_entrypoints(tmp_path, monkeypatch, capsys, provider, "pending")
    assert provider.calls


def test_actual_foreground_subprocess_imports_without_packaged_classifier(tmp_path):
    import shutil
    fixture = Fixture(tmp_path)
    package = tmp_path / "observer-only-package"
    harness = Path(gate.__file__).resolve().parents[2]
    shutil.copytree(harness / "runtime", package / "runtime")
    shutil.copy2(harness / "managed_tools.py", package)
    fixture.script = package / "runtime" / "agent" / "rh-task-pr-merge.py"
    kanban = fixture.kanban()
    code, report = fixture.invoke("--skip-main-sync")
    assert code == 0 and report["merge"]["status"] == "merged", report
    assert json.loads(kanban.read_text())["repositories"][0]["pullRequests"] == [
        {**fixture.recorded_pr, "state": "MERGED", "ci": "success"}
    ]
    assert len(fixture.merges()) == 1
    assert not any("/git/" in " ".join(call["args"]) for call in fixture.calls("gh"))


@pytest.mark.parametrize("status,conclusion,state", [
    ("in_progress", None, "pending"),
    *[("completed", conclusion, "failed")
      for conclusion in ("failure", "cancelled", "timed_out", "action_required", "skipped", "neutral")],
])
def test_required_verdict_not_hidden_by_pending_workflow_siblings(status, conclusion, state):
    provider = Provider(workflow=True)
    provider.run.update(status="in_progress", conclusion=None)
    provider.set_required(status, conclusion)
    provider.jobs.append(dict(id=90, name="Sibling", status="in_progress", conclusion=None,
                              run_id=20, run_attempt=2, head_sha=HEAD))
    result = provider.observe()
    assert result["state"] == state and "Required CI" in result["checks"]
    assert result["jobs"][0]["conclusion"] == conclusion
    assert result["run"] == 20 and result["attempt"] == 2
