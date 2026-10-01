import importlib.util
import json
from pathlib import Path

import pytest
from test_rh_kanban_json_validate import mod as validator, canonical
from test_rh_task_finalize import mod as finalizer, make_delivery_workspace as make_workspace, add_dependent_task

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"
spec = importlib.util.spec_from_file_location("task_start", AGENT / "rh-task-start.py")
start = importlib.util.module_from_spec(spec)
spec.loader.exec_module(start)
WIRE = json.loads((Path(__file__).parent.parent / "fixtures/task-chain-v1.json").read_text())


@pytest.mark.parametrize("reference", WIRE["valid"])
def test_schema_roundtrip(reference):
    value = canonical(successor=reference)
    validator.validate(value, profile="active")
    validator.validate(value, profile="terminal")
    assert json.loads(json.dumps(value))["successor"] == reference


@pytest.mark.parametrize("reference", WIRE["invalid"])
def test_invalid_declaration(reference):
    with pytest.raises(validator.ValidationError):
        validator.validate(canonical(successor=reference), profile="terminal")


@pytest.fixture
def fixture(tmp_path, monkeypatch):
    monkeypatch.delenv("PI_SESSION_FILE", raising=False)
    monkeypatch.delenv("PIVAN_TASK_PATH", raising=False)
    root = tmp_path.resolve()
    a = make_workspace(root)
    b = a.parent / "T0002-next"
    b.mkdir()
    channel = root / "channel"
    channel.mkdir()
    metadata = json.loads((a / "kanban.json").read_text())
    metadata["scheduler"].update(runId="run-1", piSession="rpc-1 cockpit:fixture", piSessionPath="/session/a.jsonl")
    (a / "kanban.json").write_text(json.dumps(metadata))
    binding = {"schemaVersion": 1, "workspaceRoot": str(root), "rpcSessionId": "rpc-1", "taskPath": str(a), "runId": "run-1", "sessionPath": "/session/a.jsonl"}
    (channel / "start-context.json").write_text(json.dumps(binding))
    (channel / "operator-message.json").write_text(json.dumps({"id": "b" * 64}))
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(channel))
    monkeypatch.delenv("PIVAN_TASK_SUCCESSOR_CHANNEL", raising=False)
    return root, a, b, channel, binding


def test_request_is_not_start_and_identical_replay_is_immutable(fixture):
    _, _, b, channel, _ = fixture
    first = start.request(b, "latest", "start", wait=0)
    assert first["status"] == "unknown"
    path = channel / f"request-{first['requestId']}.json"
    inode = path.stat().st_ino
    assert start.request(b, "latest", "start", wait=0) == first
    assert path.stat().st_ino == inode
    request = json.loads(path.read_text())
    assert request["operatorMessageId"] == "b" * 64
    assert request["action"] == "start" and request["snapshot"] == []
    assert request["targetIdentity"] == f"{b.stat().st_dev}:{b.stat().st_ino}"
    assert not list(channel.glob("outcome-*"))


def test_approval_snapshot_and_cycle_rejection(fixture):
    root, a, b, channel, _ = fixture
    metadata = json.loads((a / "kanban.json").read_text())
    metadata["successor"] = b.relative_to(root).as_posix()
    (a / "kanban.json").write_text(json.dumps(metadata))
    result = start.request(a, "latest", "approve-chain", wait=0)
    request = json.loads((channel / f"request-{result['requestId']}.json").read_text())
    assert len(request["snapshot"]) == 2
    assert request["snapshot"][0]["successor"] == str(b)
    (b / "kanban.json").write_text(json.dumps({"successor": a.relative_to(root).as_posix()}))
    with pytest.raises(ValueError, match="cyclic"):
        start.snapshot(a, root)


@pytest.mark.parametrize("stage", ["dry-run", "verify", "dependents", "index", "success"])
def test_automatic_completion_only_after_entire_finalizer_tail(fixture, monkeypatch, stage):
    _, a, _, channel, binding = fixture
    if stage == "verify":
        monkeypatch.setattr(finalizer, "verify_checklist", lambda *args: False)
    if stage == "dependents":
        dependent = add_dependent_task(a.parents[2], blockers=["E9999/T0999 — predecessor"])
        original = finalizer.verify_checklist_path
        monkeypatch.setattr(finalizer, "verify_checklist_path", lambda ctx, result, path: False if path == dependent / "checklist.md" else original(ctx, result, path))
    if stage == "index":
        monkeypatch.setattr(finalizer, "run_index_row_sync", lambda *args: False)
    result = finalizer.finalize(finalizer.resolve_context(a), close_authorized=True, dry_run=stage == "dry-run", current_owner="tester")
    assert (channel / "start-completion.json").exists() == (stage == "success")
    if stage == "success":
        assert result.outcome == "finalized"
        assert json.loads((channel / "start-completion.json").read_text()) == binding
    assert not list(channel.glob("request-*"))  # no per-task registration ceremony


def complete_metadata(task, schema_version):
    (task / ".lock").unlink()
    metadata = json.loads((task / "kanban.json").read_text())
    if schema_version is None:
        metadata.pop("schemaVersion", None)
    else:
        metadata["schemaVersion"] = schema_version
    metadata["currentLane"] = "Done"
    metadata["substate"] = "Complete"
    metadata["scheduler"]["runState"] = "succeeded"
    (task / "kanban.json").write_text(json.dumps(metadata))


@pytest.mark.parametrize("schema_version", [1, 2])
def test_historical_succeeded_outcomes_cannot_supply_completion_grant(fixture, schema_version):
    _, a, _, channel, _ = fixture
    complete_metadata(a, schema_version)
    with pytest.raises(ValueError, match="Incomplete finalizer release/run evidence"):
        start.complete(a)
    assert not (channel / "start-completion.json").exists()


@pytest.mark.parametrize("schema_version", [None, 0, 3, True, "1"])
def test_completion_refuses_unsupported_schema_or_missing_v3_durable_receipt(fixture, schema_version):
    _, a, _, channel, _ = fixture
    complete_metadata(a, schema_version)
    with pytest.raises(ValueError, match="Incomplete finalizer release/run evidence"):
        start.complete(a)
    assert not (channel / "start-completion.json").exists()


def test_generated_or_missing_operator_message_is_not_helper_consent(fixture):
    _, _, b, channel, _ = fixture
    (channel / "operator-message.json").unlink()
    with pytest.raises(OSError):
        start.request(b, "latest", "start", wait=0)
    with pytest.raises(ValueError):
        start.request(b, "approved", "start", wait=0)
    assert not list(channel.glob("request-*"))
