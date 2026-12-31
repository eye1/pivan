from contextlib import contextmanager
from pathlib import Path

import pytest

import task_finalize as app


@pytest.fixture
def context():
    root = Path("/fixture")
    task = root / "epics/E9999-fixture/T0999-fixture"
    return app.FinalizeContext(root, task, task, task / "checklist.md", task / "kanban.json",
                               task / ".lock", "E9999-fixture", "T0999")


LOCKED_PREFLIGHT = (
    "+kanban", "read-original-checklist", "+task", "owner", "lock-owner", "verify", "+index",
    "schema", "unchanged-original", "git-snapshot", "hygiene", "unchanged-original", "git-recheck",
)
EXIT = ("-index", "-task", "-kanban")
RECHECK = ("unchanged-lifecycle-lock", "read-closed-kanban")
LIFECYCLE_WRITES = LOCKED_PREFLIGHT + (
    "write-checklist", "read-closed-checklist", "unchanged-closed", "write-kanban", "read-closed-kanban",
) + EXIT
CLOSED = LIFECYCLE_WRITES + ("backstop", "ci-time") + RECHECK + ("remote",)
SUMMARY = CLOSED + ("+task", "+index") + RECHECK + ("dependents",)
CANCEL_SUMMARY = LIFECYCLE_WRITES + ("+task", "+index") + RECHECK + ("index-sync",)
SUMMARY_EXIT = ("-index", "-task")


