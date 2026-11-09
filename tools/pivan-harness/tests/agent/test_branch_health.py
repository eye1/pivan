"""Protected-branch replacement: actual store/provider/reducer with synthetic GitHub."""
import copy
import json
from pathlib import Path
import subprocess
import sys

import pytest

sys.path.insert(0, str(Path(__file__).parents[2] / "runtime/agent"))
import branch_health as health
from branch_health_provider import Provider
from branch_health_store import Store

NOW = "2026-11-05T20:00:00Z"
SHA = "a" * 40
REPO = "example/source"


@pytest.fixture
def workspace(tmp_path):
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    return tmp_path


def run(sha=SHA, branch="main", conclusion="success", attempt=1, number=10, workflow=2,
        created="2026-11-05T19:00:00Z"):
    return {"id": number, "workflow_id": workflow, "run_number": number, "run_attempt": attempt, "head_sha": sha,
            "updated_at": created, "head_repository": {"full_name": REPO, "id": 1},
            "head_branch": branch, "event": "push", "repository": {"full_name": REPO, "id": 1},
            "html_url": f"https://github.com/{REPO}/actions/runs/{number}",
            "path": f".github/workflows/{workflow}.yml", "name": f"workflow {workflow}",
            "created_at": created, "status": "completed" if conclusion else "in_progress", "conclusion": conclusion}


class Github:
    def __init__(self):
        self.branches = {"main": SHA}
        self.runs = [run()]
        self.calls = []
        self.error = None
        self.delivered = SHA
        self.merged = True

    def __call__(self, endpoint):
        self.calls.append(endpoint)
        if self.error:
            raise ValueError(self.error)
        prefix = f"repos/{REPO}"
        if endpoint == prefix:
            return {"id": 1, "full_name": REPO}
        if endpoint == prefix + "/pulls/1":
            return {"number": 1, "html_url": f"https://github.com/{REPO}/pull/1", "merged": self.merged,
                    "merge_commit_sha": self.delivered, "base": {"ref": "main", "repo": {"full_name": REPO}}}
        if endpoint.startswith(prefix + "/branches?"):
            return [{"name": name, "protected": True} for name in self.branches]
        if endpoint.startswith(prefix + "/branches/"):
            from urllib.parse import unquote
            branch = unquote(endpoint.split("/branches/")[1])
            return {"name": branch, "protected": True, "commit": {"sha": self.branches[branch]},
                    "protection": {"required_status_checks": {"contexts": [], "checks": []}}}
        if "/rules/branches/" in endpoint:
            return []
        if '/actions/workflows?' in endpoint:
            definitions = {r['workflow_id']: {'id': r['workflow_id'], 'name': f"workflow {r['workflow_id']}",
                'path': f".github/workflows/{r['workflow_id']}.yml", 'state': 'active'} for r in self.runs}
            return {'total_count': len(definitions), 'workflows': list(definitions.values())}
        if '/contents/.github/workflows?' in endpoint:
            return [{'path': path, 'type': 'file'} for path in sorted({r['path'] for r in self.runs})]
        if "/actions/workflows/" in endpoint and "/runs?" not in endpoint:
            workflow = int(endpoint.rsplit("/", 1)[1])
            return {"id": workflow, "path": f".github/workflows/{workflow}.yml", "state": "active"}
        if "/actions/runs?" in endpoint or "/runs?" in endpoint:
            from urllib.parse import parse_qs, urlsplit
            query = parse_qs(urlsplit(endpoint).query)
            rows = [r for r in self.runs if ("branch" not in query or r["head_branch"] == query["branch"][0])
                    and ("head_sha" not in query or r["head_sha"] == query["head_sha"][0])
                    and ("event" not in query or r["event"] == query["event"][0])]
            if "/actions/workflows/" in endpoint:
                workflow = int(endpoint.split("/actions/workflows/")[1].split("/")[0])
                rows = [r for r in rows if r["workflow_id"] == workflow]
            rows = sorted(rows, key=lambda r: (r['created_at'], r['run_number']), reverse=True)
            page, size = int(query.get('page', ['1'])[0]), int(query.get('per_page', ['100'])[0])
            return {"total_count": len(rows), "workflow_runs": copy.deepcopy(rows[(page-1)*size:page*size])}
        if "/actions/runs/" in endpoint:
            number = int(endpoint.split("/actions/runs/")[1].split("/")[0])
            item = next(r for r in self.runs if r["id"] == number)
            if "/jobs?" in endpoint:
                jobs = [{"id": number * 100, "run_id": number, "head_sha": item["head_sha"],
                         "run_attempt": item["run_attempt"], "name": "tests", "status": item["status"],
                         "conclusion": item["conclusion"], "html_url": item["html_url"] + f"/job/{number * 100}"}]
                return {"total_count": len(jobs), "jobs": jobs}
            return copy.deepcopy(item)
        if "/check-runs?" in endpoint:
            return {"total_count": 0, "check_runs": []}
        if "/statuses?" in endpoint:
            return []
        if "/compare/" in endpoint:
            older = endpoint.split("/compare/")[1].split("...")[0]
            return {"status": "ahead", "merge_base_commit": {"sha": older}}
        raise AssertionError(endpoint)


