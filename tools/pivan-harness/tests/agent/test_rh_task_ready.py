import importlib.util
from concurrent.futures import ThreadPoolExecutor
import time
import json
import os
from pathlib import Path
import sys
import subprocess
import pytest

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"
sys.path.insert(0, str(AGENT))
spec = importlib.util.spec_from_file_location("task_ready", AGENT / "rh-task-ready.py")
ready = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ready)


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "fixtures"))
from task_ready_fixture import finalize


@pytest.fixture
def ticket(tmp_path):
    return finalize(tmp_path / "epics/E0005-test/T0951-ready")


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


@pytest.mark.parametrize("before,after", [
    ("finalized", "creating"), ("🟡 Not started", "🔵 Proposed"),
    ("🟡 Not started", "❌ Cancelled"), ("🟡 Not started", "✅ Done"),
])
def test_active_creation_and_explicit_lifecycle_disposition_remain_excluded(ticket, tmp_path, before, after):
    path = ticket / "checklist.md"
    path.write_text(path.read_text().replace(before, after))
    with pytest.raises(ValueError):
        ready.verify(ticket, tmp_path)


@pytest.mark.parametrize("status", ["🔴 Blocked", "🟡 In progress"])
def test_unfinished_engineering_state_is_not_a_ready_veto(ticket, tmp_path, status):
    checklist = ticket / "checklist.md"
    checklist.write_text(checklist.read_text().replace("🟡 Not started", status))
    if status == "🔴 Blocked":
        checklist.write_text(checklist.read_text().replace("## Status: 🔴 Blocked", "## Status: 🔴 Blocked\nBlocked by: E0005/T0001 — delivery approval pending"))
    sync = ready.load("sync-progress")
    parsed, _, percent = sync.parse_checklist(checklist)
    (ticket.parent / "INDEX.md").write_text(sync.format_task_index_row(ticket, "T0951", sync.make_progress_bar(percent), parsed) + "\n")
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


@pytest.mark.parametrize("name", ["checklist.md", "kanban.json"])
@pytest.mark.parametrize("shape", ["fifo", "symlink", "directory", "oversized"])
def test_consumed_artifacts_fail_closed_without_blocking(ticket, tmp_path, name, shape):
    path = ticket / name
    path.unlink(missing_ok=True)
    if shape == "fifo":
        os.mkfifo(path)
    elif shape == "symlink":
        path.symlink_to(ticket / "plan.md")
    elif shape == "directory":
        path.mkdir()
    else:
        path.write_bytes(b"x" * (1024 * 1024 + 1))
    with pytest.raises(ValueError, match="unsafe"):
        ready.verify(ticket, tmp_path)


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
    with pytest.raises(ValueError, match="manual Kanban"):
        ready.handoff(ticket)


def test_concurrent_submission_syncs_creator_artifacts_only_once(ticket, tmp_path, monkeypatch):
    channel = tmp_path / "channel"
    channel.mkdir()
    event = "b" * 40
    for name, value in {
        "context.json": {"origin": "test", "workspaceRoot": str(tmp_path)},
        "ready-capability.json": {"taskReady": 1, "enabled": True},
        "receipt-1.json": {"taskPath": str(ticket.relative_to(tmp_path)), "origin": "test", "eventId": event},
        f"outcome-{event}.json": {"status": "started"},
    }.items():
        (channel / name).write_text(json.dumps(value))
    monkeypatch.setenv("PIVAN_TASK_CREATED_CHANNEL", str(channel))
    calls = []
    def sync(*args, **kwargs):
        calls.append(args)
        time.sleep(0.05)
    monkeypatch.setattr(ready.subprocess, "run", sync)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(ready.handoff, [ticket, ticket]))
    assert results == [{"status": "started"}, {"status": "started"}]
    assert len(calls) == 1
    request = json.loads((channel / f"ready-{event}.json").read_text())
    assert request["digest"] == ready.verify(ticket, tmp_path)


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
    monkeypatch.setattr(ready.subprocess, "run", forbidden)
    assert ready.handoff(ticket) == {"status": "started"}


