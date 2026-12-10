import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time

import pytest

from test_required_hosted_checks import Provider, PR, HEAD, gate

SPEC = importlib.util.spec_from_file_location("ci_wait", Path(gate.__file__).with_name("rh-task-ci-wait.py"))
waiter = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(waiter)


class Clock:
    now = 0
    def __call__(self):
        return self.now
    def pause(self, seconds):
        self.now += seconds


def run_wait(monkeypatch, states, **kwargs):
    clock = Clock()
    observations = []
    class FakeProvider:
        def __init__(self, deadline, clock):
            self.deadline, self.error = deadline, None
        def query(self, args):
            assert clock() < self.deadline
            return dict(PR)
    def evaluate(*_):
        observation = states[min(len(observations), len(states) - 1)]
        observations.append(observation)
        if isinstance(observation, dict):
            return observation
        return dict(state=observation, reason=observation, run=20, attempt=2)
    monkeypatch.setattr(waiter.required_hosted_checks, "evaluate", evaluate)
    progress = []
    result = waiter.wait("example/fixture", 42, HEAD, "main", clock=clock, pause=clock.pause,
                         provider_factory=FakeProvider, progress=progress.append, **kwargs)
    return result, clock, progress


def test_ready_first_observation_and_progressing_reinvocation(monkeypatch):
    result, clock, progress = run_wait(monkeypatch, ["success"])
    assert result["outcome"] == "ready" and result["observations"] == 1 and clock.now == 0
    assert len(progress) == 1
    result, clock, progress = run_wait(monkeypatch, ["pending"])
    assert result["outcome"] == "pending-timeout" and result["finalObservation"]
    assert 285 <= clock.now <= 300 and result["observations"] == 11
    assert all(len(line) <= 1200 for line in progress)
    result, _, _ = run_wait(monkeypatch, ["pending", "success"])
    assert result["outcome"] == "ready" and result["elapsedSeconds"] == 30


def test_first_eligible_transition_on_final_read_keeps_evidence(monkeypatch):
    final = dict(state="unknown", reason="check result changed", reobserveEligible=True,
                 identityBinding={"run": 20, "attempt": 2}, resultTransitions=[{"source": "check detail"}])
    result, clock, _ = run_wait(monkeypatch, ["pending", final], max_seconds=5)

    assert result["outcome"] == "reobserve-eligible", result
    assert result["finalObservation"] and result["observations"] == 2
    assert result["elapsedSeconds"] == clock.now == 4
    assert result["checks"] == final
    assert result["resultTransitionHistory"] == [final["resultTransitions"]]
    assert "Not success" in result["reason"] and "Run the same wait again" in result["reason"]


@pytest.mark.parametrize("shape", ["detail", "job", "rebind"])
@pytest.mark.parametrize("later", ["success", "pending", "persistent", "new-attempt"])
def test_actual_evaluator_transition_reobservation(shape, later):
    provider = Provider(workflow=True)
    provider.set_required("in_progress", None)
    clock = Clock()
    observations = 0
    list_reads = 0

    def transform(endpoint, raw):
        nonlocal list_reads
        if "/check-runs?" in endpoint:
            list_reads += 1
        drifting = observations == 1 or later == "persistent"
        if drifting and shape == "detail" and endpoint.endswith("/check-runs/50"):
            raw.update(status="completed", conclusion="success")
        if drifting and shape == "job" and "/attempts/2/jobs?" in endpoint:
            raw["jobs"][0].update(status="completed", conclusion="success")
        if drifting and shape == "rebind" and "/check-runs?" in endpoint and list_reads % 2 == 0:
            raw["check_runs"][0].update(status="completed", conclusion="success")
        return raw

    provider.transform = transform
    class Fake:
        error = None
        def __init__(self, *_): pass
        def query(self, args):
            nonlocal observations
            if args[0] == "pr":
                return dict(PR)
            if args[1].endswith("/pulls/42") and list_reads % 2 == 0:
                observations += 1
                if observations > 1 and later == "success":
                    provider.set_required("completed", "success")
                if observations > 1 and later == "new-attempt":
                    provider.run["run_attempt"] = 3
                    provider.jobs[0]["run_attempt"] = 3
            return provider.query(args)
    from types import SimpleNamespace
    setup = SimpleNamespace(record=provider.setup(), recheck=lambda: None)
    result = waiter.wait("example/fixture", 42, HEAD, "main", max_seconds=3, interval=1,
                         clock=clock, pause=clock.pause, provider_factory=Fake, setup=setup)
    assert result["resultTransitionHistory"], result
    if later == "success":
        assert result["outcome"] == "ready" and result["observations"] == 2, result
    elif later == "pending":
        assert result["outcome"] == "pending-timeout" and result["finalObservation"], result
    elif later == "persistent":
        assert result["outcome"] == "reobserve-eligible" and result["finalObservation"], result
        assert result["observations"] == len(result["resultTransitionHistory"]) == 4
    else:
        assert result["outcome"] == "unknown-scope", result