def observe(workspace, github, now=NOW, **kwargs):
    return health.observe(workspace, provider=Provider(github), now=now, **kwargs)


def row(snapshot, branch="main"):
    repo = snapshot['repositories'][0]
    return next((item for item in repo['contexts'].values()
                 if item['context']['ref'] == branch and item['context']['workflowId'] == 2),
                repo['branches'].get(branch))


def reference(workspace, repository=REPO, number=1, state="🟡 In progress", closed=None):
    task = workspace / f"epics/E0001-test/T{number:04d}-reference"
    task.mkdir(parents=True, exist_ok=True)
    (task / "checklist.md").write_text(f"## Status: {state}\n" + (f"**Closed at:** {closed}\n" if closed else ""))
    (task / "kanban.json").write_text(json.dumps({"repositories": [{"name": repository, "baseBranch": "main", "pullRequests": []}]}))
    return task


def enroll(workspace):
    reference(workspace)
    Store(workspace).update(lambda value: health.enroll(value, REPO))


def test_empty_is_not_passed_and_seed_only_once(workspace):
    assert observe(workspace, Github())["summary"]["branches"] == 0
    task = workspace / "epics/E0001-test/T0001-example"
    task.mkdir(parents=True)
    (task / "kanban.json").write_text("not json")
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    assert any("Expecting value" in item["reason"] for item in observe(workspace, Github())["diagnostics"])  # New local activity is reconciled.


def test_receiptless_incident_seed_does_not_import_feature_alarm(workspace):
    incident = json.loads((Path(__file__).parents[1] / "fixtures/protected-branch-incident.json").read_text())
    task = workspace / "epics/E0007-test/T0280-incident"
    task.mkdir(parents=True)
    incident["repositories"] = []
    path = task / "kanban.json"
    path.write_text(json.dumps(incident))
    before = path.read_bytes()
    value = Store(workspace).load()
    health.seed(workspace, value)
    assert list(value["repositories"]) == ["codexa-bh/ai-garmin-trainer"]
    assert value["repositories"]["codexa-bh/ai-garmin-trainer"]["branches"] == {}
    assert path.read_bytes() == before


def test_latest_failure_pending_success_and_restart_have_no_historical_debt(workspace):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion="failure")]
    first = observe(workspace, github)
    assert row(first)["state"] == "failed" and first["summary"]["attention"] == 1
    github.branches["main"] = "b" * 40
    github.runs.append(run(sha="b" * 40, conclusion=None, number=11, created="2026-11-05T19:10:00Z"))
    pending = observe(workspace, github)
    assert not row(pending)['recoveryPending'] and pending['summary']['attention'] == 0
    github.error = "provider unavailable during recovery"
    unavailable = observe(workspace, github)
    assert row(unavailable)["state"] == "unavailable" and not row(unavailable)["recoveryPending"]
    assert unavailable['summary']['attention'] == 0
    github.error = None
    github.runs[-1]["status"] = "completed"
    github.runs[-1]["conclusion"] = "success"
    recovered = observe(workspace, github)
    assert row(recovered)["state"] == "passed" and recovered["summary"]["attention"] == 0
    assert row(recovered)['history'] == []
    assert row(observe(workspace, github))["failures"] == {}


def test_complete_absent_execution_is_omitted_without_historical_debt(workspace):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion="failure")]
    observe(workspace, github)
    github.branches["main"] = "b" * 40
    github.runs = [run(sha="b" * 40, workflow=3, number=12)]
    result = observe(workspace, github)
    assert result['summary']['branches'] == result['summary']['attention'] == 0
    assert row(result)['current'] is False


