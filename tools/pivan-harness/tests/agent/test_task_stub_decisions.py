import json
import os
from pathlib import Path
from unittest import mock

import pytest
from harness_kit import AGENT, KINDS, FakeClock, StubWorkspace, channel, git, load_module, receipts, write_raw
from kanban_classification import classification_issue
from task_stub_files import emit_warning, notify_task_created
import task_stub_git as git_adapter
from task_stub_git import CommandResult, IndexLockRecovery
from task_stub_publication import PushFailed, TaskStubPublication
import task_stub_rules as rules
from task_stub_rules import StubError

STUB = TaskStubPublication(Path("/nonexistent/pivan-decision-workspace"), AGENT.parent)
A, B = "a" * 40, "b" * 40
LOCK = "fatal: Unable to create '/workspace with spaces/.git/index.lock': File exists\n\nAnother git process.\n"
EPIC = "epics/E9999-test-epic"


def result(code=128, stderr=LOCK, stdout=""):
    return CommandResult(["git"], code, stdout, stderr)


@pytest.mark.parametrize("code,stdout,stderr,contention", [
    (128, "", "fatal: Unable to create '/repo/.git/index.lock': File exists\n", True),
    (128, "", "fatal: Unable to create '/r s/.git/worktrees/t/index.lock': File exists.", True),
    (128, "", "fatal: Unable to create 'C:/repo/.git/index.lock': File exists\r\n", True),
    (0, "", LOCK, False), (1, "", LOCK, False), (128, LOCK, "", False), (128, "", "hook failed: " + LOCK, False),
    (128, "", LOCK.replace("File exists", "Permission denied"), False),
    (128, "", LOCK.replace("index.lock", "config.lock"), False),
    (128, "", LOCK.replace("index.lock", "refs/heads/main.lock"), False),
    (128, "", "error: index.lock exists", False), (128, "", LOCK.replace("File exists\n", "File exists but failed\n"), False),
])
def test_index_lock_contention_classifier(code, stdout, stderr, contention):
    assert git_adapter.is_index_lock_contention(result(code, stderr, stdout)) is contention


@pytest.mark.parametrize("path,target", [
    (f"{EPIC}/T0001-new-task", True), (f"{EPIC}/T0001-new-task/plan.md", True), (f"{EPIC}/T0000-new-task", False),
    (f"{EPIC}/T0001-new-task-2", False), (f"{EPIC}/T0001-other", False), ("epics/E8888-x/T0001-new-task", False),
    (f"{EPIC}/T01-new-task", False),
])
def test_target_task_path_decision(path, target):
    assert rules.is_target_task_path(path, EPIC, "new-task") is target


@pytest.mark.parametrize("line,paths", [("?? a b", ["a b"]), ("R  old -> new", ["old", "new"]), ("M", ["M"])])
def test_porcelain_status_paths(line, paths):
    assert rules.status_paths(line) == paths


GENERATED = {"README.md", f"{EPIC}/INDEX.md", f"{EPIC}/epic.md"}


@pytest.mark.parametrize("line,generated_ok,group", [
    ("?? scratch.noindex/task-id-reservation-locks/x.lock", True, None),
    (" M README.md", True, "generated"), (" M README.md", False, "blocking"), ("UU README.md", True, "blocking"),
    (" D epics/E9999-test-epic/INDEX.md", True, "blocking"), (f"?? {EPIC}/T0001-new-task", True, "blocking"),
    (f"?? {EPIC}/T0001-new-task/plan.md", True, "blocking"), (f"?? {EPIC}/T0001-other/friction.md", True, "untracked"),
    ("?? audits/a.md", True, "untracked"), (f" M {EPIC}/T0001-other/trace.md", True, "tracked"),
    (f"R  {EPIC}/epic.md -> x", True, "generated"),
])
def test_worktree_safety_classification(line, generated_ok, group):
    category, summaries = rules.classify_stub_worktree(line, GENERATED, EPIC, "new-task", scratch_dir="scratch.noindex")
    if summaries:
        assert category == "generated" and all(path in GENERATED for path in summaries)
    assert ("blocking" if summaries and not generated_ok else category) == group


