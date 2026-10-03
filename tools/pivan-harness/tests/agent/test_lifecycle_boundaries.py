"""T1111: deterministic public-owner counterexamples, never live task fixtures."""
import json
import subprocess
import sys

import pytest

import task_close
import task_completion
import task_evidence
from task_state_io import task_writer
from test_checklist_checkpoint import task
from test_task_evidence import fixture as evidence_fixture, git
from test_task_delivery import fixture, merged_source, metadata
from test_task_close import close_task, finalize
from test_rh_task_finalize import mod as finalizer
from task_delivery import assess


@pytest.fixture(autouse=True)
def isolated_writer(monkeypatch):
    for key in ("PIVAN_TASK_PATH", "PI_SESSION_FILE", "PIVAN_TASK_START_CHANNEL", "PIVAN_TASK_SUCCESSOR_CHANNEL", "PIVAN_WORKSPACE_ROOT"):
        monkeypatch.delenv(key, raising=False)


@pytest.mark.parametrize("change", ["stop", "pause", "cancel", "actor", "writer", "alias", "source", "task"])
def test_changed_admission_after_initial_record_never_spawns(evidence_fixture, monkeypatch, change):
    folder, repo, scratch = evidence_fixture
    marker = scratch / "child-ran"
    original = task_evidence.append

    def append_then_revoke(*args, **kwargs):
        observation = original(*args, **kwargs)
        if args[6] != "incomplete":
            return observation
        with task_writer(folder):
            value = metadata(folder)
            if change in ("stop", "pause"):
                value["scheduler"][change + "Requested"] = True
            elif change == "cancel":
                value["scheduler"]["runState"] = "cancelled"
            elif change == "actor":
                value["scheduler"]["piSession"] = "replacement"
            elif change == "writer":
                monkeypatch.setenv("PI_SESSION_FILE", "/foreign-writer")
            elif change == "alias":
                other = scratch / "other-source"
                subprocess.run(["git", "clone", "--quiet", str(repo), str(other)], check=True)
                alias = scratch / "source-worktrees/fixture"
                alias.unlink()
                alias.symlink_to(other, target_is_directory=True)
            elif change == "source":
                (repo / "source.txt").write_text("changed\n")
                git(repo, "commit", "-am", "changed source")
            (folder / "kanban.json").write_text(json.dumps(value))
        if change == "task":
            old = folder.with_name(folder.name + "-old")
            folder.rename(old)
            import shutil
            shutil.copytree(old, folder)
        return observation

    monkeypatch.setattr(task_evidence, "append", append_then_revoke)
    with pytest.raises((ValueError, OSError)):
        task_evidence.execute(folder, "fixture", "focused", [sys.executable, "-c", f"from pathlib import Path; Path({str(marker)!r}).touch()"], 10)
    assert not marker.exists(), "Rejected admission must prevent the child side effect"
    assert all(o["outcome"] == "incomplete" for o in metadata(folder)["localValidation"]["observations"])


def test_spawn_holds_writer_lease_but_running_child_does_not(evidence_fixture, monkeypatch):
    folder, _, scratch = evidence_fixture
    original = task_evidence.subprocess.Popen
    admitted = []
    def guarded_spawn(argv, *args, **kwargs):
        if kwargs.get("start_new_session"):
            with pytest.raises(ValueError, match="writer busy"):
                with task_writer(folder):
                    pytest.fail("Spawn must be serialized against cooperating writers")
            admitted.append(True)
        return original(argv, *args, **kwargs)
    monkeypatch.setattr(task_evidence.subprocess, "Popen", guarded_spawn)
    # The child acquires the same inode lease after spawn, proving execution
    # does not hold it for the command's lifetime.
    code = "import os,fcntl; fd=os.open(" + repr(str(folder)) + ",os.O_RDONLY); fcntl.flock(fd,fcntl.LOCK_EX); os.close(fd)"
    result = task_evidence.execute(folder, "fixture", "focused", [sys.executable, "-c", code], 10)
    assert admitted == [True] and result["outcome"] == "passed"


