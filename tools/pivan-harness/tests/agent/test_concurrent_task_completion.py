from remote_ci_receipt_compat import RecordRefusal
import remote_ci_registration as registration
import task_completion
from copy import deepcopy
import json
from pathlib import Path
import threading

import pytest

from test_attributed_task_completion import completion_task, public_finalize
from test_rh_task_finalize import mod
from kanban_validation import run as run_validation


@pytest.fixture(autouse=True)
def isolated_channels(monkeypatch):
    for name in ("PIVAN_TASK_START_CHANNEL", "PIVAN_TASK_SUCCESSOR_CHANNEL"):
        monkeypatch.delenv(name, raising=False)


def metadata(task):
    return json.loads((task / "kanban.json").read_text())


def finish(task, **kwargs):
    return mod.finalize(mod.resolve_context(task), close_authorized=True,
                        current_owner="tester", **kwargs)


@pytest.mark.parametrize("already_done,next_action", [(False, None), (True, None), (False, "Nothing remains.")])
def test_observer_old_snapshot_survives_close_and_recovery(completion_task, already_done, next_action):
    _, task = completion_task
    if already_done:
        mod.set_checklist_closed(task / "checklist.md", actor="original", judgment="Original acceptance.")
    path = task / "kanban.json"
    starting = metadata(task)
    starting["scheduler"]["runState"] = "running"
    starting["ownerSession"] = "legacy-owner"
    path.write_text(json.dumps(starting))
    original = path.read_text()
    observed = json.loads(original)
    observed["remoteCi"] = {"activeRequests": [], "runHistory": [], "opaque": {"new": "observation"}}
    protected = deepcopy(observed)
    result = finish(task, next_action=next_action)
    assert result.outcome == "finalized", result.blockers
    registration.atomic_write_if_changed(path, original, observed, observation_only=True)
    saved = metadata(task)
    assert saved["remoteCi"] == protected["remoteCi"]
    for key in protected.keys() - {"remoteCi", "currentLane", "substate", "transitions", "handoffEvidence", "lastUpdated",
                                    "ownerSession", "scheduler", "historicalExecutionEvidence", "handoffNextAction"}:
        assert saved[key] == protected[key]
    assert saved["handoffNextAction"] == (next_action or starting["handoffNextAction"])
    assert saved["ownerSession"] is None
    assert saved["scheduler"] == {**starting["scheduler"], "runState": "idle"}
    assert saved["historicalExecutionEvidence"][-1]["value"] == starting["scheduler"]
    assert saved["currentLane"] == "Done" and saved["substate"] == "Complete"
    assert len(saved["transitions"]) == len(protected["transitions"]) + 1
    if already_done:
        assert "accepted by original" in saved["transitions"][-1]["evidence"]
        assert "accepted by tester" not in (task / "checklist.md").read_text()
    before = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
    repeated = finish(task, next_action=next_action)
    assert repeated.outcome == "finalized", repeated.blockers
    assert {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()} == before


@pytest.mark.parametrize("already_done", [False, True])
@pytest.mark.parametrize("boundary", ["after-checklist", "kanban-replace"])
def test_two_writer_commit_is_serialized_without_lost_observation(completion_task, monkeypatch, already_done, boundary):
    _, task = completion_task
    if already_done:
        mod.set_checklist_closed(task / "checklist.md", actor="original")
    path = task / "kanban.json"
    original = path.read_text()
    observed = json.loads(original)
    observed["remoteCi"] = {"activeRequests": [], "runHistory": [], "opaque": "fresh"}
    attempting = threading.Event()
    committed = threading.Event()
    failures = []
    def observer():
        attempting.set()
        try:
            registration.atomic_write_if_changed(path, original, observed, observation_only=True)
            committed.set()
        except BaseException as error:
            failures.append(error)
    worker = None
    def contend():
        nonlocal worker
        if worker is None:
            worker = threading.Thread(target=observer)
            worker.start()
            assert attempting.wait(5)
    if boundary == "after-checklist":
        write = mod.set_checklist_closed
        def race(path, **kwargs):
            changed = write(path, **kwargs)
            contend()
            return changed
        monkeypatch.setattr(mod, "set_checklist_closed", race)
    else:
        replace = mod.task_completion.os.replace
        def race(source, destination, **kwargs):
            if Path(destination) == path:
                contend()
            return replace(source, destination, **kwargs)
        monkeypatch.setattr(mod.task_completion.os, "replace", race)
    result = finish(task)
    worker.join(10)
    assert not worker.is_alive()
    assert not failures
    assert result.outcome == "finalized", result.blockers
    assert committed.is_set()
    saved = metadata(task)
    assert saved["remoteCi"] == observed["remoteCi"]
    assert saved["currentLane"] == "Done" and saved["substate"] == "Complete"
    assert saved["scheduler"] == observed["scheduler"]


