"""Transport evidence only; actual execution/ownership is covered by native tests."""
import importlib.util
import json
from pathlib import Path

import pytest

RUNTIME = Path(__file__).resolve().parents[2] / "runtime/agent"
spec = importlib.util.spec_from_file_location("task_recover", RUNTIME / "rh-task-recover.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


@pytest.fixture
def bound(tmp_path, monkeypatch):
    task = tmp_path / "epics/E9999-fixture/T0999-fixture"
    task.mkdir(parents=True)
    (task / "kanban.json").write_text('{"scheduler":{"runState":"failed"}}')
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    channel = tmp_path / "channel"
    channel.mkdir()
    binding = {"schemaVersion": 1, "taskRecover": 1, "workspaceRoot": str(tmp_path),
               "taskPath": str(task), "runId": "run-1", "rpcSessionId": "rpc-1", "sessionPath": "/fixture/session"}
    (channel / "start-context.json").write_text(json.dumps(binding))
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(channel))
    return task, channel, binding


@pytest.mark.parametrize("requirement,prefix", [(None, "recover"), ("final", "check")])
def test_publishes_bound_intent_not_pass_or_task_mutation(bound, requirement, prefix):
    task, channel, _ = bound
    before = (task / "kanban.json").read_bytes()
    result = module.request(task, requirement=requirement, wait=0)
    assert result["status"] == "unknown"
    payload = json.loads(next(channel.glob(f"{prefix}-*.json")).read_text())
    assert payload["taskRecover"] == 1
    assert payload["requirement"] == requirement
    assert payload["runId"] == "run-1"
    assert len(payload["kanbanSha256"]) == 64
    assert "passed" not in payload and "argv" not in payload
    assert (task / "kanban.json").read_bytes() == before
    assert not list(channel.glob("request-*.json"))


@pytest.mark.parametrize("case", ["legacy", "foreign", "unbound", "invalid-phase", "waiver", "check-waiver"])
def test_rejects_unsupported_binding_or_cancellation_before_publication(bound, case):
    task, channel, binding = bound
    kwargs = {}
    if case == "legacy":
        binding.pop("taskRecover")
    elif case == "foreign":
        binding["taskPath"] = "/other"
    elif case == "unbound":
        binding["runId"] = None
    elif case == "invalid-phase":
        kwargs["phase"] = "done"
    elif case == "waiver":
        kwargs["cancel_smoke"] = "smoke"
    else:
        kwargs.update(requirement="final", cancel_smoke="smoke", operator_message="latest")
    (channel / "start-context.json").write_text(json.dumps(binding))
    with pytest.raises(ValueError):
        module.request(task, wait=0, **kwargs)
    assert not list(channel.glob("recover-*.json"))
    assert not list(channel.glob("check-*.json"))


def test_smoke_cancellation_requires_message_reference_and_never_claims_pass(bound):
    task, channel, _ = bound
    (channel / "operator-message.json").write_text(json.dumps({"id": "a" * 64}))
    module.request(task, cancel_smoke="smoke", operator_message="latest", wait=0)
    payload = json.loads(next(channel.glob("recover-*.json")).read_text())
    assert payload["cancelSmoke"] == "smoke"
    assert payload["operatorMessageId"] == "a" * 64
    assert "passed" not in payload


def test_v2_ordinary_command_and_worker_report_are_explicit_bound_intent(bound):
    task, channel, binding = bound
    binding["taskRecover"] = 2
    (channel / "start-context.json").write_text(json.dumps(binding))
    report = task.parents[2] / "report.json"
    report.write_text(json.dumps({"revision": "a" * 40, "logPath": "/fixture/log", "outcome": "passed"}))
    result = module.request(task, requirement="final", kind="final-validation", repository="fixture",
                            argv=["sh", "check with spaces.sh"], report_file=report, wait=0)
    assert result["status"] == "unknown"  # Publication is not native acceptance or a pass.
    payload = json.loads(next(channel.glob("check-*.json")).read_text())
    assert payload["taskRecover"] == 2
    assert payload["check"]["argv"] == ["sh", "check with spaces.sh"]
    assert payload["report"]["outcome"] == "passed"
    assert "provenance" not in payload and "receipt" not in payload


def test_cli_preserves_options_before_command_delimiter(bound, monkeypatch):
    task, _, _ = bound
    captured = {}
    def request(*args, **kwargs):
        captured.update(kwargs)
        return {"status": "evidence-recorded", "passed": True}
    monkeypatch.setattr(module, "request", request)
    assert module.main([str(task), "--requirement", "final", "--kind", "final-validation", "--repository", "fixture", "--", "sh", "check with spaces.sh"], check=True) == 0
    assert captured["argv"] == ["sh", "check with spaces.sh"]
    assert captured["kind"] == "final-validation"


@pytest.mark.parametrize("result,check,status", [
    ({"status": "checking"}, True, 1), ({"status": "unknown"}, False, 1),
    ({"status": "uncertain"}, False, 1), ({"status": "applied"}, False, 0),
    ({"status": "evidence-recorded", "passed": False}, True, 1),
    ({"status": "evidence-recorded", "passed": True}, True, 0),
])
def test_cli_success_requires_actual_native_acknowledgment(bound, monkeypatch, result, check, status):
    task, _, _ = bound
    monkeypatch.setattr(module, "request", lambda *args, **kwargs: result)
    args = [str(task), "--requirement", "final"] if check else [str(task), "--phase", "qa", "--next-action", "Finish", "--evidence", "Native receipts"]
    assert module.main(args, check=check) == status


def test_cli_rejection_adds_operator_gate_route_guidance(bound, capsys):
    task, channel, binding = bound
    binding.pop("taskRecover")
    (channel / "start-context.json").write_text(json.dumps(binding))
    (task / "kanban.json").write_text(json.dumps({
        "currentLane": "Review/PR",
        "substate": "Needs operator",
        "scheduler": {"runState": "needs-operator"},
    }))
    status = module.main([str(task), "--phase", "qa", "--next-action", "Finish", "--evidence", "Native receipts"])
    assert status == 1
    message = json.loads(capsys.readouterr().out)["message"]
    assert "Current task state: status=🟡 In progress, lane=Review/PR, substate=Needs operator, runState=needs-operator" in message
    assert "use task-continue, not task-recover" in message


def test_changed_requirement_guidance_is_actionable(bound):
    task, _, _ = bound
    message = module._with_route_guidance(
        "Check definition changed for requirement 'final'", task, check=True,
    )
    assert "rerun the original kind/repository/argv" in message
    assert "new requirement ID" in message
    assert "focused diagnostics cannot replace final-validation or smoke" in message