def test_initial_observation_cannot_rebind_to_replacement_actor(evidence_fixture, monkeypatch):
    folder, _, scratch = evidence_fixture
    original = task_evidence.append
    marker = scratch / "must-not-run"
    def replace_before_append(*args, **kwargs):
        value = metadata(folder)
        value["scheduler"]["runId"] = "replacement-run"
        (folder / "kanban.json").write_text(json.dumps(value))
        return original(*args, **kwargs)
    monkeypatch.setattr(task_evidence, "append", replace_before_append)
    with pytest.raises(ValueError, match="binding changed"):
        task_evidence.execute(folder, "fixture", "focused", [sys.executable, "-c", f"from pathlib import Path; Path({str(marker)!r}).touch()"], 10)
    assert not marker.exists() and not metadata(folder)["localValidation"]["observations"]


@pytest.mark.parametrize("change", ["stop", "pause", "cancel", "actor"])
def test_fast_exit_revocation_never_records_pass(evidence_fixture, monkeypatch, change):
    folder, _, _ = evidence_fixture
    original = task_evidence.subprocess.Popen

    def exit_then_revoke(argv, *args, **kwargs):
        child = original(argv, *args, **kwargs)
        if kwargs.get("start_new_session"):
            child.wait(timeout=10)
            value = metadata(folder)
            if change in ("stop", "pause"):
                value["scheduler"][change + "Requested"] = True
            elif change == "cancel":
                value["scheduler"]["runState"] = "cancelled"
            else:
                value["scheduler"]["piSession"] = "replacement"
            (folder / "kanban.json").write_text(json.dumps(value))
        return child

    monkeypatch.setattr(task_evidence.subprocess, "Popen", exit_then_revoke)
    try:
        result = task_evidence.execute(folder, "fixture", "focused", [sys.executable, "-c", "pass"], 10)
        assert result["outcome"] == "incomplete"
    except ValueError:
        pass  # A changed identity retains the original incomplete observation.
    assert all(o["outcome"] != "passed" for o in metadata(folder)["localValidation"]["observations"])


@pytest.mark.parametrize("ci", ["pending", "failure", "unknown"])
def test_omitted_recorded_pr_refuses_all_close_callers(fixture, ci):
    folder, _, scratch = fixture
    value, proof = merged_source(fixture)
    value["repositories"][0]["pullRequests"].append({"number": 8, "url": "https://github.com/fixture/fixture/pull/8", "state": "OPEN", "ci": ci, "taskLink": str(folder)})
    (folder / "kanban.json").write_text(json.dumps(value))
    answer = assess(value, folder, "close", pr_items=[proof])
    assert answer["state"] != "eligible"
    assert any(r["code"] == "missing-pr-proof" and r["repository"] == "fixture" and "8" in r["message"] for r in answer["reasons"])
    from kanban_transition import delivery_declaration_reasons
    assert delivery_declaration_reasons(value, folder, "done", [proof])
    path = scratch / "subset.json"
    path.write_text(json.dumps(proof))
    from test_delivery_public_workflow import public
    pending = public(folder, "kanban-terminal-state", str(folder), "--pr-json", str(path))
    assert pending.returncode == 0 and "RESULT: safe-to-continue" in pending.stdout
    assert "https://github.com/fixture/fixture/pull/8" in pending.stdout
    before = (folder / "checklist.md").read_bytes()
    result = finalizer.finalize(finalizer.resolve_context(folder), close_authorized=True, pr_json=path, current_owner="Fixture")
    assert result.closure != "closed"
    assert (folder / "checklist.md").read_bytes() == before
    assert not (folder / "state" / task_close.OPERATION).exists()