@pytest.mark.parametrize("path,diff,ok", [
    ("README.md", ["+| [E9999](x) | 1 done |", "-| old |", "@@ -1 +1 @@", "--- a", "+++ b", " context"], True),
    ("README.md", ["+local edit"], False), (f"{EPIC}/INDEX.md", ["+| T0001 |"], True),
    (f"{EPIC}/epic.md", ["+**Status:** ✅", "+", "-  "], True), (f"{EPIC}/epic.md", ["+| row |"], False),
    ("README.md", ["+"], False),
])
def test_generated_summary_diff_decision(path, diff, ok):
    assert rules.summary_diff_is_reconcilable(path, "README.md", diff) is ok


@pytest.mark.parametrize("path,ok", [
    ("README.md", True), ("epics/E9999-x/INDEX.md", True), ("epics/E9999-x/T0001-y/trace.md", True),
    ("epics/E9999-x/T0001-y/.lock", True), ("epics/E9999-x/T0001-y/source.py", False), ("epics/E9999-x/other.md", False),
    ("epics/X/INDEX.md", False), ("src/main.py", False), ("epics/E9999-x/T0001-y/sub/trace.md", False),
])
def test_operational_ahead_path_decision(path, ok):
    assert (rules.publication_path_kind(path) == "operational") is ok


@pytest.mark.parametrize("diff,ok", [("-**Status:** 🟡\n+**Status:** ✅\n+\n", True), ("+++ b\n--- a\n", False),
                                     ("+**Status:** ✅\n+other\n", False)])
def test_epic_status_only_diff(diff, ok):
    assert rules.status_only_diff(diff) is ok


@pytest.mark.parametrize("pending,conflict,attempt,moved,step", [
    (True, False, 1, True, "pending"), (True, True, 1, True, "retry"), (True, True, 3, True, "pending"),
    (False, False, 1, True, "retry"), (False, True, 1, True, "retry"), (False, False, 1, False, "stop"),
    (False, False, 3, True, "stop"), (True, True, 1, False, "stop"),
])
def test_unlanded_push_next_step(pending, conflict, attempt, moved, step):
    assert rules.after_unlanded_push(allow_pending=pending, conflict=conflict, attempt=attempt, max_retries=3,
                                    remote_moved=moved) == step


@pytest.mark.parametrize("kinds,field", [({}, "workType"), ({"area": "k"}, "workType"), ({"workType": "f"}, "area"),
                                         ({"workType": "\u0085\u00a0", "area": "k"}, "workType"),
                                         ({"workType": "f", "area": ""}, "area"), ({"workType": "f", "area": "k"}, None)])
def test_new_task_classification_is_required(kinds, field):
    with pytest.raises(StubError, match=f"classification.{field} must") if field else mock.MagicMock():
        rules.require_classification(classification_issue(kinds))


@pytest.mark.parametrize("state,code", [(None, 0), ("published", 0), ("pending", 2), ("uncertain", 3)])
def test_publication_exit_code(state, code):
    shell = load_module(AGENT / "rh-create-task-stub.py", "stub_shell_exit_test")
    assert shell.publication_exit_code({"publication": {"state": state}} if state else {}) == code


ATTEMPT = dict(schemaVersion=1, type="task-creation-attempt", attemptId="c" * 32, workspaceRoot="/ws", origin="o",
               reservation={}, base=A, admitted=A, creator="x", createdAt="t")


@pytest.mark.parametrize("change,name,ok", [
    ({}, None, True), ({"origin": "other"}, None, False), ({"workspaceRoot": "/other"}, None, False),
    ({"schemaVersion": 2}, None, False), ({"type": "other"}, None, False), ({"attemptId": "short"}, None, False),
    ({"extra": 1}, None, False), ({}, "attempt-other.json", False),
])
def test_creation_attempt_record_provenance(change, name, ok):
    assert rules.attempt_record_matches({**ATTEMPT, **change}, name or f"attempt-{'c' * 32}.json", "o", "/ws") is ok


@pytest.mark.parametrize("reservation,ok", [
    (dict(task_id="T1", task_dir="d", version=None, version_dir="d"), True),
    (dict(task_id="T1", task_dir="d", version="v1", version_dir="d/v1"), False),
    (dict(task_id="T1", task_dir="d", version=None, version_dir="other"), False), ([], False), ({}, False),
])
def test_root_reservation_shape(reservation, ok):
    assert rules.root_reservation(reservation) is ok