def test_cancellation_after_verified_drift_retains_original_evidence():
    provider = Provider(workflow=True)
    provider.set_required("in_progress", None)
    def transform(endpoint, raw):
        if endpoint.endswith("/check-runs/50"):
            raw.update(status="completed", conclusion="success")
        return raw
    provider.transform = transform
    class Fake:
        error = None
        def __init__(self, *_): pass
        def query(self, args):
            return dict(PR) if args[0] == "pr" else provider.query(args)
    def cancel_pause(_):
        raise waiter.Cancelled()
    from types import SimpleNamespace
    setup = SimpleNamespace(record=provider.setup(), recheck=lambda: None)
    result = waiter.wait("example/fixture", 42, HEAD, "main", pause=cancel_pause,
                         provider_factory=Fake, setup=setup)
    assert result["outcome"] == "cancelled" and result["resultTransitionHistory"], result
    assert result["observations"] == 1


def test_normal_observation_budget_cannot_consume_reserved_final_read(monkeypatch):
    clock = Clock()
    class Fake:
        calls = 0
        error = None
        def __init__(self, deadline, _): self.deadline = deadline
        def query(self, _):
            Fake.calls += 1
            if Fake.calls == 1:
                clock.now = self.deadline
                raise waiter.BudgetExpired("first observation exhausted")
            return dict(PR)
    monkeypatch.setattr(waiter.required_hosted_checks, "evaluate", lambda *_: dict(state="success", reason="ready"))
    result = waiter.wait("example/fixture", 42, HEAD, "main", clock=clock, pause=clock.pause, provider_factory=Fake)
    assert result["outcome"] == "ready" and result["finalObservation"]
    assert result["elapsedSeconds"] == 285 and result["incompleteObservation"]


@pytest.mark.parametrize("final_state,observation_error,outcome", [
    ("success", None, "pending-timeout"),
    ("failed", None, "failed"),
    ("unknown", "provider refused", "provider-error"),
])
def test_final_identity_budget_does_not_hide_failure_or_promote_incomplete_success(
        monkeypatch, final_state, observation_error, outcome):
    clock = Clock()
    pending = dict(state="pending", reason="pending", identityBinding=[20, 2], sources=[{"id": 50}])
    final = dict(state=final_state, reason=final_state)
    if observation_error:
        final["observationError"] = observation_error
    observations = iter([pending, final])

    class Fake:
        def __init__(self, deadline, _):
            self.deadline, self.calls, self.error = deadline, 0, None

        def query(self, _):
            self.calls += 1
            if self.deadline == 5 and self.calls == 2:
                clock.now = self.deadline
                raise waiter.BudgetExpired("final PR identity timed out")
            return dict(PR)

    monkeypatch.setattr(waiter.required_hosted_checks, "evaluate", lambda *_: next(observations))
    result = waiter.wait("example/fixture", 42, HEAD, "main", max_seconds=5,
                         clock=clock, pause=clock.pause, provider_factory=Fake)
    assert result["outcome"] == outcome and result["observations"] == 1, result
    assert not result["finalObservation"]
    assert result["elapsedSeconds"] == result["maxSeconds"] == clock.now == 5
    assert result["checks"] == (pending if outcome == "pending-timeout" else final)
    assert result["incompleteObservation"]


