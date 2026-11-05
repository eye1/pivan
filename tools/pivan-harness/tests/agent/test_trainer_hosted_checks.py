"""Reviewed trainer PR topology; fake provider I/O, never live merge effects."""
import copy
import json
from types import SimpleNamespace

import pytest

import required_hosted_checks as gate
from test_required_hosted_checks import HEAD, PR, exercise_merge_entrypoints
from test_exact_merge_delegation import queued, stored, execute, mod
from test_merge_handoff import delivery

EVALUATE = gate.evaluate

REPOSITORY = "codexa-bh/ai-garmin-trainer"
INPUTS = {
    ".github/workflows/ci.yml": "660dd8cdacd8e2a73d1605b8995a1ecc37e592cc",
    ".github/workflows/nightly-macos.yml": "c3670e0dfe75fcd7b8883594f8ce7e0b1cd0ea14",
}


class TrainerProvider:
    def __init__(self, head=HEAD):
        self.repository = REPOSITORY
        self.pr = {**copy.deepcopy(PR), "url": f"https://github.com/{REPOSITORY}/pull/42", "headRefOid": head}
        repo = {"id": 1337209032, "full_name": REPOSITORY}
        self.pull = dict(id=42, number=42, state="open", html_url=self.pr["url"],
                         head=dict(ref="feature", sha=head, repo=repo),
                         base=dict(ref="main", sha="b" * 40, repo=repo))
        self.associated = [self.pull]
        self.inputs = dict(INPUTS)
        self.run = dict(id=20, workflow_id=30, check_suite_id=40, head_sha=head, head_branch="feature",
                        repository=repo, head_repository=repo, event="pull_request", path=".github/workflows/ci.yml",
                        run_attempt=2, status="completed", conclusion="success", pull_requests=[])
        self.runs = [self.run]
        self.jobs = [dict(id=50, name="Validate", run_id=20, head_sha=head, run_attempt=2,
                         status="completed", conclusion="success",
                         check_run_url=f"https://api.github.com/repos/{REPOSITORY}/check-runs/50")]
        self.check = dict(id=50, name="Validate", head_sha=head, app=dict(id=15368, slug="github-actions"),
                          check_suite=dict(id=40), status="completed", conclusion="success",
                          details_url=f"https://github.com/{REPOSITORY}/actions/runs/20/job/50")
        self.required = []
        self.calls = []
        self.detail_reads = 0
        self.race = None
        self.transform = lambda endpoint, raw: raw

    def rebind_head(self, head):
        def replace(value):
            if isinstance(value, dict):
                return {key: replace(item) for key, item in value.items()}
            if isinstance(value, list):
                return [replace(item) for item in value]
            return head if value == HEAD else value
        for key in ("pr", "pull", "associated", "run", "runs", "jobs", "check"):
            setattr(self, key, replace(getattr(self, key)))

    def query(self, args):
        endpoint = args[1]
        prefix = "repos/" + self.repository
        assert endpoint.startswith(prefix + "/"), endpoint
        self.calls.append(endpoint)
        tail = endpoint[len(prefix):]
        if tail == "/branches/main":
            raw = dict(name="main", protected=False)
        elif tail.startswith("/rules/branches/main?"):
            raw = [{"type": "required_status_checks", "parameters": {"required_status_checks": self.required}}] if self.required else []
        elif tail.startswith("/git/trees/"):
            raw = {"truncated": False, "tree": [dict(path=k, sha=v, type="blob") for k, v in self.inputs.items()]}
        elif tail == "/pulls/42":
            raw = self.pull
        elif tail.startswith(f"/commits/{self.pr['headRefOid']}/pulls?"):
            raw = self.associated
        elif tail == "/actions/workflows/ci.yml":
            raw = dict(id=30, path=".github/workflows/ci.yml", state="active")
        elif tail.startswith("/actions/workflows/ci.yml/runs?"):
            raw = dict(total_count=len(self.runs), workflow_runs=self.runs)
        elif tail == "/actions/runs/20":
            self.detail_reads += 1
            raw = copy.deepcopy(self.run)
            if self.race and self.detail_reads > 1:
                raw[self.race] = 3 if self.race == "run_attempt" else "queued"
        elif tail.startswith("/actions/runs/20/attempts/2/jobs?"):
            raw = dict(total_count=len(self.jobs), jobs=self.jobs)
        elif tail == "/check-runs/50":
            raw = self.check
        elif "/check-runs?" in tail:
            raw = dict(total_count=1, check_runs=[self.check])
        elif tail.endswith("/statuses?per_page=100&page=1"):
            raw = []
        else:
            raise AssertionError("unexpected trainer query: " + tail)
        return self.transform(tail, copy.deepcopy(raw))


