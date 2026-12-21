from contextlib import contextmanager
import json
import os
import subprocess

import pytest
import task_ready as ready
from harness_kit import build_task, build_workspace, channel as origin_channel, ready_capability
from task_ready_policy import rejection


@pytest.fixture
def ticket(tmp_path):
    return build_task(build_workspace(tmp_path, "E0005-test") / "T0951-ready")


def test_digest_binds_directory_not_editorial_bytes(ticket, tmp_path):
    first = ready.verify(ticket, tmp_path)
    assert len(first) == 64
    for name in ("checklist.md", "plan.md", "trace.md", "tech-spec.md"):
        (ticket / name).write_text("Incomplete packet; explicit targeted repair requested.\n")
    (ticket.parent / "INDEX.md").write_text("stale")
    assert ready.verify(ticket, tmp_path) == first
    old = ticket.with_name("T0952-retained")
    ticket.rename(old)
    ticket.mkdir()
    (ticket / "checklist.md").write_text("")
    assert ready.verify(ticket, tmp_path) != first


@pytest.mark.parametrize("name", ["plan.md", "trace.md", "tech-spec.md", "../INDEX.md"])
@pytest.mark.parametrize("shape", ["absent", "empty", "fifo", "symlink"])
def test_unused_artifacts_do_not_become_launch_inputs(ticket, tmp_path, name, shape):
    first = ready.verify(ticket, tmp_path)
    path = ticket / name
    path.unlink(missing_ok=True)
    if shape == "empty":
        path.touch()
    elif shape == "fifo":
        os.mkfifo(path)
    elif shape == "symlink":
        path.symlink_to(tmp_path / "missing")
    assert ready.verify(ticket, tmp_path) == first


def test_missing_finalization_spec_navigation_and_checklist_style_are_advisory(ticket, tmp_path):
    (ticket / "checklist.md").write_text("## Status: 🔴 Blocked\nBlocked by: E0005/T0001 — approval pending\n[repair](missing.md)\nTechnical specification: required\n- [ ]\n")
    before = {p: p.read_bytes() for p in ticket.iterdir() if p.is_file()}
    assert len(ready.verify(ticket, tmp_path)) == 64
    assert {p: p.read_bytes() for p in before} == before


@pytest.mark.parametrize("status", ["🔴 Blocked", "🟡 In progress"])
def test_unfinished_engineering_state_is_not_a_ready_veto(tmp_path, status):
    blockers = ("E0005/T0001 — delivery approval pending",) if status == "🔴 Blocked" else ()
    epic = build_workspace(tmp_path, "E0005-test")
    ticket = build_task(epic / "T0951-ready", status=status, blocked_by=blockers)
    before = {p: p.read_bytes() for p in ticket.iterdir() if p.is_file()}
    assert len(ready.verify(ticket, tmp_path)) == 64
    assert {p: p.read_bytes() for p in before} == before


def test_rejects_foreign_symlink_and_locked_but_not_unsynced(ticket, tmp_path):
    with pytest.raises(ValueError):
        ready.verify(ticket, tmp_path / "epics/E0005-test")
    lock = ticket / ".lock"
    lock.touch()
    with pytest.raises(ValueError, match="locked"):
        ready.verify(ticket, tmp_path)
    lock.unlink()
    (ticket.parent / "INDEX.md").write_text("stale")
    assert len(ready.verify(ticket, tmp_path)) == 64
    alias = tmp_path / "alias"
    alias.symlink_to(ticket, target_is_directory=True)
    with pytest.raises(ValueError, match="canonical"):
        ready.verify(alias, tmp_path)


@pytest.mark.parametrize("metadata", [{"schemaVersion": 2}, {"schemaVersion": True}, {}, [], "malformed"])
def test_unsupported_consumed_metadata_refuses_without_mutation(ticket, tmp_path, metadata):
    path = ticket / "kanban.json"
    path.write_text(metadata if metadata == "malformed" else json.dumps(metadata))
    before = path.read_bytes()
    with pytest.raises(ValueError):
        ready.verify(ticket, tmp_path)
    assert path.read_bytes() == before


def test_supported_metadata_is_not_an_engineering_quality_gate(ticket, tmp_path):
    path = ticket / "kanban.json"
    path.write_text(json.dumps({"schemaVersion": 1, "guardrails": [{"status": "failed"}]}))
    before = path.read_bytes()
    assert len(ready.verify(ticket, tmp_path)) == 64
    assert path.read_bytes() == before


def test_no_channel_never_starts(ticket, monkeypatch):
    monkeypatch.delenv("PIVAN_TASK_CREATED_CHANNEL", raising=False)
    with pytest.raises(ready.Refusal) as caught:
        ready.handoff(ticket)
    assert caught.value.reason == "origin-channel-missing"


