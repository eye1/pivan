import json
import subprocess
from types import SimpleNamespace

import pytest

from branch_health_provider import Provider
from branch_health_transport import RestBatch
from test_branch_health import workspace


def envelope(endpoint, value, status=200):
    return json.dumps(value) + f"\nPIVAN-REST-END {status} https://api.github.com/{endpoint}\n"


def test_latest_group_never_exposes_credentials_in_argv(monkeypatch):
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
        endpoint = "repos/a/one" if "repos/a/one" in config else "repos/b/two"
        assert config.count('url =') == 1
        return SimpleNamespace(returncode=0, stdout=envelope(endpoint, {"bound": endpoint}), stderr="")
    monkeypatch.setattr(subprocess, "run", run)
    batch = RestBatch()
    endpoints = ["repos/a/one", "repos/b/two"]
    for _ in range(2):
        assert batch.read_latest(endpoints, 3) == {endpoint: {"bound": endpoint} for endpoint in endpoints}
    assert [argv[0] for argv, _ in calls] == ["gh", "curl", "curl", "curl", "curl"]


@pytest.mark.parametrize("bad", ["null", "malformed", "invalid-utf8", "permission", "wrong-url", "duplicate", "missing"])
def test_partial_failure_does_not_discard_or_launder_neighbor(monkeypatch, bad):
    def run(argv, **kwargs):
        if argv[0] == "gh":
            return SimpleNamespace(returncode=0, stdout="private-token", stderr="")
        if b'repos/a/one' in kwargs['input']:
            return SimpleNamespace(stdout=envelope('repos/a/one', {'id': 1}))
        bad_output = {
            'null': envelope('repos/b/two', None),
            'malformed': 'not JSON\nPIVAN-REST-END 200 https://api.github.com/repos/b/two\n',
            'permission': envelope('repos/b/two', {'message': 'denied'}, 403),
            'wrong-url': envelope('repos/other/replaced', {'id': 2}),
            'duplicate': envelope('repos/a/one', {'id': 2}),
            'missing': '',
            'invalid-utf8': b'{"id":2,"name":"\xff"}\nPIVAN-REST-END 200 https://api.github.com/repos/b/two\n',
        }
        return SimpleNamespace(stdout=bad_output[bad])
    monkeypatch.setattr(subprocess, "run", run)
    result = RestBatch().read_latest(["repos/a/one", "repos/b/two"], 3)
    assert result["repos/a/one"] == {"id": 1}
    assert isinstance(result["repos/b/two"], ValueError)


def test_timeout_retains_complete_response_and_refuses_incomplete_sibling_without_retry(monkeypatch):
    calls = []
    def run(argv, **kwargs):
        calls.append(argv)
        if argv[0] == "gh":
            return SimpleNamespace(returncode=0, stdout="private-token", stderr="")
        output = envelope('repos/a/one', {'id': 1}).encode() if b'repos/a/one' in kwargs['input'] else b'{}'
        raise subprocess.TimeoutExpired(argv, 1, output=output)
    monkeypatch.setattr(subprocess, "run", run)
    result = RestBatch().read_latest(["repos/a/one", "repos/b/two"], 1)
    assert result["repos/a/one"] == {"id": 1}
    assert isinstance(result["repos/b/two"], ValueError)
    assert len(calls) == 3


@pytest.mark.parametrize("endpoints", [[], ["repos/a/one"]*2, [f"repos/a/r{i}" for i in range(7)],
                                           ['repos/a/one\nheader="bad"'], ['https://other.invalid/'], ['repos/a/../one']])
def test_invalid_or_unbounded_requests_refuse_before_credentials(monkeypatch, endpoints):
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: pytest.fail("invalid requests must not read credentials"))
    with pytest.raises(ValueError):
        RestBatch().read_latest(endpoints, 3)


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
    def read_one(self, endpoint, timeout):
        assert self.credential == 'private-token' and 0 < timeout <= 3
        with lock:
            active[0] += 1; maximum[0] = max(maximum[0],active[0])
        barrier.wait(timeout=2)
        with lock: active[0] -= 1
        return ValueError('one refused scope') if endpoint.endswith('/r2') else {'bound': endpoint}
    monkeypatch.setattr(RestBatch, '_read_one', read_one)
    endpoints = [f'repos/a/r{number}' for number in range(6)]
    results = RestBatch().read_latest(endpoints,3)
    assert maximum[0] == 3 and len(credentials) == 1
    assert isinstance(results['repos/a/r2'],ValueError)
    assert all(results[endpoint] == {'bound':endpoint} for endpoint in endpoints if not endpoint.endswith('/r2'))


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


def test_credential_refusal_is_not_retried_or_echoed(monkeypatch):
    calls = []
    def run(argv, **kwargs):
        calls.append(argv)
        return SimpleNamespace(returncode=1, stdout="", stderr="secret-do-not-echo")
    monkeypatch.setattr(subprocess, "run", run)
    batch = RestBatch()
    for _ in range(2):
        with pytest.raises(ValueError) as error:
            batch.read_latest(["repos/a/one", "repos/b/two"], 1)
        assert "secret" not in str(error.value)
    assert len(calls) == 1


def test_expired_budget_cannot_schedule_credential_or_details(monkeypatch):
    import time
    provider = Provider()
    provider.deadline = time.monotonic() - 1
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: pytest.fail("expired observation scheduled work"))
    with pytest.raises(ValueError, match="budget"):
        provider.acquire_latest(["repos/a/one", "repos/b/two"])