@pytest.mark.parametrize("field", ["scheduler", "ownerSession", "handoffNextAction", "remoteCi", "transitions", "currentLane"])
def test_observer_does_not_rebase_control_or_lifecycle_conflicts(completion_task, field, monkeypatch):
    _, task = completion_task
    path = task / "kanban.json"
    original = path.read_text()
    observed = json.loads(original)
    observed["remoteCi"] = {"activeRequests": [], "runHistory": []}
    assert finish(task).outcome == "finalized"
    current = metadata(task)
    if field == "scheduler":
        current[field]["stopRequested"] = True
    elif field == "transitions":
        current[field].append({"toLane": "Coding", "at": "2026-10-28T20:00:00Z"})
    elif field == "remoteCi":
        current[field] = {"activeRequests": [], "runHistory": [], "control": "changed"}
    else:
        current[field] = "changed"
    path.write_text(json.dumps(current))
    before = path.read_bytes()
    monkeypatch.setattr(task_completion, "replace", lambda *_: pytest.fail("conflicting state reached writer"))
    with pytest.raises(RecordRefusal):
        registration.atomic_write_if_changed(path, original, observed, observation_only=True)
    assert path.read_bytes() == before


def test_already_done_failure_reports_prior_judgment_and_recovery_command(completion_task):
    workspace, task = completion_task
    mod.set_checklist_closed(task / "checklist.md", actor="original", judgment="Keep original judgment.")
    (task / ".lock").write_text('{"owner":"foreign"}')
    original = (task / "checklist.md").read_bytes()
    result = public_finalize(workspace, task, "--close-authorized")
    assert result.returncode == 2, result.stdout + result.stderr
    assert "Lifecycle persisted: yes" in result.stdout
    assert "Lifecycle preexisting: yes" in result.stdout
    assert "Accepted by: original" in result.stdout
    assert "task-finalize" in result.stdout and str(task) in result.stdout
    assert (task / "checklist.md").read_bytes() == original


@pytest.mark.parametrize("locked", [False, True])
@pytest.mark.parametrize("lane,substate,mismatch", [("Review/PR", "Running", True),
    ("Done", "Incomplete", True), ("Done", "Complete", False)])
def test_completion_warning_is_lock_independent(completion_task, locked, lane, substate, mismatch):
    _, task = completion_task
    mod.set_checklist_closed(task / "checklist.md", actor="original")
    if not locked:
        (task / ".lock").unlink()
    path = task / "kanban.json"
    saved = metadata(task)
    saved.update(currentLane=lane, substate=substate)
    path.write_text(json.dumps(saved))
    before = path.read_bytes()
    warnings = run_validation(path).warnings
    tail = [item for item in warnings if "incomplete completion tail" in item]
    assert len(tail) == int(mismatch)
    if mismatch:
        assert "E9999/T0999" in tail[0] and "task-finalize" in tail[0]
    assert path.read_bytes() == before


def test_observer_before_close_is_included_in_initial_snapshot(completion_task):
    _, task = completion_task
    path = task / "kanban.json"
    observed = metadata(task)
    observed["remoteCi"] = {"activeRequests": [], "runHistory": [], "opaque": "newer"}
    registration.atomic_write_if_changed(path, path.read_text(), observed)
    assert finish(task).outcome == "finalized"
    assert metadata(task)["remoteCi"] == observed["remoteCi"]