@pytest.mark.parametrize("state,outcome", [("failed", "failed"), ("unknown", "unknown-scope")])
def test_failure_or_unknown_returns_immediately(monkeypatch, state, outcome):
    result, clock, _ = run_wait(monkeypatch, [state])
    assert result["outcome"] == outcome and clock.now == 0

    result, _, _ = run_wait(monkeypatch, ["pending", state], max_seconds=5)
    assert result["outcome"] == outcome and result["finalObservation"], result


def test_changed_target_after_scope_never_green_and_failure_retained(monkeypatch):
    for state in ("success", "failed"):
        class Fake:
            calls = 0
            error = None
            def __init__(self, *_): pass
            def query(self, _):
                self.calls += 1
                return {**PR, "headRefOid": HEAD if self.calls == 1 else "b" * 40}
        monkeypatch.setattr(waiter.required_hosted_checks, "evaluate", lambda *_: {"state": state, "reason": state})
        result = waiter.wait("example/fixture", 42, HEAD, "main", provider_factory=Fake)
        assert result["outcome"] == "changed-target" and result["checks"]["state"] == state


@pytest.mark.parametrize("conclusion", ["failure", "cancelled", "timed_out", "action_required", "skipped", "neutral"])
def test_required_failure_not_hidden_by_pending_workflow_siblings(conclusion):
    provider = Provider(workflow=True)
    provider.run.update(status="in_progress", conclusion=None)
    provider.set_required("completed", conclusion)
    provider.jobs.append(dict(id=90, name="Sibling", status="in_progress", conclusion=None,
                              run_id=20, run_attempt=2, head_sha=HEAD))
    result = provider.observe()
    assert result["state"] == "failed" and result["jobs"][0]["conclusion"] == conclusion
    assert result["run"] == 20 and result["attempt"] == 2


@pytest.mark.parametrize("status,conclusion,expected", [("in_progress", None, "pending"), ("completed", "failure", "failed"), ("completed", "skipped", "failed"), ("completed", "neutral", "failed")])
def test_incoming_required_ci_verdict_is_never_an_optional_failure(status, conclusion, expected):
    provider = Provider(workflow=True)
    provider.set_required(status, conclusion)
    provider.run.update(status="in_progress", conclusion=None)
    result = provider.observe()
    assert result["state"] == expected and "Required CI" in result["checks"]


def test_known_failure_survives_later_detail_refusal():
    provider = Provider(workflow=True)
    provider.run.update(status="in_progress", conclusion=None)
    provider.set_required("completed", "failure")
    original = provider.query
    reads = 0
    def query(args):
        nonlocal reads
        if args[1].endswith("actions/runs/20"):
            reads += 1
            if reads > 1: raise RuntimeError("detail deadline exhausted")
        return original(args)
    result = gate.evaluate(query, "example/fixture", PR, provider.setup())
    assert result["state"] == "failed" and "failure" in result["reason"]
    assert result["observationError"] == "detail deadline exhausted"
    assert result["failures"] and result["jobs"]


@pytest.mark.parametrize("status,conclusion,expected", [("in_progress", None, "success"), ("completed", "failure", "success")])
def test_optional_failed_job_is_not_promoted_to_required(status, conclusion, expected):
    provider = Provider(workflow=True)
    provider.run.update(status=status, conclusion=conclusion)
    provider.jobs.append(dict(id=90, name="Optional", status="completed", conclusion="failure",
                              run_id=20, run_attempt=2, head_sha=HEAD))
    assert provider.observe()["state"] == expected


