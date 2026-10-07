"""Race-controlled S1 negative controls: exact target, writer and partial effects."""
import fcntl
import json
import os
import shutil

import pytest
from test_attributed_task_completion import completion_task, public_finalize, snapshot
from test_rh_task_finalize import mod


def test_concurrent_writer_refuses_without_touching_bytes(completion_task):
    workspace, task = completion_task
    before = snapshot(task)
    fd = os.open(task, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        result = public_finalize(workspace, task, "--close-authorized")
    finally:
        os.close(fd)
    assert result.returncode != 0
    assert "writer is busy" in result.stdout
    assert snapshot(task) == before


@pytest.mark.parametrize("change", ["metadata", "lock", "directory"])
def test_racing_change_before_persistence_is_not_overwritten(completion_task, monkeypatch, change):
    _, task = completion_task
    checklist = (task / "checklist.md").read_bytes()
    verify = mod.verify_checklist
    concurrent = None

    def race(ctx, result):
        nonlocal concurrent
        accepted = verify(ctx, result)
        if change == "directory":
            moved = task.with_name("T0999-original")
            task.rename(moved)
            shutil.copytree(moved, task)
        elif change == "metadata":
            path = task / "kanban.json"
            raw = json.loads(path.read_text())
            raw["handoffNextAction"] = "Concurrent owner update"
            path.write_text(json.dumps(raw))
        else:
            (task / ".lock").write_text('{"owner":"new-owner"}')
        concurrent = snapshot(task)
        return accepted

    monkeypatch.setattr(mod, "verify_checklist", race)
    result = mod.finalize(mod.resolve_context(task), close_authorized=True, current_owner="tester")
    assert result.outcome == "failed" and not result.lifecycle_persisted
    assert snapshot(task) == concurrent
    assert (task / "checklist.md").read_bytes() == checklist


def test_race_after_lifecycle_write_is_reported_as_partial(completion_task, monkeypatch):
    _, task = completion_task
    write = mod.set_checklist_done
    concurrent = None

    def race(path, **kwargs):
        nonlocal concurrent
        changed = write(path, **kwargs)
        target = task / "kanban.json"
        raw = json.loads(target.read_text())
        raw["handoffEvidence"] = "Concurrent monitoring observation"
        target.write_text(json.dumps(raw))
        concurrent = target.read_bytes()
        return changed

    monkeypatch.setattr(mod, "set_checklist_done", race)
    result = mod.finalize(mod.resolve_context(task), close_authorized=True, current_owner="tester")
    assert result.outcome == "finalized-partial" and result.lifecycle_persisted
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    assert (task / "kanban.json").read_bytes() == concurrent
    assert (task / ".lock").exists()


def test_directory_fsync_failure_reports_applied_lifecycle_not_no_effect(completion_task, monkeypatch):
    _, task = completion_task
    sync = mod.task_completion.os.fsync
    calls = 0

    def fail_directory(fd):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise OSError("injected directory durability failure")
        return sync(fd)

    monkeypatch.setattr(mod.task_completion.os, "fsync", fail_directory)
    before = (task / "kanban.json").read_bytes()
    result = mod.finalize(mod.resolve_context(task), close_authorized=True, current_owner="tester")
    assert result.outcome == "finalized-partial" and result.lifecycle_persisted
    assert any("directory durability confirmation failed" in item for item in result.blockers)
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    assert (task / "kanban.json").read_bytes() == before
    assert (task / ".lock").exists()


def test_capability_and_dry_run_do_not_create_completion_or_follow_on_requests(completion_task):
    workspace, task = completion_task
    before = snapshot(task)
    result = public_finalize(workspace, task, "--capabilities")
    assert result.returncode == 0
    capability = json.loads(result.stdout)
    assert capability["protocol"] == "pivan-task-completion"
    assert capability["evidenceAdmission"] is False
    assert capability["workerOutcomeMutation"] is False
    dry = public_finalize(workspace, task, "--close-authorized", "--dry-run")
    assert dry.returncode == 0 and "Lifecycle persisted: no" in dry.stdout
    assert snapshot(task) == before
    assert not list(task.rglob("*completion.json"))
