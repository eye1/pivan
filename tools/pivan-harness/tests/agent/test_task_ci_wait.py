"""Bounded observation logic and actual supported CLI process smoke; no live provider."""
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
        state = states[min(len(observations), len(states) - 1)]
        observations.append(state)
        return dict(state=state, reason=state, run=20, attempt=2)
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


@pytest.mark.parametrize("state,outcome", [("failed", "failed"), ("unknown", "unknown-scope")])
def test_failure_or_unknown_returns_immediately(monkeypatch, state, outcome):
    result, clock, _ = run_wait(monkeypatch, [state])
    assert result["outcome"] == outcome and clock.now == 0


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
def test_failed_applicable_job_not_hidden_by_pending_siblings(conclusion):
    provider = Provider(workflow=True)
    provider.run.update(status="in_progress", conclusion=None)
    provider.jobs[1]["conclusion"] = conclusion
    provider.jobs[2].update(status="in_progress", conclusion=None)
    result = gate.evaluate(provider.query, "example/fixture", PR)
    assert result["state"] == "failed" and result["jobs"][1]["conclusion"] == conclusion
    assert result["run"] == 20 and result["attempt"] == 2


@pytest.mark.parametrize("status,conclusion,expected", [("in_progress", None, "pending"), ("completed", "failure", "failed"), ("completed", "skipped", "failed"), ("completed", "neutral", "failed")])
def test_incoming_required_ci_verdict_is_never_an_optional_failure(status, conclusion, expected):
    provider = Provider(workflow=True)
    job = next(job for job in provider.jobs if job["name"] == "Required CI")
    job.update(status=status, conclusion=conclusion)
    provider.run.update(status="in_progress", conclusion=None)
    result = gate.evaluate(provider.query, "example/fixture", PR)
    assert result["state"] == expected and "Required CI" in result["checks"]


def test_known_failure_survives_later_detail_refusal():
    provider = Provider(workflow=True)
    provider.run.update(status="in_progress", conclusion=None)
    provider.jobs[1]["conclusion"] = "failure"
    original = provider.query
    reads = 0
    def query(args):
        nonlocal reads
        if args[1].endswith("actions/runs/20"):
            reads += 1
            if reads > 1: raise RuntimeError("detail deadline exhausted")
        return original(args)
    result = gate.evaluate(query, "example/fixture", PR)
    assert result["state"] == "failed" and "failure" in result["reason"]
    assert result["observationError"] == "detail deadline exhausted"
    assert result["failures"] and result["jobs"]


@pytest.mark.parametrize("status,conclusion,expected", [("in_progress", None, "pending"), ("completed", "failure", "success")])
def test_optional_failed_job_is_not_promoted_to_required(status, conclusion, expected):
    provider = Provider(workflow=True)
    provider.run.update(status=status, conclusion=conclusion)
    provider.jobs.append(dict(id=90, name="Optional", status="completed", conclusion="failure",
                              run_id=20, run_attempt=2, head_sha=HEAD))
    assert gate.evaluate(provider.query, "example/fixture", PR)["state"] == expected


