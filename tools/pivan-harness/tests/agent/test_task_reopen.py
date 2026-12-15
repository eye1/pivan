import json
from pathlib import Path
import sys

import pytest
import task_finalize as finalize
import task_reopen as use_case
import task_reopen_rules as rules
import trace_append

from checklist_progress import derived_progress_percent
from fixtures.task_completion_workspace import HARNESS_ROOT, make_workspace
from harness_kit import git
from kanban_schema_runtime import validate
from task_closure import fact, record
from task_retention_policy import current_closure, instant
from task_scratch import ACTIVE_DISPATCHER_STATES
from terminal_gate_facts import owner

reopen = owner("rh-task-reopen")
AT = "2026-01-10T12:00:00Z"
CLOSURE = (AT, "a" * 32)
CLOSE = {"at": AT, "fromLane": "Review/PR", "toLane": "Done", "reason": "finalize helper — task closed"}
ITEMS = ("Inspect the evidence", "Fix `the $literal` report")
ARGS = ("--reason", "New review finding", "--item", ITEMS[0], "--item", ITEMS[1])


def done_task(root, monkeypatch, *, kanban=True, legacy=False):
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(root))
    task = make_workspace(root, status="✅ Done", lane="Done", substate="Complete", kanban=kanban,
                          transitions=[CLOSE], progress="██████████ 100%")
    (task / ".lock").unlink()
    checklist = task / "checklist.md"
    if not legacy:
        checklist.write_text(record(checklist.read_text(), CLOSURE))
    (task / "trace.md").write_text("# Fixture trace\n\nPrior delivery accepted.\n")
    return task


@pytest.fixture
def task(tmp_path, monkeypatch):
    return done_task(tmp_path.resolve(), monkeypatch)


def invoke(task, capsys, *args):
    code = reopen.main([str(task), "--json", *args])
    return code, json.loads(capsys.readouterr().out)


def snapshot(task):
    workspace = task.parents[2]
    return {path.relative_to(workspace): path.read_bytes() if path.is_file() else None
            for folder in (task.parent, workspace / "scratch.noindex") for path in folder.rglob("*")
            if not path.is_symlink()} | {Path("README.md"): (workspace / "README.md").read_bytes()}


def update_board(task, **fields):
    path = task / "kanban.json"
    data = json.loads(path.read_bytes())
    data.update(fields)
    path.write_text(json.dumps(data))
    return data


@pytest.mark.parametrize("status, admitted", [
    ("✅ Done", True), ("🟡 In progress", True), ("❌ Cancelled", False),
    ("🟡 Not started", False), ("🔴 Blocked", False), ("🔵 Proposed", False),
])
def test_reopen_status_admission(status, admitted):
    if admitted:
        rules.admit_status(status)
    else:
        with pytest.raises(ValueError, match="Only Done tasks may be reopened"):
            rules.admit_status(status)


def test_refuses_cancelled_before_writing(task, capsys):
    path = task / "checklist.md"
    path.write_text(path.read_text().replace("✅ Done", "❌ Cancelled"))
    before = snapshot(task)
    assert invoke(task, capsys, *ARGS)[0] == 1
    assert snapshot(task) == before


@pytest.mark.parametrize("case", ["lock", "owner", "malformed", "duplicate-json", "wrong-version", "invalid-schema",
                                  "missing-close-tail", "incomplete-fact", "invalid-fact", "duplicate-status",
                                  "missing-trace", "missing-actor", "noncanonical", "symlink"])
def test_refuses_unsafe_targets_without_writing(task, capsys, case):
    checklist = task / "checklist.md"
    target = task
    if case == "lock":
        (task / ".lock").touch()
    elif case == "owner":
        update_board(task, ownerSession="another session")
    elif case == "malformed":
        (task / "kanban.json").write_text("{")
    elif case == "duplicate-json":
        p = task / "kanban.json"
        p.write_text(p.read_text().replace('"schemaVersion": 1', '"schemaVersion": 1, "schemaVersion": 1'))
    elif case == "wrong-version":
        update_board(task, schemaVersion=2)
    elif case == "invalid-schema":
        update_board(task, transitions={})
    elif case == "missing-close-tail":
        update_board(task, substate="Running")
    elif case == "incomplete-fact":
        checklist.write_text(checklist.read_text().replace(f"**Closure ID:** {CLOSURE[1]}\n", ""))
    elif case == "invalid-fact":
        checklist.write_text(checklist.read_text().replace(CLOSURE[1], "broken"))
    elif case == "duplicate-status":
        checklist.write_text(checklist.read_text() + "\n## Status: ✅ Done\n")
    elif case == "missing-trace":
        (task / "trace.md").unlink()
    elif case == "missing-actor":
        git(task.parents[2], "config", "user.name", " ")
    elif case == "noncanonical":
        target = task / "trace.md"
    elif case == "symlink":
        target = task.parents[2] / "alias"
        target.symlink_to(task, target_is_directory=True)
    before = snapshot(task)
    code, result = invoke(target, capsys, *ARGS)
    assert code == 1 and result["outcome"] == "refused", result
    if case == "missing-close-tail":
        assert "task-finalize" in result["detail"]
    assert snapshot(task) == before