DIGESTS = {name: "d" * 64 for name in ("checklist.md", "plan.md", "trace.md", "kanban.json")}


@pytest.mark.parametrize("artifacts,ok", [
    ({"artifacts": DIGESTS}, True), ({"artifacts": {**DIGESTS, "friction.md": "e" * 64}}, True),
    ({"artifacts": {**DIGESTS, "../x.md": "e" * 64}}, False), ({"artifacts": {**DIGESTS, "plan.md": "short"}}, False),
    ({"artifacts": {"plan.md": "d" * 64}}, False), ({"artifacts": [], "x": 1}, False), ({"artifacts": []}, False),
])
def test_prepared_artifact_proof_shape(artifacts, ok):
    assert rules.artifact_proof_ok(artifacts) is ok


PENDING_RESULT = dict(task_id="T1", task_dir="d", version=None, version_dir="d", commit=A, push_status="pending",
                      base_sha=B, attempts=[])
PENDING = dict(schemaVersion=1, type="task-publication-pending", requestId=A, origin=None, workspaceRoot="/ws",
               taskIdentity=[1, 2], result=PENDING_RESULT, failure="x")


@pytest.mark.parametrize("change,name,issue", [
    ({}, None, None), ({"extra": 1}, None, "unsupported pending publication record"),
    ({"requestId": "zz"}, None, "pending publication identity mismatch"),
    ({"workspaceRoot": "/other"}, None, "pending publication identity mismatch"),
    ({}, "pending-other.json", "pending publication identity mismatch"),
])
def test_pending_request_identity(change, name, issue):
    assert rules.pending_request_issue({**PENDING, **change}, name or f"pending-{A}.json", "/ws") == issue


@pytest.mark.parametrize("change,issue", [
    ({}, None), ({"commit": B}, "pending publication commit/result mismatch"),
    ({"base_sha": "x"}, "pending publication commit/result mismatch"), ({"extra": 1}, "pending publication commit/result mismatch"),
    ({"version": "v1"}, "pending publication requires canonical root task state"),
])
def test_pending_result_shape(change, issue):
    assert rules.pending_result_issue({**PENDING_RESULT, **change}, A) == issue


@pytest.mark.parametrize("saved,current,same", [
    ([1, 2], (9, 2), True), ([1, 2], (1, 3), False), ([1, -2], (1, -2), False), ([1, True], (1, True), False),
    ([1], (1, 2), False), ("12", (1, 2), False), ("1:2", (1, 2), False),
    ([True, 2], (1, 2), False), (None, (1, 2), False), ([1, 2, 3], (1, 2), False),
])
def test_task_identity_comparison(saved, current, same):
    assert rules.same_task_identity(saved, current) is same


@pytest.fixture
def recovery():
    clock = FakeClock()
    return IndexLockRecovery(mock.Mock(), emit_warning, clock=clock.monotonic, sleep=clock.sleep), clock


def test_transient_staging_contention_retries_with_backoff(recovery):
    recover, clock = recovery
    with mock.patch.object(recover, "run", side_effect=[result(), result(), result(0, "")]) as command:
        recover.stage(["task", "README.md"])
    assert clock.delays == [0.1, 0.2] and recover.remaining == pytest.approx(9.7)
    assert {tuple(call.args[0]) for call in command.call_args_list} == {("git", "add", "--", "task", "README.md")}
    assert all(call.kwargs["env"]["LC_ALL"] == "C" and call.kwargs["check"] is False for call in command.call_args_list)


def test_persistent_contention_exhausts_the_shared_budget_without_retrying_at_the_deadline(recovery):
    recover, clock = recovery
    starts = []
    with mock.patch.object(recover, "run", side_effect=lambda *a, **k: starts.append(clock.now) or result()):
        with pytest.raises(StubError, match="exhausted.*10s invocation budget"):
            recover.stage(["task"])
    assert clock.now == 10 and recover.remaining == 0 and all(start < 10 for start in starts)
    assert max(clock.delays) <= 1 and clock.delays[-1] == pytest.approx(0.5)
    with mock.patch.object(recover, "run", return_value=result()) as command, pytest.raises(StubError):
        recover.stage(["next"])
    assert command.call_count == 1