def test_replay_reads_outcome_without_reverify_or_republishing(ticket, tmp_path, monkeypatch):
    channel = tmp_path / "channel"
    channel.mkdir()
    event = "a" * 40
    for name, value in {
        "context.json": {"origin": "test", "workspaceRoot": str(tmp_path)},
        "ready-capability.json": {"taskReady": 1, "enabled": True},
        "receipt-1.json": {"taskPath": str(ticket.relative_to(tmp_path)), "origin": "test", "eventId": event},
        f"ready-{event}.json": {},
        f"outcome-{event}.json": {"status": "started"},
    }.items():
        (channel / name).write_text(json.dumps(value))
    monkeypatch.setenv("PIVAN_TASK_CREATED_CHANNEL", str(channel))
    (ticket / "checklist.md").write_text("already being implemented")
    def forbidden(*args, **kwargs):
        pytest.fail("Replay must not sync or verify handed-off task state")
    monkeypatch.setattr(ready, "verify", forbidden)
    monkeypatch.setattr(ready, "sync_creator_progress", forbidden)
    assert ready.handoff(ticket) == {"status": "started"}


@pytest.fixture
def origin(ticket, tmp_path, monkeypatch):
    channel = origin_channel(tmp_path, tmp_path, "test")
    ready_capability(channel)
    event = "a" * 40
    (channel / "receipt-1.json").write_text(json.dumps({
        "taskPath": str(ticket.relative_to(tmp_path)), "origin": "test", "eventId": event,
    }))
    monkeypatch.setenv("PIVAN_TASK_CREATED_CHANNEL", str(channel))
    return ticket, channel, event


@pytest.mark.parametrize("status", [None, "claimed", "launching", "unknown", "started", "rejected", "skipped"])
def test_native_outcome_is_not_inflated(origin, monkeypatch, status):
    task, channel, event = origin
    request = channel / f"ready-{event}.json"
    request.write_text("{}")
    outcome = channel / f"outcome-{event}.json"
    if status:
        outcome.write_text(json.dumps({"status": status, "message": "native outcome"}))
    before = {path.name: path.read_bytes() for path in channel.iterdir()}
    ticks = iter([0, 0, 16])
    monkeypatch.setattr(ready.time, "monotonic", lambda: next(ticks))
    monkeypatch.setattr(ready.time, "sleep", lambda _: None)
    result = ready.handoff(task)
    if status in {None, "claimed"}:
        assert result["status"] == "unknown"
    else:
        assert result == json.loads(outcome.read_text())
    assert {path.name: path.read_bytes() for path in channel.iterdir()} == before


def test_operator_wording(origin, monkeypatch):
    task, channel, event = origin
    (channel / f"ready-{event}.json").write_text("{}")
    ticks = iter([0, 0, 16])
    monkeypatch.setattr(ready.time, "monotonic", lambda: next(ticks))
    monkeypatch.setattr(ready.time, "sleep", lambda _: None)
    result = ready.handoff(task)
    assert result["status"] == "unknown"
    assert "Do not retry" in result["message"]


@pytest.mark.parametrize("error", [subprocess.CalledProcessError(1, "MARKER-SECRET", stderr="MARKER-SECRET"), subprocess.TimeoutExpired("MARKER-SECRET", 30)])
def test_sync_failure_is_safe_and_never_submits(origin, monkeypatch, error):
    task, channel, event = origin
    def fail(*args, **kwargs):
        raise error
    monkeypatch.setattr(ready, "sync_creator_progress", fail)
    with pytest.raises(ready.Refusal) as caught:
        ready.handoff(task)
    result = rejection(caught.value)
    assert result["reason"] == "sync-failed"
    assert "MARKER-SECRET" not in json.dumps(result)
    assert not (channel / f"ready-{event}.json").exists()