@pytest.mark.parametrize("conclusion", ["cancelled", "skipped", "neutral"])
def test_non_success_never_recovers(workspace, conclusion):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion="failure")]
    observe(workspace, github)
    github.runs = [run(conclusion=conclusion, attempt=2)]
    result = observe(workspace, github)
    assert row(result)['state'] == 'unavailable' and row(result)['failures'] == {}


def test_same_run_attempt_and_branch_isolation(workspace):
    enroll(workspace)
    github = Github()
    github.branches["release/foo"] = "c" * 40
    github.runs = [run(conclusion="failure"), run(sha="c" * 40, branch="release/foo", number=20)]
    first = observe(workspace, github)
    assert row(first)["failures"] and row(first, "release/foo")["state"] == "passed"
    github.runs[0] = run(attempt=2)
    assert not row(observe(workspace, github))["failures"]
    assert any("release%2Ffoo" in call for call in github.calls)


def test_provider_unavailable_retains_failure_and_detached_branch(workspace):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion="failure")]
    observe(workspace, github)
    github.error = "HTTP 403 rate limit"
    result = observe(workspace, github)
    assert row(result)["state"] == "unavailable" and result["summary"]["attention"] == 1
    github.error = None
    github.branches.clear()
    removed = observe(workspace, github, refresh_metadata=True)
    assert removed['repositories'][0]['branches'] == {} and removed['summary']['attention'] == 0


def test_store_concurrent_enrollment_cas_unknown_version_and_no_follow(workspace):
    store = Store(workspace)
    old = store.load()
    store.update(lambda value: health.enroll(value, REPO))
    with pytest.raises(ValueError, match="generation changed"):
        store.update(lambda value: value.clear(), expected=old["generation"])
    path = workspace / ".git/pivan-branch-health/state.json"
    path.write_text('{"schemaVersion":99}')
    before = path.read_bytes()
    with pytest.raises(ValueError, match="unsupported"):
        Store(workspace).load()
    assert path.read_bytes() == before
    path.unlink()
    with pytest.raises(ValueError, match="state is missing"):
        Store(workspace).load()
    assert not path.exists()  # An existing store is never silently reinitialized.
    outside = workspace / "outside.json"
    outside.write_text("original")
    path.symlink_to(outside)
    with pytest.raises(OSError):
        Store(workspace).load()
    assert outside.read_text() == "original"


def test_repeated_enrollment_and_fair_repository_rotation(workspace):
    store = Store(workspace)
    def many(value):
        for number in range(6):
            reference(workspace, f"example/repo{number}", number + 1)
            health.enroll(value, f"example/repo{number}")
    store.update(many)
    generation = store.load()["generation"]
    store.update(many)
    assert store.load()["generation"] == generation
    class Cold(Provider):
        def __init__(self):
            super().__init__(lambda _: {"total_count": 0, "workflow_runs": []})
            self.seen = []
        def repository(self, repository, expected):
            self.seen.append(repository)
            return 1, repository
        def protected_branches(self, repository):
            return []
    provider = Cold()
    health.observe(workspace, provider=provider, now=NOW)
    health.observe(workspace, provider=provider, now=NOW)
    assert len(set(provider.seen)) == 6


def test_finite_task_result_and_repeat_feature_base_enrollment(workspace):
    enroll(workspace)
    task = {"taskPath": str(workspace / "epics/E0001-test/T0001-one"), "pr": 1,
            "prUrl": f"https://github.com/{REPO}/pull/1", "base": "main",
            "revision": None, "kind": "delivery"}
    first = health.register(workspace, REPO, task)
    second = health.register(workspace, REPO.upper(), {**task, "revision": SHA})
    assert first["associationId"] == second["associationId"]
    github = Github()
    checked = observe(workspace, github)["tasks"]
    assert len(checked) == 1 and checked[0]['result'] is None
    original = copy.deepcopy(checked[0]["result"])
    github.branches["main"] = "b" * 40
    github.runs = [run(sha="b" * 40, conclusion="failure", number=11)]
    assert observe(workspace, github)["tasks"][0]["result"] == original


