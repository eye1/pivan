"""Fresh manifests may reuse healthy immutable details, never discovery or merge proof."""
import copy

import pytest

from test_branch_health import Github, NOW, Provider, SHA, enroll, observe, row, workspace


def test_source_fixture_exercises_attempt_new_run_and_ordered_recovery(tmp_path, monkeypatch):
    import importlib.util
    from pathlib import Path
    import branch_health as health
    path = Path(__file__).parents[1] / "fixtures/protected_branch_native.py"
    spec = importlib.util.spec_from_file_location("reuse_fixture", path)
    fixture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fixture)
    root = tmp_path / "fixture"
    root.mkdir()
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(root))
    fixture.setup(root, current_report=True)
    def check(branch, previous, scenario="healthy"):
        provider = Provider(fixture.Github(scenario, True, True, True))
        observed = provider.observe(fixture.REPOSITORY, branch, previous, NOW)
        return health.branch_result(fixture.REPOSITORY, branch, previous, observed, provider, NOW)
    current = check("main", {})
    assert current["state"] == "passed" and len(current["outcomes"]) == 7
    (root / "provider-main-state").write_text("rerun")
    current = check("main", current)
    assert current["outcomes"]["workflow:2"]["attempt"] == 2
    (root / "provider-main-state").write_text("new-run")
    current = check("main", current)
    assert current["state"] == "passed" and current["outcomes"]["workflow:2"]["runId"] == 42084929394
    failed = check("release/foo", {}, "failure")
    pending = check("release/foo", failed, "recovery-pending")
    assert pending["recoveryPending"] and pending["failures"]
    passed = check("release/foo", pending, "recovery-passed")
    assert passed["state"] == "passed" and not passed["failures"]
    assert any(item["state"] == "failed" for item in passed["history"])


def terminal(github):
    for item in github.runs:
        item["updated_at"] = "2026-11-05T19:05:00Z"
    return github


def test_newly_enrolled_old_run_reuses_on_second_poll_and_restart(workspace):
    enroll(workspace)
    github = terminal(Github())
    github.runs[0]["created_at"] = "2026-08-17T13:51:48Z"
    first = observe(workspace, github)
    github.calls.clear()
    second = observe(workspace, github, "2026-11-05T20:01:00Z")
    assert row(second)["state"] == "passed"
    assert not any("/jobs?" in call for call in github.calls)
    assert any("/actions/runs?" in call for call in github.calls)
    assert not any(call.endswith("/actions/runs/10") for call in github.calls)  # Fresh fingerprint, not another audit.
    assert row(second)["checkedAt"] != row(first)["checkedAt"]
    github.calls.clear()
    assert row(observe(workspace, github, "2026-11-05T20:02:00Z"))["state"] == "passed"
    assert not any("/jobs?" in call for call in github.calls)  # New Provider/Store every time.


def test_independent_event_reuses_details_but_discovers_same_sha_new_run(workspace):
    enroll(workspace)
    github = terminal(Github())
    github.runs.append(dict(github.runs[0], id=20, event="schedule",
                            html_url="https://github.com/example/source/actions/runs/20"))
    observe(workspace, github)
    github.calls.clear()
    second = observe(workspace, github)
    assert not any("/jobs?" in call for call in github.calls)
    assert second["repositories"][0]["contexts"]
    github.runs.append(dict(github.runs[-1], id=21, conclusion="failure",
                            created_at="2026-11-05T19:10:00Z", updated_at="2026-11-05T19:11:00Z",
                            html_url="https://github.com/example/source/actions/runs/21"))
    github.calls.clear()
    failed = observe(workspace, github)
    assert failed["summary"]["attention"] == 1
    assert any("/runs/21/attempts/1/jobs?" in call for call in github.calls)
    assert row(failed)["state"] == "passed"  # Schedule cannot replace push proof.


@pytest.mark.parametrize("change", ["updated", "missing-update", "invalid-update", "future-update",
                                    "before-creation", "attempt", "pending", "failure", "path", "revision"])
def test_changed_or_unknown_identity_fetches_details(workspace, change):
    enroll(workspace)
    github = terminal(Github())
    observe(workspace, github)
    current = github.runs[0]
    if change == "updated":
        current["updated_at"] = "2026-11-05T19:06:00Z"
    elif change == "missing-update":
        current.pop("updated_at")
    elif change == "invalid-update":
        current["updated_at"] = "unknown"
    elif change == "future-update":
        current["updated_at"] = "2099-11-05T19:06:00Z"
    elif change == "before-creation":
        current["updated_at"] = "2020-11-05T19:06:00Z"
    elif change == "attempt":
        current["run_attempt"] += 1
    elif change in {"pending", "failure"}:
        current.update(status="in_progress" if change == "pending" else "completed",
                       conclusion=None if change == "pending" else "failure")
    elif change == "path":
        current["path"] = ".github/workflows/replaced.yml"
    elif change == "revision":
        github.branches["main"] = current["head_sha"] = "b" * 40
    github.calls.clear()
    result = observe(workspace, github)
    if change == "path":
        assert row(result)["state"] == "unavailable"  # Canonical workflow refuses first.
    else:
        assert any("/jobs?" in call for call in github.calls)


def test_rebind_refusal_retains_last_checked_time(workspace):
    enroll(workspace)
    github = terminal(Github())
    first = observe(workspace, github)
    def refused(endpoint):
        if endpoint.endswith("/actions/runs/10"):
            raise ValueError("synthetic HTTP 403 on final run rebind")
        return github(endpoint)
    import branch_health as health
    result = health.observe(workspace, provider=Provider(refused), now="2026-11-05T20:02:00Z", refresh_metadata=True)
    assert row(result)["state"] == "unavailable"
    assert row(result)["checkedAt"] == row(first)["checkedAt"]


def test_reused_details_are_deep_copied_and_bound_to_workflow(workspace):
    github = terminal(Github())
    provider = Provider(github)
    old = provider.workflow("example/source", "main", SHA, github.runs[0])
    saved = copy.deepcopy(old)
    reused = provider.workflow("example/source", "main", SHA, github.runs[0], previous=old, cold=True)
    reused["checks"][0]["name"] = "mutated"
    assert old == saved
    old["scope"] = "workflow:999"
    github.calls.clear()
    provider.workflow("example/source", "main", SHA, github.runs[0], previous=old, cold=True)
    assert any("/jobs?" in call for call in github.calls)
