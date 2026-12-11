import argparse
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time

import pytest

from test_required_hosted_checks import Provider, HEAD, gate

SPEC = importlib.util.spec_from_file_location("ci_wait", Path(gate.__file__).with_name("rh-task-ci-wait.py"))
waiter = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(waiter)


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
    assert report["pr"] == 42 and report["head"] == HEAD and report["base"] == "main"
    assert report["repository"] == "example/fixture" and report["observations"] == 1
    assert report["checks"]["state"] == "success" and report["finalObservation"] is False
    api = "api repos/example/fixture"
    pull = f"{api}/pulls/42"
    checks = f"{api}/commits/{HEAD}/check-runs?filter=latest&per_page=100&page=1"
    statuses = f"{api}/commits/{HEAD}/statuses?per_page=100&page=1"
    identity = "pr view 42 --repo example/fixture --json number,url,state,headRefOid,headRefName,baseRefName"
    assert (root / "calls").read_text().splitlines() == [
        identity, pull, checks, statuses, f"{api}/check-runs/50", f"{api}/check-suites/40",
        checks, statuses, pull, identity,
    ]


@pytest.mark.parametrize("case", ["budget", "refusal"])
def test_public_cli_final_read_distinguishes_timeout_from_process_refusal(cli, case):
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
    pending = json.loads(json.dumps(provider.observe()))

    def snapshot(suffix):
        for name, endpoint in endpoints.items():
            value = provider.query(["api", "repos/example/fixture/" + endpoint])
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
if [ "$count" -ge 3 ]; then suffix=ready; fi
exec /bin/cat "$ACTIONS_FIXTURES/$response-$suffix.json"
''')
    gh.chmod(0o755)
    budget = 8
    invocation = [*command, "--max-seconds", str(budget), "--interval-seconds", str(budget)]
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
    else:
        assert (result.returncode, report["outcome"]) == (5, "provider-error"), report
        assert report["observations"] == 2 and report["finalObservation"], report
        assert "fixture workflow metadata unavailable" in report["reason"], report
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
    with pytest.raises(argparse.ArgumentTypeError, match="finite seconds"):
        waiter.positive(value)


@pytest.mark.parametrize("outcome,code", [
    ("ready", 0), ("failed", 1), ("pending-timeout", 2), ("reobserve-eligible", 2),
    ("changed-target", 3), ("unknown-scope", 4), ("provider-error", 5), ("setup-unavailable", 5),
    ("cancelled", 130),
])
def test_exit_code(outcome, code):
    assert waiter.exit_code(outcome) == code


@pytest.mark.parametrize("reason", ["ready", "x" * 1300])
def test_progress_line(capsys, reason):
    waiter.progress("success", 1.25, reason)
    captured = capsys.readouterr()
    prefix = "CI success; elapsed=1.2s; "
    assert not captured.out and captured.err == prefix + reason[:1200 - len(prefix)] + "\n"
