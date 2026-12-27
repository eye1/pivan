from contextlib import contextmanager
import json
import os
import subprocess

import pytest
import task_ready as ready
from harness_kit import build_task, build_workspace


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