def test_trainer_reviewed_pr_validate_without_provider_requirements():
    provider = TrainerProvider()
    result = gate.evaluate(provider.query, REPOSITORY, provider.pr)
    assert result["state"] == "success", result
    assert result["checks"] == ["Validate"]
    assert result["run"] == 20 and result["attempt"] == 2
    assert "nightly" in " ".join(result["notApplicable"])
    assert not any("compare/" in call for call in provider.calls)


CASES = [
    ("success", "success"), ("linked-pr", "success"), ("provider-required", "success"), ("provider-extra", "success"),
    ("missing-run", "pending"), ("missing-job", "pending"), ("provider-missing", "pending"),
    *[(name, "pending") for name in ("queued", "in_progress", "newer-pending")],
    *[(name, "failed") for name in ("failure", "cancelled", "timed_out", "skipped", "neutral", "newer-failed", "provider-nightly-failed")],
    *[(name, "unknown") for name in ("wrong-repository", "lookalike-repository", "wrong-repository-id", "fork",
        "wrong-pr", "wrong-base", "wrong-head", "wrong-branch", "push", "schedule", "workflow_dispatch",
        "wrong-path", "wrong-workflow-id", "old-attempt-job", "wrong-job-run", "wrong-job-head", "duplicate-job",
        "extra-job", "wrong-app", "wrong-suite", "wrong-job-url", "changed-ci", "changed-nightly", "extra-workflow",
        "missing-nightly", "missing-pr-association", "wrong-head-repository", "wrong-app-slug", "wrong-check-details", "incomplete-tree", "incomplete-runs", "incomplete-jobs", "duplicate-runs", "ambiguous-pr",
        "wrong-linked-pr", "wrong-linked-base", "run-race", "attempt-race", "new-run-race", "pr-race", "malformed-source")],
]


