import json

import pytest
import task_start as start
from harness_kit import (
    add_metadata_history, build_task, build_workspace, scheduler_record, write_kanban, write_raw,
)
from task_start_policy import SelectionCapabilityUnavailable


@pytest.fixture
def fixture(tmp_path, monkeypatch):
    root = tmp_path.resolve()
    epic = build_workspace(root, "E9999-fixture")
    a = epic / "T0999-fixture"
    scheduler = scheduler_record(runState="running", runId="run-1", piSessionPath="/session/a.jsonl", taskPath=str(a))
    build_task(a, status="🟡 In progress", lock_owner="tester", metadata={"scheduler": scheduler})
    b = build_task(epic / "T0002-next")
    channel = root / "channel"
    channel.mkdir()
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


def test_coordinator_request_reads_native_grant_and_binds_an_exact_chain(fixture, monkeypatch):
    root, a, b, channel, binding = fixture
    inbox = channel / "session-watch-v1"
    monkeypatch.setattr(start, "watch_inbox", lambda: inbox)
    bind = channel / "start-context.json"
    assert start.delegated_request(a, "approve-chain", wait=0) is None
    bind.write_text(json.dumps({**binding, "coordinatorStart": 1}))
    monkeypatch.setattr(start, "watch_request", lambda *a, **k: {"status": "ok", "enabled": False})
    assert start.delegated_request(a, "approve-chain", wait=0) is None
    assert not list(channel.glob("request-*"))
    grant = "a" * 32
    monkeypatch.setattr(start, "watch_request", lambda *a, **k: {"status": "ok", "enabled": True, "grantId": grant})
    metadata = json.loads((a / "kanban.json").read_text())
    metadata["successor"] = b.relative_to(root).as_posix()
    write_kanban(a, metadata)
    first = start.delegated_request(a, "revoke", wait=0)
    body = json.loads((channel / f"request-{first['requestId']}.json").read_text())
    assert body["coordinatorGrantId"] == grant and "operatorMessageId" not in body
    assert [node["taskPath"] for node in body["snapshot"]] == [str(a), str(b)]
    again = start.delegated_request(a, "revoke", wait=0)
    assert again["requestId"] != first["requestId"]


def test_start_subscription_opt_out_changes_the_immutable_request(fixture):
    _, _, target, channel, _ = fixture
    capability = channel / "session-watch-v1" / "capability.json"
    capability.parent.mkdir()
    capability.write_text('{"taskSessionWatch":1}')
    opt_out = start.request(target, "latest", "start", wait=0, no_subscribe=True)
    default = start.request(target, "latest", "start", wait=0)
    assert opt_out["requestId"] != default["requestId"]
    body = json.loads((channel / f"request-{opt_out['requestId']}.json").read_text())
    assert body["noSubscribe"] is True
    body = json.loads((channel / f"request-{default['requestId']}.json").read_text())
    assert "noSubscribe" not in body


@pytest.mark.parametrize("selection", [
    {"model": {"provider": "openai", "id": "family/model+v1"}},
    {"thinkingLevel": "high"},
    {"model": {"provider": "openai", "id": "family/model"}, "thinkingLevel": "max"},
])
def test_selection_is_bound_and_requires_native_capability(fixture, selection):
    _, _, target, channel, binding = fixture
    with pytest.raises(SelectionCapabilityUnavailable):
        start.request(target, "latest", "start", wait=0, selection=selection)
    assert not list(channel.glob("request-*"))
    binding["startSelection"] = 1
    (channel / "start-context.json").write_text(json.dumps(binding))
    result = start.request(target, "latest", "start", wait=0, selection=selection)
    payload = json.loads((channel / f"request-{result['requestId']}.json").read_text())
    assert payload["selection"] == selection
    default = start.request(target, "latest", "start", wait=0)
    assert default["requestId"] != result["requestId"]
    assert "selection" not in json.loads((channel / f"request-{default['requestId']}.json").read_text())


def test_approval_snapshot_and_cycle_rejection(fixture):
    root, a, b, channel, _ = fixture
    metadata = json.loads((a / "kanban.json").read_text())
    metadata["successor"] = b.relative_to(root).as_posix()
    write_kanban(a, metadata)
    result = start.request(a, "latest", "approve-chain", wait=0)
    request = json.loads((channel / f"request-{result['requestId']}.json").read_text())
    assert len(request["snapshot"]) == 2
    assert request["snapshot"][0]["successor"] == str(b)
    metadata = json.loads((b / "kanban.json").read_text())
    metadata["successor"] = a.relative_to(root).as_posix()
    write_kanban(b, metadata)
    with pytest.raises(ValueError, match="cyclic"):
        start.snapshot(a, root)


@pytest.mark.parametrize("minimum_bytes", [20611, 22888, 270000])
def test_metadata_history_snapshot_and_completion(fixture, minimum_bytes):
    root, task, _, channel, binding = fixture
    metadata = add_metadata_history(task, minimum_bytes=minimum_bytes)
    assert start.snapshot(task, root)[0]["taskPath"] == str(task)
    metadata.update(currentLane="Done", substate="Complete")
    metadata["scheduler"]["runState"] = "failed"
    write_raw(task / "kanban.json", json.dumps(metadata))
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
    metadata["scheduler"]["runState"] = "succeeded"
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
