import importlib.util
from concurrent.futures import ThreadPoolExecutor
import time
import json
import os
from pathlib import Path
import sys
import pytest

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"
sys.path.insert(0, str(AGENT))
spec = importlib.util.spec_from_file_location("task_ready", AGENT / "rh-task-ready.py")
ready = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ready)


def finalize(task):
    task.mkdir(parents=True, exist_ok=True)
    task_id = task.name.split("-", 1)[0]
    (task / "checklist.md").write_text(f"""# Task {task_id} — Ready fixture
← [epic](../INDEX.md)
→ [plan](plan.md) · [trace](trace.md)

## Status: 🟡 Not started
**Epic:** {task.parent.name}
**Progress:** □□□□□□□□□□ 0%
**Task creation state:** finalized
**Technical specification:** not applicable — isolated docs fixture

## 👉 What's left
- [ ] Verify the isolated fixture.

## Goal
Exercise verified background handoff without a provider or operator workspace mutation.
""")
    (task / "plan.md").write_text("← [checklist](checklist.md)\n\n# Plan\n\nProduce isolated evidence; no source or production changes.\n")
    (task / "trace.md").write_text("← [checklist](checklist.md)\n\n# Trace\n\nCreation complete; all creator writes end before handoff.\n")
    sync = ready.load("sync-progress")
    row = sync.format_task_index_row(task, task_id, sync.make_progress_bar(0), "🟡 Not started")
    index = task.parent / "INDEX.md"
    existing = index.read_text() if index.exists() else "# Index\n"
    if row not in existing:
        index.write_text(existing + "\n" + row + "\n")
    return task


@pytest.fixture
def ticket(tmp_path):
    return finalize(tmp_path / "epics/E0005-test/T0951-ready")


def test_finalized_digest_changes_with_artifact_bytes(ticket, tmp_path):
    first = ready.verify(ticket, tmp_path)
    assert len(first) == 64
    (ticket / "plan.md").write_text((ticket / "plan.md").read_text() + "\nChanged scope.\n")
    assert ready.verify(ticket, tmp_path) != first


@pytest.mark.parametrize("before,after", [
    ("finalized", "creating"), ("🟡 Not started", "🔵 Proposed"),
    ("🟡 Not started", "🔴 Blocked"), ("🟡 Not started", "✅ Done"),
    ("not applicable — isolated docs fixture", "required"),
    ("[plan](plan.md)", "[plan](missing.md)"),
])
def test_rejects_incomplete_or_ineligible(ticket, tmp_path, before, after):
    path = ticket / "checklist.md"
    path.write_text(path.read_text().replace(before, after))
    with pytest.raises(ValueError):
        ready.verify(ticket, tmp_path)


def test_rejects_foreign_symlink_locked_and_unsynced(ticket, tmp_path):
    with pytest.raises(ValueError):
        ready.verify(ticket, tmp_path / "epics/E0005-test")
    lock = ticket / ".lock"
    lock.touch()
    with pytest.raises(ValueError, match="locked"):
        ready.verify(ticket, tmp_path)
    lock.unlink()
    (ticket.parent / "INDEX.md").write_text("stale")
    with pytest.raises(ValueError, match="synchronized"):
        ready.verify(ticket, tmp_path)
    alias = tmp_path / "alias"
    alias.symlink_to(ticket, target_is_directory=True)
    with pytest.raises(ValueError, match="canonical"):
        ready.verify(alias, tmp_path)


@pytest.mark.parametrize("name", ["plan.md", "tech-spec.md", "kanban.json", "../INDEX.md"])
def test_non_regular_artifacts_fail_closed_without_reading(ticket, tmp_path, name):
    path = ticket / name
    path.unlink(missing_ok=True)
    os.mkfifo(path)
    with pytest.raises(ValueError, match="unsafe"):
        ready.verify(ticket, tmp_path)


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
    assert ready.handoff(ticket) == {"status": "started"}
