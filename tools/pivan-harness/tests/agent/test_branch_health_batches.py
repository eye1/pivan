"""Fresh REST acquisition groups keep endpoint identity and partial refusals."""
import json
import subprocess
from types import SimpleNamespace

import pytest

from branch_health_provider import Provider
from branch_health_transport import RestBatch
from test_branch_health import workspace


def envelope(endpoint, value, status=200):
    return json.dumps(value) + f"\nPIVAN-REST-END {status} https://api.github.com/{endpoint}\n"


def test_batch_is_serial_bounded_and_never_exposes_credentials_in_argv(monkeypatch):
    calls = []
    def run(argv, **kwargs):
        calls.append((argv, kwargs))
        if argv[0] == "gh":
            return SimpleNamespace(returncode=0, stdout="private-token\n", stderr="")
        assert argv == ["curl", "-q", "--config", "-"]
        assert "private-token" not in repr(argv)
        assert kwargs["timeout"] <= 3
        assert isinstance(kwargs["input"], bytes)
        config = kwargs["input"].decode("utf-8")
        assert "parallel" not in config and "location" not in config
        assert 'header = "Authorization: Bearer private-token"' in config
        return SimpleNamespace(returncode=0, stdout=envelope("repos/a/one", {"id": 1}) + envelope("repos/b/two", {"id": 2}), stderr="")
    monkeypatch.setattr(subprocess, "run", run)
    batch = RestBatch()
    assert batch.read(["repos/a/one", "repos/b/two"], 3) == {"repos/a/one": {"id": 1}, "repos/b/two": {"id": 2}}
    batch.read(["repos/a/one", "repos/b/two"], 3)
    assert [argv[0] for argv, _ in calls] == ["gh", "curl", "curl"]


@pytest.mark.parametrize("bad", ["null", "malformed", "invalid-utf8", "permission", "wrong-url", "duplicate", "missing"])
def test_partial_failure_does_not_discard_or_launder_neighbor(monkeypatch, bad):
    def run(argv, **kwargs):
        if argv[0] == "gh":
            return SimpleNamespace(returncode=0, stdout="private-token", stderr="")
        first = envelope("repos/a/one", {"id": 1})
        second = envelope("repos/b/two", {"id": 2})
        if bad == "null": second = envelope("repos/b/two", None)
        if bad == "malformed": second = 'not JSON\nPIVAN-REST-END 200 https://api.github.com/repos/b/two\n'
        if bad == "permission": second = envelope("repos/b/two", {"message": "denied"}, 403)
        if bad == "wrong-url": second = envelope("repos/other/replaced", {"id": 2})
        if bad == "duplicate": second = envelope("repos/a/one", {"id": 2})
        if bad == "missing": second = ""
        output = first + second
        if bad == "invalid-utf8":
            output = first.encode() + b'{"id":2,"name":"\xff"}\nPIVAN-REST-END 200 https://api.github.com/repos/b/two\n'
        return SimpleNamespace(returncode=0, stdout=output, stderr="")
    monkeypatch.setattr(subprocess, "run", run)
    result = RestBatch().read(["repos/a/one", "repos/b/two"], 3)
    assert result["repos/a/one"] == {"id": 1}
    assert isinstance(result["repos/b/two"], ValueError)


def test_timeout_retains_complete_response_and_defers_remaining_without_retry(monkeypatch):
    calls = []
    def run(argv, **kwargs):
        calls.append(argv)
        if argv[0] == "gh":
            return SimpleNamespace(returncode=0, stdout="private-token", stderr="")
        raise subprocess.TimeoutExpired(argv, 1, output=envelope("repos/a/one", {"id": 1}).encode())
    monkeypatch.setattr(subprocess, "run", run)
    result = RestBatch().read(["repos/a/one", "repos/b/two"], 1)
    assert result["repos/a/one"] == {"id": 1}
    assert isinstance(result["repos/b/two"], ValueError)
    assert len(calls) == 2


@pytest.mark.parametrize("endpoints", [[], ["repos/a/one"]*2, [f"repos/a/r{i}" for i in range(7)],
                                           ['repos/a/one\nheader="bad"'], ['https://other.invalid/'], ['repos/a/../one']])
def test_invalid_or_unbounded_requests_refuse_before_credentials(monkeypatch, endpoints):
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: pytest.fail("invalid requests must not read credentials"))
    with pytest.raises(ValueError):
        RestBatch().read(endpoints, 3)


def test_partial_overview_preserves_bound_adverse_manifest():
    from test_branch_health import Github, SHA, NOW
    github = Github()
    github.runs[0]["conclusion"] = "failure"
    def batch(endpoints):
        result = {}
        for endpoint in endpoints:
            result[endpoint] = ValueError("scoped permission refusal") if "/check-runs?" in endpoint else github(endpoint)
        return result
    provider = Provider(github, batch_query=batch)
    observed = provider.observe("example/source", "main", {}, NOW)
    assert observed["revision"] == SHA
    assert observed["outcomes"]["workflow:2"]["state"] == "failed"