@pytest.fixture
def origin(ticket, tmp_path, monkeypatch):
    channel = tmp_path / "channel"
    channel.mkdir()
    event = "a" * 40
    for name, value in {
        "context.json": {"origin": "test", "workspaceRoot": str(tmp_path)},
        "ready-capability.json": {"taskReady": 1, "enabled": True},
        "receipt-1.json": {"taskPath": str(ticket.relative_to(tmp_path)), "origin": "test", "eventId": event},
    }.items():
        (channel / name).write_text(json.dumps(value))
    monkeypatch.setenv("PIVAN_TASK_CREATED_CHANNEL", str(channel))
    return ticket, channel, event


@pytest.mark.parametrize("status", [None, "claimed", "launching", "unknown", "started", "rejected", "skipped"])
def test_native_outcome_is_not_inflated(origin, monkeypatch, status):
    task, channel, event = origin
    (channel / f"ready-{event}.json").write_text("{}")
    if status:
        (channel / f"outcome-{event}.json").write_text(json.dumps({"status": status, "message": "native outcome"}))
    ticks = iter([0, 0, 16])
    monkeypatch.setattr(ready.time, "monotonic", lambda: next(ticks))
    monkeypatch.setattr(ready.time, "sleep", lambda _: None)
    result = ready.handoff(task)
    if status in {None, "claimed"}:
        assert result["status"] == "unknown" and "Do not retry" in result["message"]
    else:
        assert result == {"status": status, "message": "native outcome"}


@pytest.mark.parametrize("error", [subprocess.CalledProcessError(1, "MARKER-SECRET", stderr="MARKER-SECRET"), subprocess.TimeoutExpired("MARKER-SECRET", 30)])
def test_sync_failure_is_safe_and_never_submits(origin, monkeypatch, error):
    task, channel, event = origin
    def fail(*args, **kwargs):
        raise error
    monkeypatch.setattr(ready.subprocess, "run", fail)
    with pytest.raises(ready.Refusal) as caught:
        ready.handoff(task)
    result = ready.rejection(caught.value)
    assert result["reason"] == "sync-failed"
    assert "MARKER-SECRET" not in json.dumps(result)
    assert not (channel / f"ready-{event}.json").exists()


def test_sync_cannot_change_bound_target_before_request(origin, monkeypatch):
    task, channel, event = origin
    checks = []

    def target(*args):
        checks.append(1)
        return ("changed" if len(checks) == 3 else "original", [])

    monkeypatch.setattr(ready, "verified_target", target)
    monkeypatch.setattr(ready.subprocess, "run", lambda *args, **kwargs: None)
    with pytest.raises(ready.Refusal) as caught:
        ready.handoff(task)
    assert caught.value.reason == "target-rejected"
    assert not (channel / f"ready-{event}.json").exists()


def test_verify_only_cli_keeps_safe_target_classification(ticket, tmp_path):
    (ticket / "checklist.md").write_bytes(b"\xffMARKER-SECRET")
    result = subprocess.run([sys.executable, str(AGENT / "rh-task-ready.py"), str(ticket), "--verify-only", str(tmp_path)], capture_output=True, text=True, timeout=10)
    assert result.returncode == 1
    assert json.loads(result.stdout)["reason"] == "target-rejected"
    assert "MARKER-SECRET" not in result.stdout + result.stderr
    assert result.stderr == ""


def test_malformed_outcome_is_safe_not_started(origin):
    task, channel, event = origin
    (channel / f"ready-{event}.json").write_text("{}")
    (channel / f"outcome-{event}.json").write_text('{"MARKER-SECRET":')
    with pytest.raises(ready.Refusal) as caught:
        ready.handoff(task)
    result = ready.rejection(caught.value)
    assert result["reason"] == "handoff-unavailable" and result["status"] == "rejected"
    assert "MARKER-SECRET" not in json.dumps(result)