@pytest.mark.parametrize("changed", [False, True])
@pytest.mark.parametrize("on_idle", [False, True])
def test_verification_sync_publication_and_observation_order(origin, monkeypatch, changed, on_idle):
    task, channel, event = origin
    calls = []
    path = channel / f"ready-{event}.json"
    outcome = channel / f"outcome-{event}.json"
    real_read = ready.read_record

    @contextmanager
    def lock(lock_channel, *, idle):
        assert lock_channel == channel and idle == on_idle
        calls.append("lock")
        try:
            yield lambda: None
        finally:
            calls.append("unlock")

    def target(*args, idle):
        assert idle == on_idle
        after_sync = "sync" in calls
        calls.append("verify")
        return ("changed" if changed and after_sync else "original", [])

    def sync(_, __, digest):
        assert digest == "original"
        calls.append("sync")

    def publish(request, data, *, exclusive, before_publish):
        before_publish()
        assert request == path and exclusive
        assert json.loads(data) == {"schemaVersion": 1, "publicationId": event,
                                    "taskPath": task.relative_to(task.parents[2]).as_posix(),
                                    "digest": "original", "chainSnapshot": []}
        calls.append("publish")
        if not on_idle:
            outcome.write_text('{"status":"started"}')

    def read(record, reason):
        if record == outcome:
            calls.append("observe")
        return real_read(record, reason)

    monkeypatch.setattr(ready, "ready_producer_lock", lock)
    monkeypatch.setattr(ready, "verified_target", target)
    monkeypatch.setattr(ready, "sync_creator_progress", sync)
    monkeypatch.setattr(ready, "write_atomic", publish)
    monkeypatch.setattr(ready, "read_record", read)
    if on_idle:
        assert ready.produce_on_idle(channel, task, task.parents[2], "test", event) == {
            "status": "skipped" if changed else "retained",
        }
        tail = ["unlock"] if changed else ["publish", "unlock"]
        assert calls == ["verify", "lock", "verify", "sync", "verify", *tail]
    elif changed:
        with pytest.raises(ready.Refusal) as caught:
            ready.handoff(task)
        assert caught.value.reason == "target-rejected"
        assert calls == ["verify", "lock", "verify", "sync", "verify", "unlock"]
    else:
        assert ready.handoff(task) == {"status": "started"}
        assert calls == ["verify", "lock", "verify", "sync", "verify", "publish", "unlock", "observe"]


@pytest.mark.parametrize("case", ["creating", "dependent", "locked", "done", "unsupported", "opt-out", "foreign-origin", "foreign-event"])
def test_idle_producer_leaves_ineligible_or_unbound_receipts_untouched(origin, monkeypatch, case):
    task, channel, event = origin
    checklist = task / "checklist.md"
    if case in ("creating", "dependent", "done"):
        checklist.write_text({
            "creating": "**Task creation state:** creating\n",
            "dependent": "Blocked by: E0005/T0950 — predecessor unfinished\n",
            "done": "## Status: ✅ Done\n",
        }[case])
    elif case == "locked":
        (task / ".lock").touch()
    elif case == "unsupported":
        (task / "kanban.json").write_text('{"schemaVersion":2}')
    elif case == "opt-out":
        ready_capability(channel, enabled=False)
    def forbidden(*args):
        pytest.fail("No sync or producer lock is needed for an ineligible target")
    monkeypatch.setattr(ready, "sync_creator_progress", forbidden)
    monkeypatch.setattr(ready, "ready_producer_lock", forbidden)
    status = ready.produce_on_idle(channel, task, task.parents[2],
                                   "elsewhere" if case == "foreign-origin" else "test",
                                   "b" * 40 if case == "foreign-event" else event)
    assert status == {"status": "skipped" if case in {"creating", "dependent", "locked", "done", "unsupported"} else "unavailable"}
    assert not (channel / f"ready-{event}.json").exists()
    assert not (channel / f"outcome-{event}.json").exists()


@pytest.mark.parametrize('damage', ['lock', 'capability', 'receipt'])
def test_origin_change_during_sync_stops_publication(origin, monkeypatch, damage):
    task, channel, event = origin
    def change(*args):
        if damage == 'lock':
            lock = channel / 'ready-producer.lock'
            lock.rename(channel / 'original')
            lock.touch()
        elif damage == 'capability':
            ready_capability(channel, enabled=False)
        else:
            next(channel.glob('receipt-*.json')).unlink()
    monkeypatch.setattr(ready, 'sync_creator_progress', change)
    with pytest.raises(ready.Refusal) as failure:
        ready.produce(channel, task)
    assert failure.value.reason == {'lock': 'handoff-unavailable', 'capability': 'autostart-disabled',
                                    'receipt': 'publication-missing'}[damage]
    assert not (channel / f'ready-{event}.json').exists()


def test_malformed_outcome_is_safe_not_started(origin):
    task, channel, event = origin
    (channel / f"ready-{event}.json").write_text("{}")
    (channel / f"outcome-{event}.json").write_text('{"MARKER-SECRET":')
    with pytest.raises(ready.Refusal) as caught:
        ready.handoff(task)
    result = rejection(caught.value)
    assert result["reason"] == "handoff-unavailable" and result["status"] == "rejected"
    assert "MARKER-SECRET" not in json.dumps(result)