def test_budget_counts_only_retry_time_and_never_replays_after_oversleep(recovery):
    recover, clock = recovery
    def slow(*args, **kwargs):
        clock.now += 7
        return result(0, "")
    with mock.patch.object(recover, "run", side_effect=[result(), slow()]):
        recover.stage(["first"])
    assert recover.remaining == pytest.approx(9.9)
    recover.sleep = lambda delay: setattr(clock, "now", clock.now + 11)
    with mock.patch.object(recover, "run", return_value=result()) as command, pytest.raises(StubError, match="exhausted"):
        recover.stage(["task"])
    assert command.call_count == 1 and recover.remaining == 0


@pytest.mark.parametrize("outcome,raised", [(result(0, ""), None), (result(128, "fatal: permission denied"), StubError),
                                            ("interrupt", KeyboardInterrupt)])
def test_non_contention_outcomes_run_once_without_waiting(recovery, outcome, raised):
    recover, clock = recovery
    if outcome == "interrupt":
        recover.sleep, outcome = mock.Mock(side_effect=KeyboardInterrupt), result()
    with mock.patch.object(recover, "run", return_value=outcome) as command, pytest.raises(raised) if raised else mock.MagicMock():
        recover.stage(["task"])
    assert command.call_count == 1 and clock.delays == []


@pytest.mark.parametrize("mode,remaining,raised", [("deadline", 0.1, StubError), ("overshoot", 0.1, StubError),
                                                   ("interrupt", 0.1, KeyboardInterrupt), ("revalidation", 0.5, StubError),
                                                   ("released", 10, None)])
def test_initial_sync_wait_decisions(tmp_path, mode, remaining, raised):
    lock = tmp_path / "index.lock"
    lock.write_text("foreign\n")
    clock = FakeClock()
    def sleep(delay):
        clock.sleep(delay)
        clock.now += mode == "overshoot"
        if mode == "interrupt":
            raise KeyboardInterrupt()
        lock.unlink()
    recover = IndexLockRecovery(mock.Mock(), emit_warning, clock=clock.monotonic, sleep=sleep)
    recover.remaining = remaining
    verify = mock.Mock(side_effect=lambda: setattr(clock, "now", clock.now + (1 if mode != "released" else 0)))
    with pytest.raises(raised) if raised else mock.MagicMock():
        recover.wait_before_initial_sync(lock, verify)
    assert recover.remaining == (0 if raised else pytest.approx(9.9)) and clock.delays[0] == 0.1
    assert verify.call_count == (mode in ("released", "revalidation"))


def test_commands_execute_once_and_checked_failures_raise():
    with mock.patch.object(git_adapter.subprocess, "run", return_value=result()) as command:
        assert STUB.run(["git", "commit"], check=False).returncode == 128
        with pytest.raises(StubError, match="command failed"):
            STUB.run(["git", "commit"])
    assert command.call_count == 2


TRACE_RESULT = result(128, "fatal: Unable to create '.git/index.lock': File exists.\n")
EVENTS = [{"event": "version"}, {"event": "start"}, {"event": "cmd_name", "name": "commit"},
          {"event": "region_enter", "category": "index", "label": "do_read_index"},
          {"event": "region_leave", "category": "index", "label": "do_read_index"},
          {"event": "error", "msg": TRACE_RESULT.stderr.strip()[7:]},
          {"event": "exit", "code": 128}, {"event": "atexit", "code": 128}]
VERSION_PROBE = [{"sid": "v", "event": e, "name": "version", "code": 0} for e in ("version", "cmd_name", "exit")]


def trace(events, extra=()):
    return "\n".join(json.dumps({"sid": "commit", "thread": "main", **e}) for e in events) + "".join(
        "\n" + json.dumps(e) for e in extra)


