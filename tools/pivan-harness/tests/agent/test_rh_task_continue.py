"""The helper publishes intent only; native integration tests own authorization."""
import importlib.util
import json
from pathlib import Path
import sys

import pytest

RUNTIME = Path(__file__).resolve().parents[2] / "runtime/agent"
spec = importlib.util.spec_from_file_location("task_continue", RUNTIME / "rh-task-continue.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


@pytest.fixture
def bound(tmp_path, monkeypatch):
    task = tmp_path / "epics/E9999-fixture/T0999-fixture"
    task.mkdir(parents=True)
    (task / "kanban.json").write_text('{"scheduler":{"runState":"needs-operator"}}')
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    channel = tmp_path / "channel"
    channel.mkdir()
    binding = {"schemaVersion": 1, "taskContinue": 1, "workspaceRoot": str(tmp_path),
               "taskPath": str(task), "runId": "run-1", "rpcSessionId": "rpc-1", "sessionPath": "/fixture/session"}
    (channel / "start-context.json").write_text(json.dumps(binding))
    (channel / "operator-message.json").write_text(json.dumps({"id": "a" * 64}))
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(channel))
    return task, channel, binding


def call(task):
    return module.request(task, "latest", "qa", "Inspect smoke", "Operator resolved design choice", wait=0)


def test_publication_is_not_acknowledgment_or_a_task_write(bound):
    task, channel, _ = bound
    before = (task / "kanban.json").read_bytes()
    result = call(task)
    assert result["status"] == "unknown"
    request = json.loads(next(channel.glob("continue-*.json")).read_text())
    assert request["runId"] == "run-1"
    assert request["rpcSessionId"] == "rpc-1"
    assert request["operatorMessageId"] == "a" * 64
    assert request["operatorOverride"]["gate"] == "live-continuation.needs-operator"
    assert request["operatorOverride"]["effects"] == ["allow-continuation"]
    assert request["operatorOverride"]["operator"]["messageId"] == "a" * 64
    assert request["operatorOverride"]["target"]["runId"] == "run-1"
    assert len(request["kanbanSha256"]) == 64
    assert (task / "kanban.json").read_bytes() == before
    assert not list(channel.glob("request-*.json"))  # Never Start.
    (channel / f"outcome-{request['id']}.json").write_text('{"status":"applied"}')
    assert call(task)["status"] == "applied"  # Transport-only acknowledgment fixture.


@pytest.mark.parametrize("case", ["legacy", "foreign", "unbound", "message"])
def test_missing_capability_or_binding_refuses_without_publication(bound, case):
    task, channel, binding = bound
    if case == "legacy":
        binding.pop("taskContinue")
    elif case == "foreign":
        binding["taskPath"] = "/foreign"
    elif case == "unbound":
        binding["runId"] = None
    else:
        (channel / "operator-message.json").write_text('{"id":"copied prose"}')
    (channel / "start-context.json").write_text(json.dumps(binding))
    with pytest.raises(ValueError):
        call(task)
    assert not list(channel.glob("continue-*.json"))


def test_cli_requires_explicit_resolution_fields_and_only_applied_is_success(bound, monkeypatch, capsys):
    task, _, _ = bound
    monkeypatch.setattr(module, "request", lambda *args: {"status": "uncertain"})
    args = [str(task), "--operator-message", "latest", "--phase", "qa", "--next-action", "Inspect", "--evidence", "Explicit decision"]
    assert module.main(args) == 1
    assert json.loads(capsys.readouterr().out)["status"] == "uncertain"
    with pytest.raises(SystemExit):
        module.main([str(task)])


def test_cli_rejection_routes_local_validation_to_recovery(bound, capsys):
    task, channel, binding = bound
    binding.pop("taskContinue")
    (channel / "start-context.json").write_text(json.dumps(binding))
    (task / "kanban.json").write_text(json.dumps({
        "currentLane": "Review/PR",
        "substate": "Validation failed",
        "scheduler": {"runState": "failed"},
    }))
    args = [str(task), "--operator-message", "latest", "--phase", "qa", "--next-action", "Inspect", "--evidence", "Explicit decision"]
    assert module.main(args) == 1
    message = json.loads(capsys.readouterr().out)["message"]
    assert "Current task state: status=🟡 In progress, lane=Review/PR, substate=Validation failed, runState=failed" in message
    assert "use task-check and supported task-recover, not task-continue" in message