@pytest.fixture
def cli(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "AGENTS.md").write_text("# Fixture\n")
    (workspace / "README.md").write_text("# Fixture\n")
    (workspace / "epics").mkdir()
    from saved_ci_fixtures import workspace as reviewed_workspace
    task = reviewed_workspace(workspace)
    binary = tmp_path / "bin"
    binary.mkdir()
    gh = binary / "gh"
    responses = tmp_path / "provider"
    responses.mkdir()
    provider = Provider()
    (responses / "pr.json").write_text(json.dumps(provider.pr))
    endpoints = {"branch": "branches/main", "protection": "branches/main/protection",
                 "rules": "rules/branches/main?per_page=100&page=1", "pull": "pulls/42",
                 "checks": f"commits/{HEAD}/check-runs?filter=latest&per_page=100&page=1",
                 "statuses": f"commits/{HEAD}/statuses?per_page=100&page=1",
                 "check-detail": "check-runs/50", "suite": "check-suites/40"}
    for name, endpoint in endpoints.items():
        (responses / f"{name}.json").write_text(json.dumps(provider.query(["api", "repos/example/fixture/" + endpoint])))
    provider.set_required("in_progress", None)
    for name in ("checks", "check-detail"):
        (responses / f"{name}-pending.json").write_text(json.dumps(provider.query(["api", "repos/example/fixture/" + endpoints[name]])))
    gh.write_text('''#!/bin/sh
printf '%s\\n' "$*" >> "$CALLS"
if [ -n "${STALL:-}" ]; then sleep 20; fi
case "$1 $2" in
  'pr view') response=pr ;;
  'api '*)
    case "$2" in
      */branches/main/protection) response=protection ;;
      */branches/main) response=branch ;;
      */rules/branches/*) response=rules ;;
      */pulls/42) response=pull ;;
      */check-runs/50) response=check-detail ;;
      */check-suites/40) response=suite ;;
      */check-runs\\?*) response=checks ;;
      */statuses\\?*) response=statuses ;;
      *) echo 'UNEXPECTED API OR MUTATION' >&2; exit 97 ;;
    esac ;;
  *) echo 'MUTATION FORBIDDEN' >&2; exit 97 ;;
esac
case "$response" in
  checks|check-detail) if [ -n "${PENDING:-}" ]; then response="$response-pending"; fi ;;
esac
exec /bin/cat "$PROVIDER_FIXTURES/$response.json"
''')
    gh.chmod(0o755)
    root = Path(__file__).resolve().parents[4]
    driver = tmp_path / "public_cli.py"
    driver.write_text("import contextlib, os, sys\nsys.path.insert(0, " + repr(str(root / "tools/pivan-harness")) + ")\nimport cli\ncli.execution_environment=lambda *_: contextlib.nullcontext(os.environ.copy())\nraise SystemExit(cli.main())\n")
    command = [sys.executable, str(driver), "--workspace", str(workspace),
               "task-ci-wait", "--repository", "example/fixture", "--pr", "42", "--head", HEAD, "--base", "main"]
    env = {**os.environ, "PATH": str(binary) + os.pathsep + os.environ["PATH"],
           "CALLS": str(tmp_path / "calls"), "PROVIDER_FIXTURES": str(responses),
           "PIVAN_WORKSPACE_ROOT": str(workspace), "PIVAN_TASK_PATH": str(task)}
    direct = [sys.executable, str(Path(waiter.__file__)), *command[5:]]
    return command, direct, env, tmp_path


def test_actual_public_cli_ready_zero_effect_and_argument_routing(cli):
    command, _, env, root = cli
    result = subprocess.run(command, env=env, capture_output=True, text=True, timeout=15)
    assert result.returncode == 0, result.stdout + result.stderr
    report = json.loads(result.stdout)
    assert report["outcome"] == "ready" and "CI success" in result.stderr
    calls = (root / "calls").read_text().splitlines()
    assert all(call.startswith(("pr view ", "api repos/")) for call in calls)
    assert not any("/git/" in call for call in calls)