def test_irrelevant_catalog_scope_never_spawns_trusted_git_reads(workspace, monkeypatch):
    import repo_ci_expectations
    from branch_health_references import no_ci
    from test_branch_health_selection import reference, save_no_ci
    task = reference(workspace)
    save_no_ci(workspace, task)
    monkeypatch.setattr(repo_ci_expectations, "git", lambda *a, **k: pytest.fail("no omission candidate needs no trusted reads"))
    assert no_ci(workspace, {"repository": "example/different", "eligibility": {"references": [
        {"taskPath": str(task), "base": "main"}]}}) == {}


def test_local_false_hint_cannot_bypass_committed_clean_catalog(workspace):
    from branch_health_references import no_ci
    from test_branch_health_selection import reference, save_no_ci
    task = reference(workspace)
    save_no_ci(workspace, task)
    path = task.parent / "repos.json"
    path.write_text(path.read_text() + "\nUnreviewed local edit\n")
    assert no_ci(workspace, {"repository": "example/source", "eligibility": {"references": [
        {"taskPath": str(task), "base": "main"}]}}) == {}


def test_latest_transport_is_bounded_to_three_and_preserves_refused_siblings(monkeypatch):
    import threading
    barrier, lock = threading.Barrier(3), threading.Lock()
    active, maximum, credentials = [0], [0], []
    def credential(argv, **kwargs):
        credentials.append(argv)
        return SimpleNamespace(returncode=0,stdout='private-token',stderr='')
    monkeypatch.setattr(subprocess, 'run', credential)
    def read(self, endpoints, timeout):
        assert self.credential == 'private-token' and 0 < timeout <= 3 and len(endpoints) == 1
        with lock:
            active[0] += 1; maximum[0] = max(maximum[0],active[0])
        barrier.wait(timeout=2)
        with lock: active[0] -= 1
        endpoint = endpoints[0]
        return {endpoint: ValueError('one refused scope') if endpoint.endswith('/r2') else {'bound':endpoint}}
    monkeypatch.setattr(RestBatch,'read',read)
    endpoints = [f'repos/a/r{number}' for number in range(6)]
    results = RestBatch().read_latest(endpoints,3)
    assert maximum[0] == 3 and len(credentials) == 1
    assert isinstance(results['repos/a/r2'],ValueError)
    assert all(results[endpoint] == {'bound':endpoint} for endpoint in endpoints if not endpoint.endswith('/r2'))


def test_invalid_latest_group_refuses_before_credential_read(monkeypatch):
    monkeypatch.setattr(subprocess,'run',lambda *a,**k: pytest.fail('invalid latest request must not acquire credentials'))
    with pytest.raises(ValueError): RestBatch().read_latest(['https://foreign.invalid/'],3)


def grouped_provider(github):
    def batch(endpoints):
        result = {}
        for endpoint in endpoints:
            try:
                result[endpoint] = github(endpoint)
            except ValueError as error:
                result[endpoint] = error
        return result
    return Provider(github, batch_query=batch)


@pytest.mark.parametrize("conclusion", ["success", None, "failure", "cancelled", "skipped"])
def test_batched_manifests_have_same_scoped_result_as_scalar(conclusion):
    from test_branch_health import Github, NOW, REPO
    github = Github()
    github.runs[0]["conclusion"] = conclusion
    github.runs[0]["status"] = "completed" if conclusion else "in_progress"
    expected = Provider(github).observe(REPO, "main", {}, NOW)
    actual = grouped_provider(github).observe(REPO, "main", {}, NOW)
    assert actual == expected


@pytest.mark.parametrize('change', ['same-sha-new-run','higher-attempt','tip-rebind','attempt-rebind','rules-refusal'])
def test_independent_batched_full_reader_keeps_final_tip_attempt_and_rules_proof(workspace, change):
    import copy
    import branch_health as health
    from test_branch_health import Github, NOW, REPO, SHA, enroll, row, run
    enroll(workspace)
    github = Github()
    github.runs[0]["updated_at"] = "2026-11-05T19:05:00Z"
    initial_provider = grouped_provider(github)
    first = health.branch_result(REPO, 'main', {}, initial_provider.observe(REPO, 'main', {}, NOW), initial_provider, NOW)
    if change == "same-sha-new-run":
        github.runs.append(run(number=11, conclusion="failure", created="2026-11-05T19:10:00Z"))
    elif change == "higher-attempt":
        github.runs[0].update(run_attempt=2, conclusion="failure", updated_at="2026-11-05T19:10:00Z")
    original = github
    tip_reads = 0
    def changed(endpoint):
        nonlocal tip_reads
        value = original(endpoint)
        if change == "tip-rebind" and endpoint.endswith("/branches/main"):
            tip_reads += 1
            if tip_reads > 1:
                value = copy.deepcopy(value)
                value["commit"]["sha"] = "b" * 40
        if change == "attempt-rebind" and endpoint.endswith("/actions/runs/10"):
            value["run_attempt"] += 1
        if change == "rules-refusal" and "/rules/branches/" in endpoint:
            raise ValueError("scoped rules permission refusal")
        return value
    provider = grouped_provider(changed)
    observed = provider.observe(REPO, 'main', first, NOW)
    current = health.branch_result(REPO, 'main', first, observed, provider, NOW)
    if change in {'tip-rebind','attempt-rebind','rules-refusal'}:
        assert current['state'] == 'unavailable' and current['checkedAt'] == first['checkedAt']
    else:
        assert current['state'] == 'failed' and current['revision'] == SHA
        outcome = current['outcomes']['workflow:2']
        assert outcome['runId'] == (11 if change == 'same-sha-new-run' else 10)
        assert outcome['attempt'] == (2 if change == 'higher-attempt' else 1)


