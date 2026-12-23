from contextlib import nullcontext
from pathlib import Path
from unittest.mock import Mock, call

import pytest

from harness_kit import AGENT
import task_stub_publication as publication
import task_stub_reconcile as reconcile
import task_stub_reservation as reservation
from task_stub_git import CommandResult
from task_stub_rules import StubError, pending_request


WORKSPACE = Path("/fixture")
EPIC = WORKSPACE / "epics/E9999-fixture"
TASK = EPIC / "T0001-task"
BASE, COMMIT, REMOTE = "a" * 40, "b" * 40, "c" * 40
RESERVATION = dict(task_id="T0001", task_dir=str(TASK), version=None, version_dir=str(TASK))
FAILURE = publication.PushFailed(base_sha=BASE, reservation=RESERVATION, commit_sha=COMMIT,
                                 push=CommandResult([], 1, "", "push refusal"))


def command(stdout="", code=0):
    return CommandResult([], code, stdout, "")


def test_reservation_retains_identity_before_exposing_directory(monkeypatch):
    effects = Mock()
    effects.guard.return_value = nullcontext(effects.verify)
    monkeypatch.setattr(reservation, "validate_epic_path", lambda epic: epic)
    monkeypatch.setattr(reservation, "reservation_lock", effects.guard)
    monkeypatch.setattr(reservation, "validate_unique_task_ids", effects.validate)
    monkeypatch.setattr(reservation, "task_dirs_by_id", lambda _: {})
    monkeypatch.setattr(reservation, "read_index_rows", lambda _: {})
    monkeypatch.setattr(reservation, "create_task_directory", effects.create)
    result = reservation.reserve(EPIC, "task", workspace=WORKSPACE, before_create=effects.bind)
    assert result == RESERVATION
    assert effects.mock_calls == [call.guard(EPIC, WORKSPACE), call.validate(EPIC), call.validate(EPIC),
                                  call.verify(), call.bind(RESERVATION), call.verify(), call.create(TASK)]


@pytest.fixture
def publisher():
    return publication.TaskStubPublication(WORKSPACE, AGENT.parent, report=Mock())


def test_missing_classification_does_not_enter_publication(publisher, monkeypatch):
    validate, publish = Mock(), Mock()
    monkeypatch.setattr(publisher, "validate_epic_in_workspace", validate)
    monkeypatch.setattr(publisher, "create_and_publish", publish)
    with pytest.raises(StubError, match=r"classification\.area"):
        publisher.create(EPIC, "task", "Title", 3, classification={"workType": "fix", "area": None})
    validate.assert_not_called()
    publish.assert_not_called()


def test_no_lock_merges_the_pinned_target_without_waiting(publisher, monkeypatch):
    index = WORKSPACE / ".git/index"
    run = Mock(side_effect=[command("main"), command(), command(REMOTE), command(BASE), command(),
                            command(str(index)), command()])
    snapshot, recovery = Mock(), Mock()
    monkeypatch.setattr(publisher, "run", run)
    monkeypatch.setattr(publication, "lock_exists", lambda path: False)
    monkeypatch.setattr(publication, "InitialSyncInputs", snapshot)
    assert publisher.fetch_and_fast_forward_main(recovery) == REMOTE
    snapshot.assert_not_called()
    recovery.wait_before_initial_sync.assert_not_called()
    assert [args[0] for args, _ in run.call_args_list if args[0][:2] == ["git", "merge"]] == [
        ["git", "merge", "--ff-only", REMOTE],
    ]


@pytest.mark.parametrize("mode,output,refusal", [
    ("clean", [command(BASE), command(), command(), command(), command()], None),
    ("parent", [command(REMOTE)], "pre-existing operational ancestry"),
    ("diverged", [command(BASE), command(code=1)], "no longer descends"),
    ("collision", [command(BASE), command(), command("foreign task")], "different publication"),
    ("staged", [command(BASE), command(), command(), command("staged")], "concurrent staging"),
])
def test_reset_requires_ordered_safety_observations(publisher, monkeypatch, mode, output, refusal):
    effects = Mock()
    effects.run.side_effect = output
    monkeypatch.setattr(publisher, "run", effects.run)
    monkeypatch.setattr(publisher, "verify_recovery_inputs", effects.verify)
    monkeypatch.setattr(publisher, "rel", lambda path: path.relative_to(WORKSPACE).as_posix())
    if refusal:
        with pytest.raises(StubError, match=refusal):
            publisher.reset_unpublished(FAILURE, REMOTE, EPIC)
    else:
        publisher.reset_unpublished(FAILURE, REMOTE, EPIC)
    steps = [call.run(["git", "rev-parse", f"{COMMIT}^"]),
             call.run(["git", "merge-base", "--is-ancestor", BASE, REMOTE], check=False),
             call.run(["git", "ls-tree", "-r", REMOTE, "--", TASK.relative_to(WORKSPACE).as_posix()]),
             call.run(["git", "diff", "--cached", "--name-only"]), call.run(["git", "reset", "--keep", REMOTE])]
    assert effects.mock_calls == [call.verify(FAILURE, EPIC), *steps[:len(output)]]
    assert (steps[-1] in effects.mock_calls) is (mode == "clean")