@pytest.mark.parametrize("summary", ["OPEN", "CLOSED", "MERGED", None])
def test_complete_same_repository_proof_and_stale_summaries(fixture, summary):
    folder, repo, _ = fixture
    value, proof = merged_source(fixture)
    second = {**proof, "number": 8, "url": "https://github.com/fixture/fixture/pull/8"}
    value["repositories"][0]["pullRequests"].append({"number": 8, "url": second["url"], "state": summary, "ci": "unknown", "taskLink": str(folder)})
    (folder / "kanban.json").write_text(json.dumps(value))
    assert assess(value, folder, "close", pr_items=[proof])["state"] != "eligible"
    assert assess(value, folder, "close", pr_items=[proof, second])["state"] == "eligible"
    # Publication without PR proof is a pre-merge action. Restore the fixture's
    # base before squash; otherwise its advanced squash base correctly needs proof.
    git(repo, "update-ref", "refs/remotes/origin/main", proof["mergeCommit"]["oid"] + "^")
    assert assess(value, folder, "publication")["state"] == "eligible"


def test_duplicate_proof_is_not_complete_delivery(fixture):
    folder, _, _ = fixture
    value, proof = merged_source(fixture)
    assert assess(value, folder, "close", pr_items=[proof, proof])["state"] != "eligible"


def test_public_dry_run_never_calls_registration_or_notification(close_task, monkeypatch):
    def forbidden(*args, **kwargs):
        pytest.fail("Dry-run invoked a mutating or notification path")
    monkeypatch.setattr(finalizer, "register_base_remote_ci", forbidden)
    monkeypatch.setattr(task_completion, "capture", forbidden)
    before = {str(p): p.read_bytes() for p in close_task.parents[2].rglob("*") if p.is_file()}
    assert finalize(close_task, dry_run=True).closure == "dry-run"
    assert before == {str(p): p.read_bytes() for p in close_task.parents[2].rglob("*") if p.is_file()}


@pytest.mark.parametrize("registered", [False, True])
def test_enrolled_merged_pr_public_dry_run_preserves_bytes(fixture, registered):
    from test_delivery_public_workflow import public, prepare_indexes
    folder, _, scratch = fixture
    _, proof = merged_source(fixture)
    prepare_indexes(folder)
    proof["statusCheckRollup"][0]["workflowName"] = "CI"
    path = scratch / "enrolled-proof.json"
    path.write_text(json.dumps(proof))
    if registered:
        result = public(folder, "kanban-remote-ci", "register-pr-json", "--task", str(folder), "--pr-json", str(path), "--kind", "base")
        assert result.returncode == 0, result.stdout + result.stderr
        assert metadata(folder)["remoteCi"]["activeRequests"]
    before = {str(p): p.read_bytes() for p in folder.parents[2].rglob("*") if p.is_file() and ".git" not in p.parts and not p.is_symlink()}
    result = public(folder, "task-finalize", str(folder), "--close-authorized", "--dry-run", "--pr-json", str(path))
    assert result.returncode == 0 and "Closure: dry-run" in result.stdout, result.stdout + result.stderr
    assert before == {str(p): p.read_bytes() for p in folder.parents[2].rglob("*") if p.is_file() and ".git" not in p.parts and not p.is_symlink()}
    result = public(folder, "task-finalize", str(folder), "--close-authorized", "--pr-json", str(path))
    assert result.returncode == 0 and "Closure: closed" in result.stdout, result.stdout + result.stderr
    assert metadata(folder)["remoteCi"]["activeRequests"], "Real close must enroll CI normally"