def trainer_case(name):
    p = TrainerProvider()
    if name == "linked-pr": p.run["pull_requests"] = [p.pull]
    if name in {"wrong-linked-pr", "wrong-linked-base"}:
        link = copy.deepcopy(p.pull)
        if name == "wrong-linked-pr": link["number"] = 99
        else: link["base"]["ref"] = "other"
        p.run["pull_requests"] = [link]
    if name in {"provider-required", "provider-missing"}:
        p.required = [dict(context="Validate" if name == "provider-required" else "Security", integration_id=15368)]
    if name == "provider-extra":
        p.required = [dict(context="Security", integration_id=99)]
        def extra(endpoint, raw):
            if "/check-runs?" in endpoint:
                check = {**p.check, "id": 51, "name": "Security", "app": {"id": 99}}
                return dict(total_count=2, check_runs=[p.check, check])
            return raw
        p.transform = extra
    if name == "provider-nightly-failed":
        p.required = [dict(context="macOS native validation", integration_id=15368)]
        p.check.update(name="macOS native validation", conclusion="skipped")
        # Independent provider context: don't change actual Validate evidence.
        check = copy.deepcopy(p.check)
        p.check.update(name="Validate", conclusion="success")
        p.transform = lambda endpoint, raw: dict(total_count=1, check_runs=[{**check, "head_sha": p.pr["headRefOid"]}]) if "/check-runs?" in endpoint else raw
    if name == "missing-run": p.runs = []
    if name == "missing-job": p.jobs = []
    if name in {"queued", "in_progress"}: p.run.update(status=name, conclusion=None)
    if name in {"failure", "cancelled", "timed_out", "skipped", "neutral"}:
        p.jobs[0]["conclusion"] = p.check["conclusion"] = name
        p.run["conclusion"] = "failure"
    if name in {"newer-pending", "newer-failed"}:
        older = copy.deepcopy(p.run)
        older["id"] = 19
        if name == "newer-pending": p.run.update(status="queued", conclusion=None)
        else: p.run["conclusion"] = "failure"
        p.runs = [older, p.run]
    if name == "wrong-repository": p.run["repository"] = dict(id=1, full_name="other/repo")
    if name == "lookalike-repository":
        p.repository = "other/ai-garmin-trainer"
        p.pr["url"] = f"https://github.com/{p.repository}/pull/42"
    if name == "wrong-repository-id": p.run["repository"]["id"] = 1
    if name == "fork": p.pull["head"]["repo"] = dict(id=1, full_name="fork/repo")
    if name == "wrong-pr": p.pull["number"] = 99
    if name == "wrong-base": p.pull["base"]["ref"] = "other"
    if name == "wrong-head": p.run["head_sha"] = "f" * 40
    if name == "wrong-branch": p.run["head_branch"] = "main"
    if name in {"push", "schedule", "workflow_dispatch"}: p.run["event"] = name
    if name == "wrong-path": p.run["path"] = ".github/workflows/nightly-macos.yml"
    if name == "wrong-workflow-id": p.run["workflow_id"] = 99
    if name == "old-attempt-job": p.jobs[0]["run_attempt"] = 1
    if name == "wrong-job-run": p.jobs[0]["run_id"] = 19
    if name == "wrong-job-head": p.jobs[0]["head_sha"] = "f" * 40
    if name in {"duplicate-job", "extra-job"}:
        extra = {**p.jobs[0], "id": 51}
        if name == "extra-job": extra["name"] = "New job"
        p.jobs.append(extra)
    if name == "wrong-app": p.check["app"]["id"] = 1
    if name == "wrong-suite": p.check["check_suite"]["id"] = 99
    if name == "wrong-job-url": p.jobs[0]["check_run_url"] = "https://api.github.com/repos/other/repo/check-runs/50"
    if name == "changed-ci": p.inputs[".github/workflows/ci.yml"] = "f" * 40
    if name == "changed-nightly": p.inputs[".github/workflows/nightly-macos.yml"] = "f" * 40
    if name == "extra-workflow": p.inputs[".github/workflows/extra.yml"] = "f" * 40
    if name == "missing-nightly": del p.inputs[".github/workflows/nightly-macos.yml"]
    if name == "incomplete-tree":
        p.transform = lambda endpoint, raw: {**raw, "truncated": True} if "/git/trees/" in endpoint else raw
    if name in {"incomplete-runs", "incomplete-jobs"}:
        marker = "/runs?" if name == "incomplete-runs" else "/jobs?"
        p.transform = lambda endpoint, raw: {**raw, "total_count": 2} if marker in endpoint else raw
    if name == "duplicate-runs": p.runs.append(copy.deepcopy(p.run))
    if name == "ambiguous-pr": p.associated.append({**p.pull, "id": 99, "number": 99})
    if name == "missing-pr-association": p.associated = []
    if name == "wrong-head-repository": p.run["head_repository"] = dict(id=1, full_name="fork/repo")
    if name == "wrong-app-slug": p.check["app"]["slug"] = "other"
    if name == "wrong-check-details": p.check["details_url"] = f"https://github.com/{REPOSITORY}/actions/runs/19/job/50"
    if name == "run-race": p.race = "status"
    if name == "attempt-race": p.race = "run_attempt"
    if name == "new-run-race":
        def newer(endpoint, raw):
            if "/runs?" in endpoint and p.detail_reads > 1:
                raw["workflow_runs"].append({**p.run, "id": 21})
                raw["total_count"] = 2
            return raw
        p.transform = newer
    if name == "pr-race":
        p.transform = lambda endpoint, raw: {**raw, "state": "closed"} if endpoint == "/pulls/42" and p.detail_reads > 1 else raw
    if name == "malformed-source": p.pull["head"] = ["malformed"]
    return p