@pytest.mark.parametrize("stop,options,expected,outcome,tail", [
    pytest.param(None, {"next_action": "  Preserve this wording.\n"},
                 SUMMARY + ("index-sync",) + SUMMARY_EXIT + ("+kanban", "+task") + RECHECK
                 + ("release", "successor", "start", "-task", "-kanban"), "finalized", None, id="close"),
    pytest.param(None, {"cancel": True}, CANCEL_SUMMARY + SUMMARY_EXIT + ("+kanban", "+task") + RECHECK
                 + ("release", "-task", "-kanban"), "finalized", None, id="cancel-with-native-channels"),
    pytest.param("index-sync", {"cancel": True}, CANCEL_SUMMARY + SUMMARY_EXIT,
                 "finalized-partial", "INDEX sync", id="cancel-index-refusal"),
    pytest.param(None, {"dry_run": True}, LOCKED_PREFLIGHT + EXIT,
                 "finalized", "lifecycle", id="dry-run"),
    pytest.param("remote", {}, CLOSED, "finalized-partial", "remote-CI enrollment", id="enrollment-refusal"),
    pytest.param("dependents", {}, SUMMARY + SUMMARY_EXIT,
                 "finalized-partial", "dependent summaries/unblock", id="dependent-refusal"),
    pytest.param("index-sync", {}, SUMMARY + ("index-sync",) + SUMMARY_EXIT,
                 "finalized-partial", "INDEX sync", id="index-refusal"),
])
def test_finalize_requests_effects_in_order(monkeypatch, context, stop, options, expected, outcome, tail):
    seen = []
    original_checklist = b"## Status: In progress\n"
    cancelling = options.get("cancel", False)
    status = "❌ Cancelled" if cancelling else "✅ Done"
    lane = "Cancelled" if cancelling else "Done"
    closed_checklist = (f"## Status: {status}\n**Closed at:** 2026-01-10T12:00:00Z\n"
                        "**Closure ID:** aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n").encode()
    original_board = b'{"currentLane":"Coding"}'
    closed_board = ('{"currentLane":"' + lane + '"}').encode()
    before = {"checklist.md": original_checklist, "kanban.json": original_board, ".lock": b"tester"}
    files = {context.checklist_path: original_checklist, context.kanban_path: original_board}
    identity = (1, 2)
    index_path = context.workspace / ".git/index"
    git_state = (b"head", b"index")

    def reply(label, value=None):
        def port(*args, **kwargs):
            seen.append(label)
            return value
        return port

    @contextmanager
    def writer(label, value=None):
        seen.append("+" + label)
        try:
            yield value
        finally:
            seen.append("-" + label)

    def read(path, **kwargs):
        content = files[path]
        label = {
            original_checklist: "read-original-checklist", closed_checklist: "read-closed-checklist",
            closed_board: "read-closed-kanban",
        }[content]
        seen.append(label)
        return content

    def unchanged(task, snapshot, *, identity: tuple[int, int]):
        assert task == context.task_dir and identity == (1, 2)
        assert snapshot[".lock"] == b"tester"
        assert snapshot["checklist.md"] == files[context.checklist_path]
        if "kanban.json" not in snapshot:
            seen.append("unchanged-lifecycle-lock")
            return
        assert snapshot["kanban.json"] == original_board
        seen.append("unchanged-original" if snapshot["checklist.md"] == original_checklist else "unchanged-closed")

    def write_checklist(path, *, actor, judgment, expected, cancel):
        assert path == context.checklist_path and actor == "tester" and expected == original_checklist
        assert cancel is cancelling
        files[path] = closed_checklist
        seen.append("write-checklist")
        return True

    def write_kanban(path, *, actor, judgment, expected, closed_at, next_action, lane):
        assert path == context.kanban_path and actor == "tester" and expected == original_board
        assert closed_at == "2026-01-10T12:00:00Z" and lane == ("Cancelled" if cancelling else "Done")
        assert next_action == options.get("next_action")
        files[path] = closed_board
        seen.append("write-kanban")
        return True

    monkeypatch.setattr(app, "kanban_writer", lambda *a, **k: writer("kanban"))
    monkeypatch.setattr(app, "task_folder", lambda *a, **k: writer("task", identity))
    monkeypatch.setattr(app.task_completion, "completion_snapshot", lambda *a, **k: writer("task", (dict(before), identity)))
    monkeypatch.setattr(app.task_completion, "index_lock", lambda *a, **k: writer("index", (index_path, None, None)))
    monkeypatch.setattr(app.task_completion, "read_regular", read)
    monkeypatch.setattr(app.task_completion, "unchanged", unchanged)
    monkeypatch.setattr(app.task_completion, "git_snapshot", reply("git-snapshot", git_state))
    monkeypatch.setattr(app.task_completion, "recheck_git", reply("git-recheck"))
    monkeypatch.setattr(app.task_scratch_hygiene, "inspect", reply("hygiene", {"refuseClose": False}))
    for name, effect in {
        "resolve_current_owner": reply("owner", "tester"), "verify_lock_owner": reply("lock-owner", True),
        "verify_checklist": reply("verify", True), "validate_kanban": reply("schema"),
        "set_checklist_closed": write_checklist, "set_kanban_closed": write_kanban,
        "backstop_change_size": reply("backstop"), "backstop_ci_time": reply("ci-time"),
        "register_base_remote_ci": reply("remote", stop != "remote"),
        "unblock_dependents": reply("dependents", stop != "dependents"),
        "run_index_row_sync": reply("index-sync", stop != "index-sync"), "remove_lock": reply("release"),
    }.items():
        monkeypatch.setattr(app, name, effect)
    acknowledgments = []
    for variable, helper, _ in app.COMPLETION_ACKNOWLEDGMENTS:
        monkeypatch.setenv(variable, "synthetic")
        acknowledgments.append((variable, helper, reply(helper.removeprefix("task-"))))
    monkeypatch.setattr(app, "COMPLETION_ACKNOWLEDGMENTS", tuple(acknowledgments))

    result = app.finalize(context, close_authorized=True, **options)

    assert tuple(seen) == expected
    assert result.outcome == outcome and result.pending_tail == tail
    assert result.lifecycle_persisted == result.lifecycle_written == (not options.get("dry_run", False))
    assert result.accepted_by == "tester"
    assert result.llm_turns is None
    if stop:
        assert "Prior acceptance is retained" in result.next_action
        assert ("--cancel" in result.next_action) is cancelling


def test_enrollment_preserves_generic_child_failure(monkeypatch, context):
    pr = context.workspace / "merged.json"
    command = app.CommandResult([], 2, '{"outcome":"busy"}', "permission denied\n")
    monkeypatch.setattr(app, "pr_metadata_has_merged_pr", lambda path: path == pr)
    monkeypatch.setattr(app, "run_command", lambda *_: command)
    result = app.FinalizeResult(outcome="finalized-partial")
    assert not app.register_base_remote_ci(context, pr, result)
    assert result.commands == [command]
    assert result.blockers == ["permission denied"]
    assert result.next_action is None
    assert not result.changed