def test_later_workflow_success_does_not_automatically_certify_delivered_revision(workspace):
    enroll(workspace)
    task = {"taskPath": "fixture-task", "pr": 1, "prUrl": f"https://github.com/{REPO}/pull/1",
            "base": "main", "revision": "b" * 40, "kind": "delivery"}
    health.register(workspace, REPO, task)
    github = Github()
    github.delivered = "b" * 40
    result = observe(workspace, github)["tasks"][0]["result"]
    assert result is None
    assert not any('/pulls/' in call or '/compare/' in call for call in github.calls)


def test_unverified_supplied_merge_and_unmerged_pr_cannot_be_attributed(workspace):
    enroll(workspace)
    task = {"taskPath": "fixture-task", "pr": 1, "prUrl": f"https://github.com/{REPO}/pull/1",
            "base": "main", "revision": "b" * 40, "kind": "delivery"}
    health.register(workspace, REPO, task)
    github = Github()
    result = observe(workspace, github)["tasks"][0]
    assert result['result'] is None and 'diagnostic' not in result
    github.delivered = "b" * 40
    github.merged = False
    result = observe(workspace, github)["tasks"][0]
    assert result['result'] is None and 'diagnostic' not in result


def test_store_rejects_ancestor_git_and_ignores_inherited_git_routing(workspace, monkeypatch):
    child = workspace / "nested-fixture"
    child.mkdir()
    with pytest.raises(ValueError, match="no ancestor routing"):
        Store(child)
    assert not (workspace / ".git/pivan-branch-health").exists()
    other = workspace / "other-repository"
    subprocess.run(["git", "init", "-q", str(other)], check=True)
    monkeypatch.setenv("GIT_DIR", str(other / ".git"))
    monkeypatch.setenv("GIT_WORK_TREE", str(other))
    Store(workspace).update(lambda value: health.enroll(value, REPO))
    assert (workspace / ".git/pivan-branch-health/state.json").exists()
    assert not (other / ".git/pivan-branch-health").exists()


def test_provider_pins_github_host_without_inheriting_a_different_provider(monkeypatch):
    from types import SimpleNamespace
    calls = []
    monkeypatch.setenv("GH_HOST", "foreign.example")
    def request(args, **kwargs):
        calls.append(args)
        return SimpleNamespace(returncode=0, stdout="{}", stderr="")
    import branch_health_provider
    monkeypatch.setattr(branch_health_provider.subprocess, "run", request)
    Provider().get(f"repos/{REPO}")
    assert calls == [["gh", "api", "--hostname", "github.com", f"repos/{REPO}"]]


def test_no_execution_is_neutral_and_new_trigger_execution_can_report_after_refresh(workspace):
    enroll(workspace); github = Github(); github.runs = []
    assert observe(workspace, github)['summary']['branches'] == 0
    assert observe(workspace, github, '2026-11-05T20:06:00Z')['summary']['unavailable'] == 0
    github.runs = [dict(run(), event='schedule')]
    scheduled = observe(workspace, github, '2026-11-05T20:07:00Z', refresh_metadata=True)
    assert row(scheduled)['state'] == 'passed'
    github.runs = [dict(run(number=11, created='2026-11-05T19:10:00Z'), event='workflow_run')]
    assert row(observe(workspace, github, '2026-11-05T20:08:00Z'))['state'] == 'passed'


def test_job_detail_refusal_does_not_turn_workflow_reporting_into_a_job_audit(workspace):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion="failure")]
    def broken(endpoint):
        if "/jobs?" in endpoint:
            raise ValueError("attempt job evidence unavailable")
        return github(endpoint)
    result = health.observe(workspace, provider=Provider(broken), now=NOW)
    assert row(result)['state'] == 'failed'
    assert not any('/jobs?' in call for call in github.calls)
    assert row(result)["failures"]["workflow:2"]["runId"] == 10
    assert result["summary"]["attention"] == 1


def test_same_attempt_green_is_unavailable_not_proven_recovery(workspace):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion="failure")]
    observe(workspace, github)
    github.runs = [run()]
    result = observe(workspace, github)
    assert row(result)["state"] == "unavailable" and row(result)["failures"]
    assert 'without a new attempt' in row(result)['error']