@pytest.mark.parametrize("name,state", CASES)
def test_trainer_both_real_merge_entrypoints(tmp_path, monkeypatch, capsys, name, state):
    provider = trainer_case(name)
    exercise_merge_entrypoints(tmp_path, monkeypatch, capsys, provider, state)


def test_trainer_nightly_absence_and_adverse_runs_not_queried():
    provider = TrainerProvider()
    assert gate.evaluate(provider.query, REPOSITORY, provider.pr)["state"] == "success"
    assert not any("nightly" in call for call in provider.calls)


def test_trainer_topology_does_not_use_pivan_classifier(monkeypatch):
    monkeypatch.setattr(gate.coverage, "complete_tree", lambda *args: pytest.fail("trainer used Pivan inputs"))
    provider = TrainerProvider()
    assert gate.evaluate(provider.query, REPOSITORY, provider.pr)["state"] == "success"


@pytest.mark.parametrize("outcome", ["success", "queued", "failure", "changed-ci"])
def test_acknowledged_trainer_handoff_real_persistence_and_executor(queued, delivery, monkeypatch, outcome):
    path, request, pr = queued
    provider = TrainerProvider()
    request.update(mod.build_request(kanban_path=path, owner="codexa-bh", name="ai-garmin-trainer",
        repo_label="ai-garmin-trainer", kind="feature", workflow={"name": "CI", "path": None, "id": None},
        required_checks=[], target_branch="feature", target_ref="refs/heads/feature", required_sha=HEAD,
        pull_request={"number": 42, "url": provider.pr["url"]},
        registered_at="2026-11-04T00:00:00Z", state="merge-pending"))
    data = stored(queued)
    data["remoteCi"]["activeRequests"] = [request]
    path.write_text(json.dumps(data))
    pr.update(provider.pr)
    delivery.update(repository=REPOSITORY, requestId=request["requestId"])
    monkeypatch.setattr(gate, "evaluate", EVALUATE)
    monkeypatch.setattr(mod, "_gh_json", provider.query)
    monkeypatch.setattr(mod, "pr_view_for_request", lambda *args, **kwargs: pr)
    provider.run.update(status="queued", conclusion=None)
    assert mod.merge_handoff(path, delivery)["state"] == "granted"
    saved = stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"]
    assert saved["version"] == 2 and saved["history"][0]["action"] == "handoff"
    # Keep the exact acknowledged control, but replace only fresh provider evidence.
    after = trainer_case(outcome)
    monkeypatch.setattr(mod, "_gh_json", after.query)
    effects = []
    def effect(args):
        effects.append(args)
        pr.update(state="MERGED", mergedAt="2026-11-05T00:00:00Z", mergeCommit={"oid": "b" * 40})
        return SimpleNamespace(returncode=0, stdout="", stderr="")
    monkeypatch.setattr(mod, "gh_command", effect)
    result = execute(queued)
    assert len(effects) == (outcome == "success"), result
    active = stored(queued)["remoteCi"]["activeRequests"][0]
    if outcome == "success":
        assert effects[0][-2:] == ["--match-head-commit", HEAD]
        assert active["kind"] == "base" and active["mergeDelegation"]["state"] == "merged"
    else:
        assert active["kind"] == "feature"
        # Existing observer preserves granted ownership on unavailable evidence;
        # it records unavailable observation rather than inventing pending proof.
        assert active["state"] == ("failed" if outcome == "failure" else "merge-pending")
        if outcome == "changed-ci":
            assert active["lastObservation"]["status"] == "merge-observation-unavailable"
            assert "unsupported trainer" in active["lastObservation"]["error"]
        assert active["mergeDelegation"]["history"] == saved["history"]