@pytest.mark.parametrize("shape,case", [
    (shape, case) for shape in ("detail", "job") for case in ("recover", "identity", "failure", "persistent")
] + [("detail", "budget"), ("detail", "refusal")])
def test_public_cli_actions_observation_without_mutation(cli, shape, case):
    command, _, env, root = cli
    provider = Provider(workflow=True)
    provider.set_required("in_progress", None)
    from saved_ci_fixtures import catalog
    workspace = root / "workspace"
    (workspace / "epics/E0005-fixture/repos.json").write_text(catalog(provider.setup()))
    subprocess.run(["git", "-C", str(workspace), "commit", "-am", "Actions fixture setup"], check=True, capture_output=True)
    fixtures = root / "actions"
    fixtures.mkdir()
    endpoints = {"pull": "pulls/42", "checks": f"commits/{HEAD}/check-runs?filter=latest&per_page=100&page=1",
                 "statuses": f"commits/{HEAD}/statuses?per_page=100&page=1", "detail": "check-runs/50",
                 "run": "actions/runs/20", "workflow": "actions/workflows/30",
                 "runs": f"actions/workflows/30/runs?head_sha={HEAD}&branch=feature&event=push&per_page=100&page=1",
                 "jobs": "actions/runs/20/attempts/2/jobs?per_page=100&page=1"}
    final_read_error = case in {"budget", "refusal"}
    pending = json.loads(json.dumps(provider.observe()))

    def snapshot(suffix):
        for name, endpoint in endpoints.items():
            value = provider.query(["api", "repos/example/fixture/" + endpoint])
            if not final_read_error and suffix == "first":
                if name == "detail" and shape == "detail":
                    value.update(status="completed", conclusion="success")
                if name == "jobs" and shape == "job":
                    value["jobs"][0].update(status="completed", conclusion="success")
            if name == "detail" and case == "identity":
                value["check_suite"]["id"] = 41
            if name == "jobs" and case == "failure":
                value["jobs"][0].update(status="completed", conclusion="failure")
            (fixtures / f"{name}-{suffix}.json").write_text(json.dumps(value))
    snapshot("first")
    provider.set_required("completed", "success")
    snapshot("ready")
    gh = root / "bin/gh"
    gh.write_text('''#!/bin/sh
printf '%s\\n' "$*" >> "$CALLS"
if [ "$1 $2" = 'pr view' ]; then exec /bin/cat "$PROVIDER_FIXTURES/pr.json"; fi
[ "$1" = api ] || exit 97
case "$2" in
  */pulls/42) response=pull ;;
  */commits/*/check-runs\\?*) response=checks ;;
  */commits/*/statuses\\?*) response=statuses ;;
  */check-runs/50) response=detail ;;
  */actions/runs/20) response=run ;;
  */actions/workflows/30) response=workflow ;;
  */actions/workflows/30/runs\\?*) response=runs ;;
  */actions/runs/20/attempts/2/jobs\\?*) response=jobs ;;
  *) exit 97 ;;
esac
count=0
if [ -f "$ACTIONS_COUNT" ]; then read -r count < "$ACTIONS_COUNT"; fi
if [ "$response" = checks ]; then count=$((count + 1)); printf '%s\\n' "$count" > "$ACTIONS_COUNT"; fi
if [ "$count" -ge 3 ] && [ "$response" = workflow ]; then
  case "$CASE" in
    budget) sleep 20 ;;
    refusal) echo 'fixture workflow metadata unavailable' >&2; exit 1 ;;
  esac
fi
suffix=first
if [ "$count" -ge 3 ] && [ "$CASE" != persistent ]; then suffix=ready; fi
exec /bin/cat "$ACTIONS_FIXTURES/$response-$suffix.json"
''')
    gh.chmod(0o755)
    budget = 8 if final_read_error or case == "persistent" else 15
    interval = budget if final_read_error else 1
    invocation = [*command, "--max-seconds", str(budget), "--interval-seconds", str(interval)]
    actions_env = {**env, "ACTIONS_FIXTURES": str(fixtures), "ACTIONS_COUNT": str(root / "count")}
    result = subprocess.run(invocation, env={**actions_env, "CASE": case},
                            capture_output=True, text=True, timeout=20)
    report = json.loads(result.stdout)
    if case == "budget":
        assert (result.returncode, report["outcome"]) == (2, "pending-timeout"), report
        assert report["observations"] == 1 and not report["finalObservation"], report
        assert report["checks"] == pending and pending["state"] == "pending", report
        assert pending["identityBinding"] and pending["sources"], report
        assert "actions/workflows/30" in report["incompleteObservation"], report
        assert budget <= report["elapsedSeconds"] <= budget + 0.2, report
        ready = subprocess.run(invocation, env={**actions_env, "CASE": "recover"},
                               capture_output=True, text=True, timeout=5)
        assert ready.returncode == 0 and json.loads(ready.stdout)["outcome"] == "ready", ready
    elif case == "refusal":
        assert (result.returncode, report["outcome"]) == (5, "provider-error"), report
        assert report["observations"] == 2 and report["finalObservation"], report
        assert "fixture workflow metadata unavailable" in report["reason"], report
    elif case == "recover":
        assert result.returncode == 0 and report["outcome"] == "ready", report
        assert report["observations"] == 2 and report["resultTransitionHistory"], report
    elif case == "persistent":
        assert result.returncode == 2 and report["outcome"] == "reobserve-eligible", report
        assert report["finalObservation"] and report["checks"]["reobserveEligible"], report
        assert report["resultTransitionHistory"], report
    else:
        expected_code, expected_outcome = (1, "failed") if case == "failure" else (4, "unknown-scope")
        assert (result.returncode, report["outcome"]) == (expected_code, expected_outcome), report
        assert report["observations"] == 1, report
    assert all(line.startswith(("pr view ", "api repos/")) for line in (root / "calls").read_text().splitlines())


