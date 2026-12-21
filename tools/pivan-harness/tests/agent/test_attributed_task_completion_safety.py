import fcntl
import json
import os
import shutil

import pytest
from test_attributed_task_completion import completion_task, public_finalize, snapshot
from test_rh_task_finalize import mod


def test_concurrent_writer_refuses_without_touching_bytes(completion_task, tmp_path):
    import git_mutation_lock as locks
    from harness_kit import lock_clock_env, lock_clock_waits
    clock = tmp_path / "lock-clock"
    workspace, task = completion_task
    before = snapshot(task)
    fd = os.open(task, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        result = public_finalize(workspace, task, "--close-authorized", env=lock_clock_env(clock))
    finally:
        os.close(fd)
    assert result.returncode != 0
    assert lock_clock_waits(clock) == [locks.COMMAND]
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


@pytest.mark.parametrize("change", ["metadata", "checklist", "lock", "directory"])
def test_bookkeeping_stale_snapshot_refuses_before_invalidation(completion_task, monkeypatch, change):
    import kanban_writer as transition
    from kanban_transition_rules import TransitionRefusal, TransitionRequest

    workspace, task = completion_task
    closed = public_finalize(workspace, task, "--close-authorized")
    assert closed.returncode == 0, closed.stdout + closed.stderr
    state = workspace / "scratch.noindex/.pivan-maintenance"
    state.mkdir(parents=True, exist_ok=True)
    generation = state / "E9999-T0999-generation.json"
    generation.write_text('{"token":"original"}')
    generation_before = (generation.read_bytes(), generation.stat().st_ino, generation.stat().st_mtime_ns)
    read = transition.read_metadata
    concurrent = None
    def race(path, **kwargs):
        nonlocal concurrent
        metadata = read(path, **kwargs)
        if change == "directory":
            moved = task.with_name("T0999-original")
            task.rename(moved)
            shutil.copytree(moved, task)
        elif change == "metadata":
            raw = json.loads(path.read_text())
            raw["handoffNextAction"] = "Concurrent observation"
            path.write_text(json.dumps(raw))
        elif change == "checklist":
            (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        else:
            (task / ".lock").write_text('{"owner":"competing-owner"}')
        concurrent = snapshot(task)
        return metadata
    monkeypatch.setattr(transition, "read_metadata", race)
    request = TransitionRequest("Descriptive only.", "No overwrite.", "2026-06-24T10:05:00Z", bookkeeping=True)
    with pytest.raises(TransitionRefusal):
        transition.transition_task(task, request, selected_workspace=str(workspace), emit_update=lambda *_: None)
    assert snapshot(task) == concurrent
    assert (generation.read_bytes(), generation.stat().st_ino, generation.stat().st_mtime_ns) == generation_before


@pytest.mark.parametrize("redirect", ["kanban.json", "checklist.md", "task"])
def test_done_bookkeeping_rejects_redirected_components(completion_task, redirect):
    from harness_kit import HARNESS_ROOT, cli
    workspace, task = completion_task
    result = public_finalize(workspace, task, "--close-authorized")
    assert result.returncode == 0, result.stdout + result.stderr
    if redirect == "task":
        moved = task.with_name("T0999-original")
        task.rename(moved)
        task.symlink_to(moved, target_is_directory=True)
        protected = moved
    else:
        path = task / redirect
        moved = workspace / ("original-" + redirect)
        path.rename(moved)
        path.symlink_to(moved)
        protected = task
    before = snapshot(protected)
    original = moved.read_bytes() if moved.is_file() else None
    result = cli(HARNESS_ROOT / "cli.py", "--workspace", workspace, "kanban-transition", task,
                 "--bookkeeping", "--next-action", "No redirect.", "--evidence", "Refuse.", timeout=30)
    assert result.returncode != 0
    assert snapshot(protected) == before
    if original is not None:
        assert moved.read_bytes() == original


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
    identity = task.stat()

    def fail_directory(fd):
        actual = mod.task_completion.os.fstat(fd)
        if (actual.st_dev, actual.st_ino) == (identity.st_dev, identity.st_ino):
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
    assert capability["nextAction"] == "caller-supplied"
    dry = public_finalize(workspace, task, "--close-authorized", "--dry-run", "--next-action", "No action.")
    assert dry.returncode == 0 and "Lifecycle persisted: no" in dry.stdout
    assert snapshot(task) == before
    assert not list(task.rglob("*completion.json"))


@pytest.mark.parametrize("args,no_kanban,code,diagnostic", [
    (["--next-action", "No action."], False, 2, "--close-authorized"),
    (["--close-authorized", "--next-action", "No action."], True, 3, "requires a task with kanban.json"),
    (["--close-authorized", "--next-action", ""], False, 3, "must not be empty or whitespace-only"),
    (["--close-authorized", "--next-action", " \t\n", "--dry-run"], False, 3, "must not be empty or whitespace-only"),
    (["--close-authorized", "--next-action", "No action.", "--resolve-closure"], False, 3, "cannot be used with --resolve-closure"),
])
def test_public_next_action_refusal_preserves_lifecycle(completion_task, args, no_kanban, code, diagnostic):
    workspace, task = completion_task
    if no_kanban:
        (task / "kanban.json").unlink()
    before = snapshot(task)
    result = public_finalize(workspace, task, *args)
    assert result.returncode == code, result.stdout + result.stderr
    assert diagnostic in result.stdout
    assert "Lifecycle written this invocation: no" in result.stdout
    assert snapshot(task) == before


def test_operator_wording(completion_task):
    workspace, task = completion_task
    fd = os.open(task, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        result = public_finalize(workspace, task, "--close-authorized")
    finally:
        os.close(fd)
    assert result.returncode != 0
    assert "Task folder is busy" in result.stdout
