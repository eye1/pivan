import importlib.util
import json
from pathlib import Path

import pytest
from test_rh_kanban_json_validate import mod as validator, canonical
from test_rh_task_finalize import mod as finalizer, make_workspace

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
    root = tmp_path.resolve()
    a = make_workspace(root)
    b = a.parent / "T0002-next"
    b.mkdir()
    channel = root / "channel"
    channel.mkdir()
    metadata = json.loads((a / "kanban.json").read_text())
    metadata["scheduler"].update(runId="run-1", piSessionPath="/session/a.jsonl")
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
    monkeypatch.setattr(finalizer, "register_base_remote_ci", lambda *args: True)
    monkeypatch.setattr(finalizer, "verify_lock_owner", lambda *args: True)
    monkeypatch.setattr(finalizer, "verify_checklist", lambda *args: stage != "verify")
    monkeypatch.setattr(finalizer, "unblock_dependents", lambda *args: stage != "dependents")
    monkeypatch.setattr(finalizer, "run_index_row_sync", lambda *args: stage != "index")
    result = finalizer.finalize(finalizer.resolve_context(a), close_authorized=True, dry_run=stage == "dry-run")
    assert (channel / "start-completion.json").exists() == (stage == "success")
    if stage == "success":
        assert result.outcome == "finalized"
        assert json.loads((channel / "start-completion.json").read_text()) == binding
    assert not list(channel.glob("request-*"))  # no per-task registration ceremony


@pytest.mark.parametrize("minimum_bytes", [20611, 22888, 270000])
def test_metadata_history_snapshot_and_completion(fixture, minimum_bytes):
    from fixtures.task_completion_workspace import add_metadata_history
    root, task, _, channel, binding = fixture
    metadata = add_metadata_history(task, minimum_bytes=minimum_bytes)
    assert start.snapshot(task, root)[0]["taskPath"] == str(task)
    metadata.update(currentLane="Done", substate="Complete")
    metadata["scheduler"]["runState"] = "failed"
    (task / "kanban.json").write_text(json.dumps(metadata))
    (task / ".lock").unlink()
    before = (task / "kanban.json").read_bytes()
    start.complete(task)
    assert json.loads((channel / "start-completion.json").read_text()) == binding
    assert (task / "kanban.json").read_bytes() == before
    assert not list(channel.glob("request-*"))


@pytest.mark.parametrize("excess", [0, 1])
def test_metadata_completion_at_one_mib_never_widens_context(fixture, excess):
    root, task, _, channel, binding = fixture
    metadata = json.loads((task / "kanban.json").read_text())
    metadata.update(currentLane="Done", substate="Complete")
    raw = json.dumps(metadata).encode("utf-8")
    (task / "kanban.json").write_bytes(raw + b" " * (1048576 + excess - len(raw)))
    (task / ".lock").unlink()
    if excess:
        for action in (lambda: start.complete(task), lambda: start.snapshot(task, root)):
            with pytest.raises(ValueError, match="1048576"):
                action()
        assert not (channel / "start-completion.json").exists()
    else:
        start.complete(task)
        assert json.loads((channel / "start-completion.json").read_text()) == binding
        assert start.snapshot(task, root)[0]["taskPath"] == str(task)
    context = channel / "start-context.json"
    raw = context.read_bytes()
    context.write_bytes(raw + b" " * (16385 - len(raw)))
    with pytest.raises(ValueError, match="16384"):
        start.context()


def test_generated_or_missing_operator_message_is_not_helper_consent(fixture):
    _, _, b, channel, _ = fixture
    (channel / "operator-message.json").unlink()
    with pytest.raises(OSError):
        start.request(b, "latest", "start", wait=0)
    with pytest.raises(ValueError):
        start.request(b, "approved", "start", wait=0)
    assert not list(channel.glob("request-*"))