@pytest.mark.parametrize("fault", ["schema", "oversized", "symlink"])
def test_prior_lifecycle_survives_early_representation_refusal(completion_task, fault):
    _, task = completion_task
    mod.set_checklist_closed(task / "checklist.md", actor="original")
    path = task / "kanban.json"
    if fault == "schema":
        path.write_text('{"schemaVersion":999}')
    elif fault == "oversized":
        path.write_bytes(b"x" * (1024 * 1024 + 1))
    else:
        target = task.parent / "external.json"
        path.rename(target)
        path.symlink_to(target)
    before = (task / "checklist.md").read_bytes()
    result = finish(task)
    assert result.outcome == "finalized-partial", result.blockers
    assert result.lifecycle_preexisting and result.lifecycle_persisted
    assert not result.lifecycle_written and result.accepted_by == "original"
    assert (task / "checklist.md").read_bytes() == before


@pytest.mark.parametrize("change", ["reopen", "stop", "pause", "owner", "lock", "checklist"])
def test_tail_revalidates_current_lifecycle_and_ownership(completion_task, monkeypatch, change):
    _, task = completion_task
    sync = mod.run_index_row_sync
    def race(ctx, result):
        accepted = sync(ctx, result)
        if change == "lock":
            (task / ".lock").write_text('{"owner":"foreign"}')
        elif change == "checklist":
            (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        else:
            saved = metadata(task)
            if change == "reopen":
                saved.update(currentLane="Coding", substate="Running")
            elif change == "owner":
                saved["ownerSession"] = "foreign"
            else:
                saved["scheduler"][change + "Requested"] = True
            (task / "kanban.json").write_text(json.dumps(saved))
        return accepted
    monkeypatch.setattr(mod, "run_index_row_sync", race)
    result = finish(task)
    assert result.outcome == "finalized-partial", result.blockers
    assert result.lifecycle_persisted
    assert result.pending_tail == "lock release"
    assert (task / ".lock").exists()


def test_enrollment_recovery_command_retains_original_pr_metadata(completion_task, monkeypatch):
    workspace, task = completion_task
    pr = workspace / "original PR.json"
    pr.write_text('{"state":"MERGED"}')
    monkeypatch.setattr(mod, "register_base_remote_ci", lambda *args: False)
    result = finish(task, pr_json=pr)
    assert result.outcome == "finalized-partial" and result.lifecycle_persisted
    assert result.pending_tail == "remote-CI enrollment"
    assert f"--pr-json '{pr}'" in result.next_action
    assert (task / ".lock").exists()


def test_noncooperating_checklist_change_at_setter_refuses(completion_task, monkeypatch):
    _, task = completion_task
    write = mod.set_checklist_closed
    def race(path, **kwargs):
        path.write_text(path.read_text() + "\nConcurrent intent\n")
        return write(path, **kwargs)
    monkeypatch.setattr(mod, "set_checklist_closed", race)
    result = finish(task)
    assert result.outcome == "failed" and not result.lifecycle_persisted
    assert "Concurrent intent" in (task / "checklist.md").read_text()
    assert "## Status: 🟡 In progress" in (task / "checklist.md").read_text()


def test_observer_rejects_replaced_target_from_original_snapshot(completion_task):
    import shutil
    _, task = completion_task
    identity = task.stat()
    path = task / "kanban.json"
    original = path.read_text()
    observed = json.loads(original)
    observed["remoteCi"] = {"activeRequests": [], "runHistory": []}
    moved = task.with_name("T0999-original")
    task.rename(moved)
    shutil.copytree(moved, task)
    before = path.read_bytes()
    with pytest.raises(ValueError, match="directory changed"):
        registration.atomic_write_if_changed(path, original, observed,
            observation_only=True, expected_identity=(identity.st_dev, identity.st_ino))
    assert path.read_bytes() == before
