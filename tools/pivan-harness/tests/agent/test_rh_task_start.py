import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

import pytest

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"


@pytest.fixture
def start(monkeypatch):
    shell = runpy.run_path(str(AGENT / "rh-task-start.py"))["main"]
    return shell, shell.__globals__


def test_missing_creator_origin_does_not_adjudicate_recorded_worker(tmp_path):
    from fixtures.task_ready_fixture import finalize
    task = finalize(tmp_path / "epics/E0005-test/T0951-ready")
    (tmp_path / "AGENTS.md").write_text("# Disposable workspace\n")
    (tmp_path / "README.md").write_text("# Disposable tasks\n")
    (task / ".lock").write_text('{"owner": "fixture-worker"}')
    (task / "kanban.json").write_text(json.dumps({
        "schemaVersion": 1, "currentLane": "Coding", "substate": "Running",
        "scheduler": {"runState": "running", "runId": "fixture-run",
                      "piSession": "fixture-session", "stopRequested": None},
    }))
    before = {str(p.relative_to(tmp_path)): p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}
    env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}
    env.pop("PIVAN_TASK_CREATED_CHANNEL", None)
    cli = AGENT.parents[1] / "cli.py"
    result = subprocess.run([sys.executable, str(cli), "--workspace", str(tmp_path), "task-start", str(task)],
                            env=env, capture_output=True, text=True, timeout=10)
    assert result.returncode == 1 and result.stderr == ""
    payload = json.loads(result.stdout)
    assert set(payload) == {"status", "message", "reason", "stage", "recovery"}
    assert (payload["status"], payload["reason"], payload["stage"], payload["recovery"]) == (
        "rejected", "origin-channel-missing", "origin", "inspect-kanban")
    message = payload["message"].lower()
    assert "creator" in message and "handoff" in message
    assert "already-started" in message and "reauthorize" in message
    assert "current controls" in message and "existing" in message
    assert "manual kanban start only if no worker exists" in message
    assert "fixture-worker" not in result.stdout and str(tmp_path) not in result.stdout
    assert {str(p.relative_to(tmp_path)): p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()} == before
    assert not list(tmp_path.rglob("ready-*.json"))
    assert not list(tmp_path.rglob("request-*.json"))


@pytest.mark.parametrize("error", [ValueError("MARKER-SECRET"), KeyError("MARKER-SECRET"), TypeError("MARKER-SECRET"), OSError("MARKER-SECRET")])
@pytest.mark.parametrize("operator", [False, True])
def test_unclassified_errors_never_echo_private_text(monkeypatch, capsys, error, operator, start):
    main, shell = start
    def fail(*args, **kwargs):
        raise error
    monkeypatch.setitem(shell, "handoff", fail)
    monkeypatch.setitem(shell, "request", fail)
    monkeypatch.setattr(sys, "argv", ["task-start", "/unused"] + (["--operator-message", "latest"] if operator else []))
    assert main() == 1
    captured = capsys.readouterr()
    assert "MARKER-SECRET" not in captured.out + captured.err
    assert captured.err == ""
    result = json.loads(captured.out)
    assert result["status"] == "rejected"
    if not operator:
        assert result["reason"] == "unclassified-failure"


@pytest.mark.parametrize("status", ["unknown", "claimed", "launching", "started", "rejected", "skipped"])
def test_operator_message_results_and_exit_semantics_unchanged(monkeypatch, capsys, status, start):
    main, shell = start
    result = {"status": status, "message": "native result"}
    calls = []
    def request(*args):
        calls.append(args)
        return result
    monkeypatch.setitem(shell, "request", request)
    monkeypatch.setattr(sys, "argv", ["task-start", "/canonical", "--operator-message", "latest"])
    assert main() == (1 if status == "rejected" else 0)
    assert json.loads(capsys.readouterr().out) == result
    assert calls == [(Path("/canonical"), "latest", "start")]