@pytest.mark.parametrize("observation_only", [True, False])
def test_recover_published_revalidates_around_legacy_alignment_only(publisher, monkeypatch, observation_only):
    effects = Mock()
    monkeypatch.setattr(publisher, "run", effects.run)
    monkeypatch.setattr(publisher, "verify_retained_identity", effects.identity)
    monkeypatch.setattr(publisher, "verify_local_preparation", effects.local)
    monkeypatch.setattr(publisher, "verify_recovery_inputs", effects.align)
    monkeypatch.setattr(publisher, "rel", lambda path: path.relative_to(WORKSPACE).as_posix())
    monkeypatch.setattr(publication, "harness_python", lambda: "fixture-python")
    recovered = publisher.recover_published(FAILURE, REMOTE, EPIC, observation_only=observation_only)
    assert recovered["commit"] == COMMIT and recovered["push_status"] == "pushed"
    if observation_only:
        assert recovered["publication"]["localAlignment"] == "preserved"
        assert effects.mock_calls == [call.identity(FAILURE, REMOTE, EPIC), call.local(FAILURE)]
    else:
        assert "publication" not in recovered
        assert effects.mock_calls == [call.identity(FAILURE, REMOTE, EPIC), call.align(FAILURE, EPIC),
                                      call.run(["git", "merge", "--ff-only", REMOTE]),
                                      call.run(["fixture-python", str(publisher.checklist_script), "verify",
                                                (TASK / "checklist.md").relative_to(WORKSPACE).as_posix()]),
                                      call.align(FAILURE, EPIC, REMOTE)]


def test_existing_claim_observes_original_pending_request_without_another_effect(publisher, monkeypatch):
    path = WORKSPACE / "outbox" / f"pending-{COMMIT}.json"
    saved = pending_request(RESERVATION, COMMIT, BASE, [], None, str(WORKSPACE), [1, 2], "push refusal")
    effects = Mock()
    effects.read.return_value = saved
    effects.prepare.return_value = (1, 2)
    effects.remote.return_value = (REMOTE, False)
    effects.run.return_value = command()
    effects.exists.side_effect = lambda candidate: candidate.name.startswith("pending-claim-")
    monkeypatch.setattr(reconcile, "read_publication_json", effects.read)
    monkeypatch.setattr(reconcile, "record_exists", effects.exists)
    monkeypatch.setattr(reconcile, "retain_publication_json", effects.write)
    monkeypatch.setattr(publisher, "verify_local_preparation", effects.prepare)
    monkeypatch.setattr(publisher, "fresh_remote_publication", effects.remote)
    monkeypatch.setattr(publisher, "run", effects.run)
    monkeypatch.setattr(publisher, "rel", lambda path: path.relative_to(WORKSPACE).as_posix())
    outcome = publisher._reconcile_pending(path, publish=True)
    assert outcome["commit"] == COMMIT and outcome["publication"]["handoff"] == "unknown"
    assert [entry[0] for entry in effects.mock_calls] == ["read", "prepare", "remote", "run", "run", "exists", "exists"]
    assert effects.run.call_args_list == [
        call(["git", "log", "--format=%H", "--full-history", "--diff-filter=A", "--no-renames", f"{BASE}..{REMOTE}",
              "--", "epics/E9999-fixture/T0001-task/checklist.md"]),
        call(["git", "ls-tree", "-d", "--name-only", f"{REMOTE}:epics/E9999-fixture"]),
    ]
    effects.write.assert_not_called()


def test_attempt_without_prepared_proof_observes_without_git_or_new_allocation(publisher, monkeypatch):
    attempt = "d" * 32
    directory = WORKSPACE / "outbox"
    path = directory / "creation-attempts" / f"attempt-{attempt}.json"
    saved = dict(schemaVersion=1, type="task-creation-attempt", attemptId=attempt, workspaceRoot=str(WORKSPACE),
                 origin=None, reservation=RESERVATION, base=BASE, admitted=BASE, creator="Fixture", createdAt="time")
    effects = Mock()
    effects.directory.return_value = directory, None
    effects.read.return_value = saved
    effects.exists.return_value = False
    monkeypatch.setattr(reconcile, "read_publication_json", effects.read)
    monkeypatch.setattr(reconcile, "canonical_path", lambda candidate: candidate)
    monkeypatch.setattr(reconcile, "redirected", lambda _: False)
    for module in (publication, reconcile):
        monkeypatch.setattr(module, "record_exists", effects.exists)
        monkeypatch.setattr(module, "retain_publication_json", effects.write)
    monkeypatch.setattr(publisher, "creation_attempt_directory", effects.directory)
    monkeypatch.setattr(publisher, "run", effects.run)
    result = publisher.reconcile_creation_attempt_under_lock(path)
    assert result["commit"] is None and result["publication"]["state"] == "uncertain"
    assert result["publication"]["requestPath"] == str(path)
    assert effects.mock_calls == [
        call.read(path), call.directory(), call.exists(path.with_stem(path.stem + "-failure")),
        call.exists(path.with_stem(path.stem + "-failure")),
        call.write(path.with_stem(path.stem + "-failure"), {"failure": "creation interrupted"}),
        call.exists(path.with_stem(path.stem + "-bound")),
    ]


def test_non_summary_edit_stops_before_cached_diff_after_first_unsafe_observation(publisher, monkeypatch):
    run = Mock(side_effect=[command(" M README.md\n"), command("+foreign text\n")])
    monkeypatch.setattr(publisher, "run", run)
    monkeypatch.setattr(publisher, "rel", lambda path: path.relative_to(WORKSPACE).as_posix())
    with pytest.raises(StubError, match="working tree has changes"):
        publisher.ensure_worktree_safe_for_stub(EPIC, "task")
    assert run.call_args_list == [call(["git", "status", "--porcelain=v1", "--untracked-files=all"]),
                                  call(["git", "diff", "--", "README.md"], check=False)]
