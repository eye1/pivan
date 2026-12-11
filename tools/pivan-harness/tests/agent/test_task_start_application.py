import json
import os

import pytest
import task_ready
import task_start as start
from task_ready_policy import Refusal, rejection
from task_start_policy import SelectionCapabilityUnavailable
from test_rh_task_finalize import mod as finalizer, make_workspace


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
    assert not list(channel.glob("request-*"))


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


@pytest.mark.parametrize("case,reason,stage", [
    ("no-channel", "origin-channel-missing", "origin"),
    ("missing-context", "origin-channel-unavailable", "origin"),
    ("unavailable-channel", "origin-channel-unavailable", "origin"),
    ("malformed-context", "origin-channel-unavailable", "origin"),
    ("missing-capability", "capability-unavailable", "capability"),
    ("unsupported", "capability-unsupported", "capability"),
    ("boolean-version", "capability-unsupported", "capability"),
    ("malformed-capability", "capability-unavailable", "capability"),
    ("disabled", "autostart-disabled", "capability"),
    ("no-receipt", "publication-missing", "publication"),
    ("foreign-receipt", "publication-missing", "publication"),
    ("ambiguous", "publication-ambiguous", "publication"),
    ("invalid-event", "publication-invalid", "publication"),
    ("malformed-receipt", "publication-invalid", "publication"),
    ("locked", "target-rejected", "target"),
    ("unsafe-checklist", "target-rejected", "target"),
    ("missing-target", "target-rejected", "target"),
    ("foreign-target", "target-rejected", "target"),
    ("alias", "target-rejected", "target"),
])
def test_guided_refusals_are_classified_private_and_nonmutating(tmp_path, monkeypatch, case, reason, stage):
    from fixtures.task_ready_fixture import finalize
    task = finalize(tmp_path / "epics/E0005-test/T0951-ready")
    channel = tmp_path / "private-MARKER-SECRET"
    channel.mkdir()
    context = {"origin": "MARKER-SECRET", "workspaceRoot": str(tmp_path)}
    capability = {"taskReady": 1, "enabled": True}
    receipt = {"origin": context["origin"], "taskPath": str(task.relative_to(tmp_path)), "eventId": "b" * 40}
    (channel / "context.json").write_text(json.dumps(context))
    (channel / "ready-capability.json").write_text(json.dumps(capability))
    (channel / "receipt-1.json").write_text(json.dumps(receipt))
    env = {**os.environ, "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
    if case == "no-channel":
        env.pop("PIVAN_TASK_CREATED_CHANNEL")
    elif case == "unavailable-channel":
        env["PIVAN_TASK_CREATED_CHANNEL"] = str(channel / "missing-MARKER-SECRET")
    elif case == "missing-context":
        (channel / "context.json").unlink()
    elif case == "malformed-context":
        (channel / "context.json").write_text('{"MARKER-SECRET":')
    elif case == "missing-capability":
        (channel / "ready-capability.json").unlink()
    elif case == "boolean-version":
        (channel / "ready-capability.json").write_text(json.dumps({"taskReady": True, "enabled": True}))
    elif case == "malformed-capability":
        (channel / "ready-capability.json").write_text('["MARKER-SECRET"]')
    elif case in {"unsupported", "disabled"}:
        (channel / "ready-capability.json").write_text(json.dumps({"taskReady": 2 if case == "unsupported" else 1, "enabled": case != "disabled"}))
    elif case == "no-receipt":
        (channel / "receipt-1.json").unlink()
    elif case == "foreign-receipt":
        receipt["origin"] = "foreign-MARKER-SECRET"
        (channel / "receipt-1.json").write_text(json.dumps(receipt))
    elif case == "ambiguous":
        (channel / "receipt-2.json").write_text(json.dumps(receipt))
    elif case == "invalid-event":
        receipt["eventId"] = "MARKER-SECRET"
        (channel / "receipt-1.json").write_text(json.dumps(receipt))
    elif case == "malformed-receipt":
        (channel / "receipt-1.json").write_text('["MARKER-SECRET"]')
    elif case == "locked":
        (task / ".lock").touch()
    elif case == "unsafe-checklist":
        (task / "checklist.md").unlink()
        (task / "checklist.md").symlink_to(task / "plan.md")
    elif case == "missing-target":
        task = task.with_name("T0952-missing")
    elif case == "foreign-target":
        task = tmp_path.parent
    elif case == "alias":
        alias = task.with_name("T0952-alias")
        alias.symlink_to(task, target_is_directory=True)
        task = alias
    before = {str(p.relative_to(tmp_path)): p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}
    if "PIVAN_TASK_CREATED_CHANNEL" in env:
        monkeypatch.setenv("PIVAN_TASK_CREATED_CHANNEL", env["PIVAN_TASK_CREATED_CHANNEL"])
    else:
        monkeypatch.delenv("PIVAN_TASK_CREATED_CHANNEL", raising=False)
    with pytest.raises(Refusal) as refused:
        task_ready.handoff(task)
    payload = rejection(refused.value)
    assert payload["status"] == "rejected"
    assert payload["reason"] == reason and payload["stage"] == stage
    assert payload["recovery"] and ("Kanban" in payload["message"] or "upgrade" in payload["message"])
    assert "MARKER-SECRET" not in json.dumps(payload)
    assert {str(p.relative_to(tmp_path)): p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()} == before


def test_generated_or_missing_operator_message_is_not_helper_consent(fixture):
    _, _, b, channel, _ = fixture
    (channel / "operator-message.json").unlink()
    with pytest.raises(OSError):
        start.request(b, "latest", "start", wait=0)
    with pytest.raises(ValueError):
        start.request(b, "approved", "start", wait=0)
    assert not list(channel.glob("request-*"))