@pytest.mark.parametrize("boundary", ["prepare", "checklist", "metadata", "verify", "dependents", "index", "receipt-incomplete", "operation-completed", "receipt-closed"])
@pytest.mark.parametrize("after", [False, True])
def test_close_atomic_crash_windows_retain_lock_and_replay(close_task, monkeypatch, boundary, after):
    original = task_close.atomic_text
    fired = False
    def fail_boundary(path, content):
        nonlocal fired
        stage = path.stem
        if path.name == task_close.OPERATION:
            record = json.loads(content)
            stage = "operation-completed" if record["state"] == "completed" else (record["effects"][-1] if record["effects"] else "prepare")
        elif path.name == task_close.RECEIPT:
            stage = "receipt-" + json.loads(content)["closure"]
        if stage == boundary and not fired:
            fired = True
            if after:
                original(path, content)
            raise OSError("injected close boundary")
        original(path, content)
    with monkeypatch.context() as injection:
        injection.setattr(task_close, "atomic_text", fail_boundary)
        with pytest.raises(OSError, match="injected close boundary"):
            finalize(close_task)
    assert fired and (close_task / ".lock").exists()
    assert bool(task_close.completed(close_task)) == (boundary == "receipt-closed" and after)
    assert finalize(close_task, dry_run=True).closure in ("dry-run", "incomplete")
    assert (close_task / ".lock").exists()
    assert finalize(close_task).closure == "closed"
    value = metadata(close_task)
    assert sum(t["toLane"] == "Done" for t in value["transitions"]) == 1
    assert not (close_task / ".lock").exists()


@pytest.mark.parametrize("change", ["foreign-lock", "newer-lock", "metadata", "checklist"])
def test_committed_tail_never_removes_foreign_or_newer_state(close_task, monkeypatch, change):
    with monkeypatch.context() as injection:
        injection.setattr(finalizer, "remove_lock", lambda *a: (_ for _ in ()).throw(OSError("unlock")))
        result = finalize(close_task)
        assert result.closure == "closed" and result.cleanup == "pending"
    if change.endswith("lock"):
        (close_task / ".lock").write_text(json.dumps({"owner": "foreign" if change == "foreign-lock" else "tester", "started": "newer"}))
    elif change == "metadata":
        value = metadata(close_task)
        value["handoffEvidence"] = "newer decision"
        (close_task / "kanban.json").write_text(json.dumps(value))
    else:
        path = close_task / "checklist.md"
        path.write_text(path.read_text() + "\nNewer decision\n")
    before = {p.name: p.read_bytes() for p in close_task.iterdir() if p.is_file()}
    if change == "checklist":
        with pytest.raises(ValueError):
            finalize(close_task)
    else:
        result = finalize(close_task)
        assert result.closure == "closed" and result.cleanup == "refused"
    assert before == {p.name: p.read_bytes() for p in close_task.iterdir() if p.is_file()}


def test_receipt_commit_failure_retains_operational_lock(close_task, monkeypatch):
    original = task_close.atomic_text
    def fail_closed_receipt(path, content):
        if path.name == task_close.RECEIPT and json.loads(content)["closure"] == "closed":
            raise OSError("receipt commit failure")
        original(path, content)
    with monkeypatch.context() as injection:
        injection.setattr(task_close, "atomic_text", fail_closed_receipt)
        with pytest.raises(OSError, match="receipt commit failure"):
            finalize(close_task)
    assert (close_task / ".lock").exists()
    assert not task_close.completed(close_task)
    assert finalize(close_task).closure == "closed"


def test_committed_close_retry_finishes_unlock_without_source_or_notification(close_task, monkeypatch):
    with monkeypatch.context() as injection:
        def fail_unlock(*args):
            raise OSError("unlock failure")
        injection.setattr(finalizer, "remove_lock", fail_unlock)
        result = finalize(close_task)
        assert result.closure == "closed" and result.cleanup == "pending"
    assert task_close.completed(close_task), "Closure must commit before unlock"
    (close_task / "state" / "delivery-facts.json").unlink()
    def forbidden(*args, **kwargs):
        pytest.fail("Committed-tail retry must not reassess, sync or notify")
    monkeypatch.setattr(task_close, "assess", forbidden)
    monkeypatch.setattr(finalizer, "verify_checklist", forbidden)
    monkeypatch.setattr(task_completion, "capture", forbidden)
    before = (close_task / "kanban.json").read_bytes()
    assert finalize(close_task).closure == "closed"
    assert not (close_task / ".lock").exists()
    assert (close_task / "kanban.json").read_bytes() == before