@pytest.mark.parametrize("case,text,safe", [
    ("complete", trace(EVENTS), True), ("with-version-probe", trace(EVENTS, VERSION_PROBE), True),
    ("empty", trace([]), False), ("no-version", trace(EVENTS[1:]), False), ("no-atexit", trace(EVENTS[:-1]), False),
    ("no-error", trace(EVENTS[:-3] + EVENTS[-2:]), False),
    ("other-message", trace(EVENTS[:5] + [{"event": "error", "msg": "other"}] + EVENTS[6:]), False),
    ("not-json", "not json", False), ("null", "null", False), ("object", "{}", False),
    ("two-commits", trace(EVENTS) + "\n" + trace(EVENTS).replace('"commit"', '"c2"'), False),
    ("failed-probe", trace(EVENTS, [{**VERSION_PROBE[-1], "code": 1}]), False),
] + [(f"inserted-{i}", trace(EVENTS[:5] + [event] + EVENTS[5:]), False) for i, event in enumerate([
    {"event": "child_start", "child_class": "hook"}, {"event": "region_enter", "category": "hook", "label": "pre-commit"},
    {"event": "region_enter", "category": "index", "label": "refresh"},
    {"event": "region_enter", "category": "index", "label": "do_write_index"}, {"event": "future_side_effect"},
    {"event": "data", "category": "index", "key": "unknown"}, {"event": "start", "thread": "other"},
    {"event": "cmd_name", "sid": "other", "name": "commit"}])])
def test_commit_acquisition_trace_proves_a_pre_hook_boundary(case, text, safe):
    assert rules.safe_commit_acquisition_trace(text, TRACE_RESULT.stderr, contention=True) is safe


def test_publication_retries_share_one_recovery_and_version_snapshot():
    seen = []
    def publish(*args, **kwargs):
        assert kwargs["created_with_pivan_version"] == "2.7.0"
        os.environ["PIVAN_HARNESS_VERSION"] = "9.0.0"
        seen.append(args[-1])
        if len(seen) == 1:
            args[-1].remaining = 0.5
            raise PushFailed(base_sha="old", reservation={"task_id": "T0001"}, commit_sha="c", push=result())
        assert args[-1].remaining == 0.5
        return {"task_id": "T0002", "commit": "published"}
    with mock.patch.dict(os.environ, {"PIVAN_HARNESS_VERSION": "2.7.0"}), \
            mock.patch.multiple(STUB, ensure_on_main=mock.DEFAULT, reset_unpublished=mock.DEFAULT,
                                notify_task_created=mock.DEFAULT, creator_name_from_git_config=mock.Mock(return_value="T"),
                                publish_once=mock.Mock(side_effect=publish),
                                run=mock.Mock(return_value=result(0, "")),
                                fresh_remote_publication=mock.Mock(return_value=("new", False))) as patched:
        outcome = STUB.publish_with_retries(STUB.workspace / EPIC, "slug", "Title", 2,
                                            classification=KINDS)
    assert seen[0] is seen[1] and len(outcome["attempts"]) == 2
    patched["notify_task_created"].assert_called_once()


@pytest.mark.parametrize("status", ["proposed", "Proposed", "done", ""])
def test_retired_status_rejected_before_any_effect(status):
    with mock.patch.object(STUB, "run") as command, mock.patch.object(Path, "open") as opened:
        with pytest.raises(StubError, match="--status must be not-started"):
            STUB.create_and_publish(Path(EPIC), "new-task", "New Task", 3, classification=KINDS,
                                    status=status)
    command.assert_not_called()
    opened.assert_not_called()


def test_brief_legacy_contention_does_not_lose_post_push_receipt(tmp_path, monkeypatch):
    import fcntl
    import git_mutation_lock as locks
    from harness_kit import held_writer
    outbox = channel(tmp_path, tmp_path, 'fixture')
    monkeypatch.setenv('PIVAN_TASK_CREATED_CHANNEL', str(outbox))
    clock = FakeClock()
    monkeypatch.setattr(locks, 'time', clock)
    path = outbox / 'sequence.lock'
    path.touch()
    with locks.git_mutation(tmp_path, anchor=tmp_path), held_writer(path) as old:
        def finish_previous_receipt(delay):
            clock.now += delay
            (outbox / 'sequence').write_text('1')
            fcntl.flock(old, fcntl.LOCK_UN)
        clock.sleep = finish_previous_receipt
        notify_task_created(tmp_path, {'task_dir': EPIC + '/T0002-next', 'task_id': 'T0002', 'commit': B}, emit_warning)
    assert clock.now == locks.POLL_SECONDS
    assert [(r['sequence'], r['eventId']) for r in receipts(outbox)] == [(2, B)]