@pytest.mark.parametrize("problem", ["missing-classic", "missing-producer", "ruleset-workflows"])
def test_independent_full_reader_unknown_protection_scope_is_unavailable(workspace, problem):
    enroll(workspace)
    github = Github()
    def unsupported(endpoint):
        value = github(endpoint)
        if problem == "missing-classic" and "/branches/" in endpoint and "/rules/" not in endpoint:
            value.pop("protection", None)
        if problem == "missing-producer" and "/branches/" in endpoint and "/rules/" not in endpoint:
            value["protection"] = {"required_status_checks": {"contexts": ["Required CI"]}}
        if problem == "ruleset-workflows" and "/rules/branches/" in endpoint:
            return [{"type": "workflows", "parameters": {}}]
        return value
    provider = Provider(unsupported)
    observed = provider.observe(REPO, 'main', {}, NOW)
    result = health.branch_result(REPO, 'main', {}, observed, provider, NOW)
    assert result['state'] == 'unavailable' and result['error']


def test_expired_monitor_metadata_refreshes_proof_and_never_expires_failure(workspace):
    enroll(workspace)
    github = Github()
    github.runs[0]["updated_at"] = "2026-11-05T19:05:00Z"
    observe(workspace, github)
    github.calls.clear()
    result = health.observe(workspace, provider=Provider(github), now="2026-11-13T20:05:00Z")
    assert row(result)["state"] == "passed"
    assert any('/actions/workflows?' in endpoint for endpoint in github.calls)
    assert not any('/jobs?' in endpoint or endpoint.endswith('/actions/runs/10') for endpoint in github.calls)
    github.calls.clear()
    github.runs[0].update(run_attempt=2, conclusion="failure", updated_at="2026-11-13T20:06:00Z")
    result = health.observe(workspace, provider=Provider(github), now="2026-11-13T20:10:00Z")
    assert row(result)["state"] == "failed" and row(result)["failures"]["workflow:2"]["attempt"] == 2
    assert not any('/jobs?' in endpoint for endpoint in github.calls)
    result = health.observe(workspace, provider=Provider(github), now="2026-11-30T20:10:00Z")
    assert row(result)["state"] == "failed" and result["summary"]["attention"] == 1


def test_force_push_and_older_attempt_cannot_retire_failure(workspace):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion="failure", attempt=2)]
    observe(workspace, github)
    github.runs = [run(attempt=1)]
    assert row(observe(workspace, github))["failures"]["workflow:2"]["attempt"] == 2
    github.branches["main"] = "b" * 40
    github.runs = [run(sha="b" * 40, number=11, created="2026-11-05T19:10:00Z")]
    def force(endpoint):
        if "/compare/" in endpoint:
            return {"status": "diverged", "merge_base_commit": {"sha": "c" * 40}}
        return github(endpoint)
    result = health.observe(workspace, provider=Provider(force), now=NOW)
    assert row(result)['state'] == 'passed' and not row(result)['failures']
    assert not any('/compare/' in call for call in github.calls)


def test_concurrent_enrollment_does_not_lose_observed_failure(workspace):
    enroll(workspace)
    github = Github()
    github.runs = [run(conclusion="failure")]
    enrolled = False
    def concurrent(endpoint):
        nonlocal enrolled
        if not enrolled and '/runs?' in endpoint:
            enrolled = True
            Store(workspace).update(lambda value: health.enroll(value, "other/source"))
        return github(endpoint)
    result = health.observe(workspace, provider=Provider(concurrent), now=NOW)
    assert row(result)["failures"]
    assert "other/source" in Store(workspace).load()["repositories"]


def test_store_observation_single_flight_and_interrupted_replace(workspace, monkeypatch):
    store = Store(workspace)
    enroll(workspace)
    before = store.load()
    with store.observation():
        with pytest.raises(BlockingIOError):
            with Store(workspace).observation():
                pytest.fail("concurrent observer admitted")
        store.update(lambda value: health.enroll(value, "other/source"))
    import branch_health_store
    replace = branch_health_store.os.replace
    def interrupted(*args, **kwargs):
        raise OSError("interrupted publication")
    monkeypatch.setattr(branch_health_store.os, "replace", interrupted)
    with pytest.raises(OSError, match="interrupted"):
        store.update(lambda value: health.enroll(value, "third/source"))
    assert "third/source" not in store.load()["repositories"]
    monkeypatch.setattr(branch_health_store.os, "replace", replace)
    store.update(lambda value: health.enroll(value, "fourth/source"))
    assert store.load()["generation"] > before["generation"]