def test_partial_rule_failure_keeps_new_adverse_manifest():
    from test_branch_health import Github, NOW, REPO
    github = Github()
    github.runs[0]["conclusion"] = "failure"
    def refused(endpoint):
        if "/rules/branches/" in endpoint:
            raise ValueError("scoped rules refusal")
        return github(endpoint)
    value = grouped_provider(refused).observe(REPO, "main", {}, NOW)
    assert value["outcomes"]["workflow:2"]["state"] == "failed"
    assert "scoped rules refusal" in value["error"]


def test_refused_latest_manifest_does_not_fabricate_a_new_adverse_attempt(workspace):
    import branch_health as health
    from test_branch_health import Github, NOW, REPO, enroll, row
    enroll(workspace)
    github = Github()
    github.runs[0]['conclusion'] = 'failure'
    first = health.observe(workspace, provider=grouped_provider(github), now=NOW)
    github.runs[0].update(conclusion='failure',run_attempt=2)
    def batch(endpoints):
        return {endpoint: ValueError('current manifest refused') if '/actions/workflows/2/runs?' in endpoint
                else github(endpoint) for endpoint in endpoints}
    value = health.observe(workspace, provider=Provider(github, batch_query=batch), now="2026-11-05T20:01:00Z")
    current = row(value)
    assert current["state"] == "unavailable" and current["checkedAt"] == row(first)["checkedAt"]
    assert current['failures']['workflow:2']['attempt'] == 1
    assert value["summary"]["attention"] == 1


@pytest.mark.parametrize("change", ["repository", "ref", "event", "revision", "attempt", "duplicate", "total", "stale", "ambiguous"])
def test_adverse_sibling_never_borrows_foreign_or_stale_identity(change):
    import copy
    from test_branch_health import Github, REPO, SHA
    run = copy.deepcopy(Github().runs[0])
    run["conclusion"] = "failure"
    previous = {"outcomes": {"workflow:2": {"runId": 10, "attempt": 2, "createdAt": run["created_at"]}}}
    value = {"total_count": 1, "workflow_runs": [run]}
    if change == "repository": run["repository"] = {"full_name": "other/source"}
    elif change == "ref": run["head_branch"] = "feature"
    elif change == "event": run["event"] = "pull_request"
    elif change == "revision": run["head_sha"] = "b" * 40
    elif change == "attempt": run["run_attempt"] = 0
    elif change == "duplicate": value.update(total_count=2, workflow_runs=[run, run])
    elif change == "total": value["total_count"] = True
    elif change == "ambiguous":
        run.update(id=11, html_url=f"https://github.com/{REPO}/actions/runs/11")
    assert Provider().adverse_siblings(REPO, "main", SHA, previous, [value]) == {}


def test_credential_refusal_is_not_retried_or_echoed(monkeypatch):
    calls = []
    def run(argv, **kwargs):
        calls.append(argv)
        return SimpleNamespace(returncode=1, stdout="", stderr="secret-do-not-echo")
    monkeypatch.setattr(subprocess, "run", run)
    batch = RestBatch()
    for _ in range(2):
        with pytest.raises(ValueError) as error:
            batch.read(["repos/a/one", "repos/b/two"], 1)
        assert "secret" not in str(error.value)
    assert len(calls) == 1


def test_expired_budget_cannot_schedule_credential_or_details(monkeypatch):
    import time
    provider = Provider()
    provider.deadline = time.monotonic() - 1
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: pytest.fail("expired observation scheduled work"))
    with pytest.raises(ValueError, match="budget"):
        provider.acquire(["repos/a/one", "repos/b/two"])


def test_batch_paging_keeps_duplicate_and_changed_total_refusals():
    provider = Provider(lambda endpoint: {"total_count": 101, "items": [{"id": 1}]},
                        batch_query=lambda endpoints: {})
    with pytest.raises(ValueError, match="duplicate|incomplete"):
        provider.pages("fixture", "items", first={"total_count": 101, "items": [{"id": i+1} for i in range(100)]})