def test_receipts_are_sequenced_idempotent_and_keep_the_counter_lock(tmp_path, monkeypatch):
    outbox = channel(tmp_path, tmp_path, "fixture")
    lock, counter = outbox / "sequence.lock", outbox / "sequence"
    lock.touch()
    inode = lock.stat().st_ino
    counter.write_text("7")
    counter.chmod(0o640)
    monkeypatch.setenv("PIVAN_TASK_CREATED_CHANNEL", str(outbox))
    first = {"task_dir": "epics/E9999-x/T0001-first", "task_id": "T0001", "commit": "1" * 40}
    with counter.open() as previous:
        notify_task_created(tmp_path.resolve(), first, emit_warning)
        assert previous.read() == "7"
    notify_task_created(tmp_path.resolve(), first, emit_warning)
    notify_task_created(tmp_path.resolve(), {**first, "task_id": "T0002", "task_dir": "epics/E9999-x/T0002-b", "commit": "2" * 40}, emit_warning)
    assert [(r["sequence"], r["taskId"]) for r in receipts(outbox)] == [(8, "T0001"), (9, "T0002")]
    assert counter.read_bytes() == b"9" and counter.stat().st_mode & 0o777 == 0o640
    assert lock.stat().st_ino == inode and lock.read_bytes() == b""
    (outbox / "context.json").write_text(json.dumps({"schemaVersion": 1, "origin": "o", "workspaceRoot": "/other"}))
    notify_task_created(tmp_path.resolve(), {**first, "commit": "3" * 40}, emit_warning)
    assert len(receipts(outbox)) == 2


def exhausted():
    clock = FakeClock()
    IndexLockRecovery(mock.Mock(return_value=result()), emit_warning, clock=clock.monotonic, sleep=clock.sleep).stage(["task"])


def diagnosed_push_failure():
    push = CommandResult(["git", "push", "origin", "HEAD:main"], 1, "", "original push error")
    failed = PushFailed(base_sha="base", reservation={"task_dir": "/retained/task"}, commit_sha="kept", push=push)
    with mock.patch.multiple(STUB, ensure_on_main=mock.DEFAULT, creator_name_from_git_config=mock.Mock(return_value="T"),
                             publish_once=mock.Mock(side_effect=failed),
                             fresh_remote_publication=mock.Mock(side_effect=StubError("fetch unavailable"))):
        STUB.publish_with_retries(STUB.workspace / EPIC, "slug", "Title", 1, classification=KINDS)


@pytest.mark.parametrize("kind,produce,fragments", [
    ("lock-exhausted", exhausted, ["owning Git operation", "no Git lock was removed", "git add -- task"]),
    ("push-diagnosis", diagnosed_push_failure, ["original push error", "/retained/task", "commit=kept", "remote=unknown",
                                                "fetch unavailable", "no new reservation", "inspect before another invocation"]),
    ("classification", lambda: rules.require_classification(classification_issue({"workType": " ", "area": "k"})),
     ["classification.workType must be a non-empty string", "supply both --work-type and --area"]),
    ("dirty-worktree", lambda: STUB.ensure_worktree_safe_for_stub(STUB.workspace / EPIC, "new-task"),
     ["working tree has changes", f"{EPIC}/T0001-new-task"]),
    ("pending-collision", lambda: STUB.pending_result(None, A, Path(EPIC), [], conflict=True),
     ["remote task ID collision; exposed identity must not be renumbered"]),
    ("retained-content", None, ["publication blocked", "retained-content-publication-and-primary-reconciliation",
                                "No task reservation or push is authorized"]),
])
def test_operator_wording(kind, produce, fragments, tmp_path):
    if kind == "retained-content":
        world = StubWorkspace(tmp_path)
        content = f"{EPIC}/T0999-retained/content/input.md"
        write_raw(world.ws / content, "authored deliverable\n")
        git(world.ws, "add", "--", content)
        git(world.ws, "commit", "-qm", "Retained fixture content")
        with pytest.raises(StubError) as refusal:
            world.stub.create_and_publish(world.ws / EPIC, "new-task", "New Task", 1, classification=KINDS)
    else:
        status = result(0, "", f"?? {EPIC}/T0001-new-task\n")
        with mock.patch.object(STUB, "run", return_value=status), pytest.raises(StubError) as refusal:
            produce()
    assert all(fragment in str(refusal.value) for fragment in fragments), refusal.value