def test_actual_process_pending_deadline_final_observation_and_useful_reinvocation(cli):
    command, _, env, root = cli
    result = subprocess.run([*command, "--max-seconds", "5", "--interval-seconds", "1"],
                            env={**env, "PENDING": "1"}, capture_output=True, text=True, timeout=8)
    report = json.loads(result.stdout)
    assert result.returncode == 2 and report["outcome"] == "pending-timeout"
    assert report["observations"] >= 2 and report["finalObservation"]
    assert 4 <= report["elapsedSeconds"] <= 5.2
    assert result.stderr.count("CI pending") == report["observations"]
    ready = subprocess.run(command, env=env, capture_output=True, text=True, timeout=5)
    assert ready.returncode == 0 and json.loads(ready.stdout)["outcome"] == "ready"
    assert all(line.startswith(("pr view ", "api repos/")) for line in (root / "calls").read_text().splitlines())


def test_actual_process_deadline_and_cancellation(cli):
    _, direct, env, root = cli
    started = time.monotonic()
    result = subprocess.run([*direct, "--max-seconds", "0.3"], env={**env, "STALL": "1"}, capture_output=True, text=True, timeout=4)
    assert time.monotonic() - started < 3
    assert result.returncode == 5 and json.loads(result.stdout)["outcome"] == "provider-error"
    entered = root / "cancellation-provider-entered"
    process = subprocess.Popen(direct, env={**env, "STALL": "1", "CALLS": str(entered)},
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            if entered.exists() and entered.stat().st_size:
                break
            assert process.poll() is None, "observer exited before provider entry"
            time.sleep(0.01)
        assert entered.exists() and entered.stat().st_size, "provider did not enter within fixture startup bound"
        process.send_signal(signal.SIGTERM)
        out, _ = process.communicate(timeout=3)
        assert process.returncode == 130 and json.loads(out)["outcome"] == "cancelled"
    finally:
        if process.poll() is None:
            process.terminate()
            process.communicate(timeout=3)


def test_provider_cancellation_during_start_reaps_child(cli, monkeypatch, capsys):
    _, direct, env, _ = cli
    for key in ("PATH", "PIVAN_WORKSPACE_ROOT", "PIVAN_TASK_PATH"):
        monkeypatch.setenv(key, env[key])
    popen = subprocess.Popen
    children = []

    def start(args, **kwargs):
        if args[0] != "gh":
            return popen(args, **kwargs)
        child = popen([sys.executable, "-c", "import time; time.sleep(20)"], **kwargs)
        children.append(child)
        signal.raise_signal(signal.SIGTERM)
        return child

    monkeypatch.setattr(subprocess, "Popen", start)
    try:
        assert waiter.main(direct[2:]) == 130
        assert json.loads(capsys.readouterr().out)["outcome"] == "cancelled"
        assert len(children) == 1 and children[0].poll() == -signal.SIGKILL
    finally:
        for child in children:
            if child.poll() is None:
                child.kill()
                child.wait(timeout=3)


@pytest.mark.parametrize("value", ["nan", "inf", "0", "-1", "3601"])
def test_finite_timing_required(value):
    with pytest.raises(Exception): waiter.positive(value)