@pytest.mark.parametrize("state", ["idle", *sorted(ACTIVE_DISPATCHER_STATES)])
def test_reopen_scheduler_admission(state):
    board = {"ownerSession": None, "scheduler": {"runState": state}, "currentLane": "Done", "substate": "Complete"}
    if state == "idle":
        rules.admit_board(board, rules.DONE, ACTIVE_DISPATCHER_STATES, "/task")
    else:
        with pytest.raises(ValueError, match="active scheduler"):
            rules.admit_board(board, rules.DONE, ACTIVE_DISPATCHER_STATES, "/task")


@pytest.mark.parametrize("args", [("--item", "work"), ("--reason", "why"), ("--reason", " ", "--item", "work"),
                                  ("--reason", "why\n", "--item", "work"), ("--reason", "why", "--item", " "),
                                  ("--reason", "why", "--item", "a\nb"), ("--reason", "why", "--item", "- [ ] work")])
def test_refuses_invalid_arguments(task, capsys, args):
    before = snapshot(task)
    assert invoke(task, capsys, *args)[0] == 1
    assert snapshot(task) == before


def test_refuses_concurrent_task_writer(task, capsys, monkeypatch):
    before = snapshot(task)
    import git_mutation_lock as locks
    from harness_kit import FakeClock
    with locks.task_folder(task, task.parents[2], wait=locks.COMMAND):
        clock = FakeClock()
        monkeypatch.setattr(locks, "time", clock)
        code, result = invoke(task, capsys, *ARGS)
    assert code == 1 and "Task folder is busy" in result["detail"]
    assert clock.now == locks.COMMAND
    assert snapshot(task) == before