@pytest.fixture
def cli(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "AGENTS.md").write_text("# Fixture\n")
    (workspace / "README.md").write_text("# Fixture\n")
    (workspace / "epics").mkdir()
    binary = tmp_path / "bin"
    binary.mkdir()
    gh = binary / "gh"
    gh.write_text('''#!/usr/bin/env python3
import json, os, sys, time
from pathlib import Path
args=sys.argv[1:]
with open(os.environ['CALLS'], 'a') as log: log.write(json.dumps(args)+'\\n')
if os.environ.get('STALL'): time.sleep(20)
if args[:2]==['pr','view']:
 print(json.dumps(dict(number=42,url='https://github.com/example/fixture/pull/42',state='OPEN',headRefOid='a'*40,headRefName='feature',baseRefName='main')))
elif args[0]=='api':
 endpoint=args[1]
 if '/branches/main' in endpoint and '/rules/' not in endpoint: result=dict(name='main',protected=False)
 elif '/rules/branches/' in endpoint: result=[dict(type='required_status_checks', parameters=dict(required_status_checks=[dict(context='Required',integration_id=1)]))] if os.environ.get('PENDING') else []
 elif '/check-runs?' in endpoint: result=dict(total_count=1, check_runs=[dict(id=1,name='Required',head_sha='a'*40,app=dict(id=1),status='in_progress',conclusion=None)])
 elif '/statuses?' in endpoint: result=[]
 elif '/git/trees/' in endpoint: result=dict(truncated=False,tree=[])
 else: raise SystemExit('unexpected API '+endpoint)
 print(json.dumps(result))
else: raise SystemExit('MUTATION FORBIDDEN')
''')
    gh.chmod(0o755)
    root = Path(__file__).resolve().parents[4]
    # Inject only the executable-selection boundary to prevent a host-managed gh
    # taking precedence over the fixture. Actual public CLI dispatch/child remains.
    driver = tmp_path / "public_cli.py"
    driver.write_text("import contextlib, os, sys\nsys.path.insert(0, " + repr(str(root / "tools/pivan-harness")) + ")\nimport cli\ncli.execution_environment=lambda *_: contextlib.nullcontext(os.environ.copy())\nraise SystemExit(cli.main())\n")
    command = [sys.executable, str(driver), "--workspace", str(workspace),
               "task-ci-wait", "--repository", "example/fixture", "--pr", "42", "--head", HEAD, "--base", "main"]
    env = {**os.environ, "PATH": str(binary) + os.pathsep + os.environ["PATH"], "CALLS": str(tmp_path / "calls")}
    # Direct runtime isolates provider fixture from managed executable selection.
    direct = [sys.executable, str(Path(waiter.__file__)), *command[5:]]
    return command, direct, env, tmp_path


def test_actual_public_cli_ready_zero_effect_and_argument_routing(cli):
    command, _, env, root = cli
    result = subprocess.run(command, env=env, capture_output=True, text=True, timeout=15)
    assert result.returncode == 0, result.stdout + result.stderr
    report = json.loads(result.stdout)
    assert report["outcome"] == "ready" and "CI success" in result.stderr
    calls = [json.loads(line) for line in (root / "calls").read_text().splitlines()]
    assert all(call[:2] == ["pr", "view"] or call[0] == "api" for call in calls)


def test_actual_process_pending_deadline_final_observation_and_useful_reinvocation(cli):
    command, _, env, root = cli
    # This scenario measures wait orchestration, not repeated Python interpreter
    # startup under hosted suite contention. Keep actual provider child processes,
    # but use a lightweight finite transport fixture inside the scaled 1s reserve.
    # Slow/expired provider children and cancellation keep their separate real tests.
    (root / "bin/gh").write_text('''#!/bin/sh
printf '%s\\n' "$*" >> "$CALLS"
head=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
case "$1 $2" in
  'pr view') printf '{"number":42,"url":"https://github.com/example/fixture/pull/42","state":"OPEN","headRefOid":"%s","headRefName":"feature","baseRefName":"main"}\\n' "$head" ;;
  'api '*)
    case "$2" in
      */rules/branches/main\\?*)
        if [ -n "${PENDING:-}" ]; then
          printf '%s\\n' '[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"Required","integration_id":1}]}}]'
        else printf '%s\\n' '[]'; fi ;;
      */branches/main) printf '%s\\n' '{"name":"main","protected":false}' ;;
      */git/trees/*) printf '%s\\n' '{"truncated":false,"tree":[]}' ;;
      */check-runs\\?*) printf '{"total_count":1,"check_runs":[{"id":1,"name":"Required","head_sha":"%s","app":{"id":1},"status":"in_progress","conclusion":null}]}\\n' "$head" ;;
      */statuses\\?*) printf '%s\\n' '[]' ;;
      *) exit 97 ;;
    esac ;;
  *) exit 97 ;;
esac
''')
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
    assert json.loads(result.stdout)["outcome"] == "provider-error"
    entered = root / "cancellation-provider-entered"
    process = subprocess.Popen(direct, env={**env, "STALL": "1", "CALLS": str(entered)},
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            if entered.exists() and entered.stat().st_size:
                break  # Provider child entry proves the wait's handlers are installed.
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


@pytest.mark.parametrize("value", ["nan", "inf", "0", "-1", "3601"])
def test_finite_timing_required(value):
    with pytest.raises(Exception): waiter.positive(value)