def test_reopen_waits_for_kanban_without_holding_task_folder(task, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    import threading
    import git_mutation_lock as locks
    from harness_kit import FakeClock
    clock = FakeClock()
    waiting, resume = threading.Event(), threading.Event()
    result = rules.Result()

    def pause(seconds):
        waiting.set()
        assert resume.wait(60)
        clock.now += seconds

    clock.sleep = pause
    monkeypatch.setattr(locks, 'time', clock)
    with ThreadPoolExecutor(max_workers=1) as pool:
        try:
            with locks.kanban_writer(task, wait=locks.COMMAND):
                future = pool.submit(use_case.run, task, 'Follow up', list(ITEMS), result)
                assert waiting.wait(60)
                with locks.task_folder(task, task.parents[2], wait=locks.BACKGROUND):
                    assert fact((task / 'checklist.md').read_text()) == CLOSURE
                dry = finalize.finalize(finalize.resolve_context(task), close_authorized=True, dry_run=True)
                assert dry.outcome == 'finalized', dry.blockers
        finally:
            resume.set()
        future.result(timeout=60)
    assert result.outcome == 'reopened', result.detail


@pytest.mark.parametrize('reclose', [False, True])
def test_stale_close_does_not_finish_after_concurrent_reopen(task, monkeypatch, reclose):
    ctx = finalize.resolve_context(task)
    original = finalize.backstop_change_size
    captured = {}

    def intervening(*args, **kwargs):
        monkeypatch.setattr(finalize, 'backstop_change_size', original)
        assert not (ctx.workspace / '.git/index.lock').exists()
        result = rules.Result()
        use_case.run(task, 'Follow up', list(ITEMS), result)
        assert result.outcome == 'reopened', result.detail
        if reclose:
            newer = finalize.finalize(ctx, close_authorized=True)
            assert newer.outcome == 'finalized', newer.blockers
        captured.update(snapshot(task))

    monkeypatch.setattr(finalize, 'backstop_change_size', intervening)
    old = finalize.finalize(ctx, close_authorized=True)
    assert old.outcome == 'finalized-partial' and old.lifecycle_preexisting
    assert old.pending_tail == 'remote-CI enrollment'
    assert snapshot(task) == captured


def test_refuses_retention_admission_conflict(task, capsys):
    before = snapshot(task)
    from task_resource_fence import admission
    with admission(task.parents[2], exclusive=True):
        code, result = invoke(task, capsys, *ARGS)
    assert code == 1 and "admission busy" in result["detail"]
    assert snapshot(task) == before


def test_dry_run_plans_all_effects_without_writing(task, capsys):
    before = snapshot(task)
    code, result = invoke(task / "checklist.md", capsys, *ARGS, "--dry-run")
    assert code == 0 and result["outcome"] == "reopened" and result["dryRun"]
    assert set(result["effects"].values()) == {"planned"}
    assert snapshot(task) == before


def test_reopen_preserves_history_and_reclose_creates_new_fact(task, capsys):
    scheduler = json.loads((task / "kanban.json").read_bytes())["scheduler"]
    scheduler.update(deadline=AT, stopRequested=True, lastOutcome="Original result", vendor={"keep": True})
    board = update_board(task, implementationStartedAt=AT, firstImplementationPivanVersion="0.5.13",
                         scheduler=scheduler, allowedActions=["local work"],
                         hitlGates={"reviewPr": True, "qaManualSmoke": False},
                         successor="epics/E9999-fixture/T0912-follow-up",
                         repositories=[{"name": "fixture", "baseBranch": "main", "featureBranch": "prior",
                                        "deployTarget": None, "pullRequests": [{"number": 1,
                                         "url": "https://github.com/fixture/repo/pull/1", "state": "merged",
                                         "ci": "passed", "taskLink": str(task)}]}])
    path = task / "checklist.md"
    checklist = path.read_text().replace("## Notes", "### Phase 10 — Historical\n- [x] More work\n\n## Outputs\n\n- [x] Prior result\n\n## Notes")
    path.write_text(checklist)
    assert derived_progress_percent(checklist) == 100
    code, result = invoke(task, capsys, *ARGS)
    assert code == 0, result
    assert result["outcome"] == "reopened" and result["chainApprovalUnaffected"]
    assert result["effects"] == {"checklist": "written", "kanban": "written", "trace": "appended", "progress": "synced"}
    updated = path.read_text()
    assert fact(updated) is None and "## Status: 🟡 In progress" in updated
    assert "### Phase 11 — Follow-up (reopened " in updated
    assert f"- [ ] {ITEMS[0]}\n- [ ] {ITEMS[1]}\n\n## Outputs" in updated
    assert updated.split("## Outputs", 1)[1] == checklist.split("## Outputs", 1)[1]
    assert owner("rh-checklist").verify(path) == []
    assert derived_progress_percent(updated) == 50
    assert "50%" in (task.parent / "INDEX.md").read_text()
    assert current_closure(updated, instant(AT), 0)["state"] == "nonterminal"
    data = json.loads((task / "kanban.json").read_bytes())
    assert (data["currentLane"], data["substate"]) == ("Coding", "Reopened")
    assert data["scheduler"] == {**scheduler, "runState": "idle"}
    assert data["ownerSession"] is None
    assert data["handoffNextAction"] == rules.NEXT
    assert data["handoffEvidence"] == "New review finding"
    for key in ("successor", "repositories", "hitlGates", "allowedActions", "implementationStartedAt", "firstImplementationPivanVersion"):
        assert data[key] == board[key]
    assert data["transitions"][:-1] == [CLOSE]
    event = data["transitions"][-1]
    assert event == {"at": data["lastUpdated"], "fromLane": "Done", "toLane": "Coding", "phase": None,
                     "reason": "reopened — New review finding", "evidence": f"Closure ID {CLOSURE[1]}; Closed at {AT}"}
    validate(data, profile="active")
    trace = (task / "trace.md").read_text()
    for line in ("Reopened by: tester", *ITEMS, CLOSURE[1], AT):
        assert line in trace
    before = snapshot(task)
    code, result = invoke(task, capsys, *ARGS)
    assert code == 0 and result["outcome"] == "already-reopened", result
    assert result["effects"]["trace"] == "already recorded"
    assert snapshot(task) == before
    assert invoke(task, capsys, "--reason", "Different finding", "--item", ITEMS[0])[0] == 1
    assert snapshot(task) == before
    finish = finalize.finalize(finalize.resolve_context(task), close_authorized=True)
    assert finish.outcome == "finalized", finish.blockers
    updated = path.read_text()
    second = fact(updated)
    assert second[0] != AT and second[1] != CLOSURE[1]
    closed = json.loads((task / "kanban.json").read_bytes())
    assert closed["transitions"][:-1] == [CLOSE, event]
    assert closed["transitions"][-1]["toLane"] == "Done" and closed["transitions"][-1]["at"] == second[0]
    repeated = finalize.finalize(finalize.resolve_context(task), close_authorized=True)
    assert repeated.outcome == "finalized", repeated.blockers
    assert json.loads((task / "kanban.json").read_bytes())["transitions"] == closed["transitions"]


@pytest.mark.parametrize("kanban", [False, True])
def test_legacy_task_with_labelled_phases_and_crlf(tmp_path, monkeypatch, capsys, kanban):
    task = done_task(tmp_path.resolve(), monkeypatch, kanban=kanban, legacy=True)
    path = task / "checklist.md"
    original = path.read_text().replace("### Phase 1 — Fixture", "### Phase V3.1 — Fixture")
    original = original.replace("## Notes", "### Phase R2 — Existing follow-up\n- [x] Old task\n\n## Notes")
    path.write_bytes(original.replace("\n", "\r\n").encode())
    code, result = invoke(task, capsys, *ARGS)
    assert code == 0, result
    updated = path.read_bytes()
    assert b"### Phase R3 " in updated
    assert updated.split(b"## Notes", 1)[1] == original.split("## Notes", 1)[1].replace("\n", "\r\n").encode()
    assert updated.count(b"\n") == updated.count(b"\r\n")
    assert fact(updated.decode()) is None
    assert (task / "kanban.json").exists() == kanban
    before = snapshot(task)
    assert invoke(task, capsys, *ARGS)[1]["outcome"] == "already-reopened"
    assert snapshot(task) == before


@pytest.mark.parametrize("failure", ["kanban", "trace", "progress"])
def test_partial_replay_repairs_only_missing_effects(task, capsys, monkeypatch, failure):
    def fail(*args, **kwargs):
        raise OSError(f"injected {failure} failure")

    module, symbol = {"kanban": (use_case.kanban, "write_metadata"), "trace": (trace_append, "append_trace"),
                      "progress": (use_case, "sync_progress")}[failure]
    with monkeypatch.context() as patch:
        patch.setattr(module, symbol, fail)
        code, result = invoke(task, capsys, *ARGS)
    assert code == 2 and result["outcome"] == "partial", result
    assert result["effects"][failure] == "unfinished"
    checklist = (task / "checklist.md").read_bytes()
    assert "🟡 In progress" in checklist.decode()
    before = snapshot(task)
    different = ("--reason", "Wrong reason", "--item", ITEMS[0], "--item", ITEMS[1])
    assert invoke(task, capsys, *different)[0] == 1
    assert snapshot(task) == before
    code, result = invoke(task, capsys, *ARGS)
    assert code == 0 and result["outcome"] == "already-reopened", result
    assert (task / "checklist.md").read_bytes() == checklist
    assert len(json.loads((task / "kanban.json").read_bytes())["transitions"]) == 2
    assert (task / "trace.md").read_text().count("— task reopened") == 1
    assert "33%" in (task.parent / "INDEX.md").read_text()


def test_partial_replay_never_overwrites_concurrent_board_edit(task, capsys, monkeypatch):
    def concurrent(path, metadata, **kwargs):
        update_board(task, handoffEvidence="Concurrent evidence")
        actual_write(path, metadata, **kwargs)

    actual_write = use_case.kanban.write_metadata
    with monkeypatch.context() as patch:
        patch.setattr(use_case.kanban, "write_metadata", concurrent)
        code, result = invoke(task, capsys, *ARGS)
    assert code == 2 and "Concurrent task write" in result["detail"]
    before = snapshot(task)
    assert invoke(task, capsys, *ARGS)[0] == 1
    assert snapshot(task) == before
    assert json.loads((task / "kanban.json").read_bytes())["handoffEvidence"] == "Concurrent evidence"


def test_reclose_at_same_second_records_new_done_transition(task, capsys):
    assert invoke(task, capsys, *ARGS)[0] == 0
    path = task / "kanban.json"
    assert finalize.set_kanban_done(path, closed_at=AT)
    result = json.loads(path.read_bytes())
    assert [event["toLane"] for event in result["transitions"]] == ["Done", "Coding", "Done"]
    assert not finalize.set_kanban_done(path, closed_at=AT)
