"""Ordinary v3 finalization, interrupted tail and post-cleanup read-only truth."""
import json

import pytest
from test_rh_task_finalize import mod as finalizer, make_workspace
from task_delivery import record_facts
import task_close
import task_completion


@pytest.fixture
def close_task(tmp_path, monkeypatch):
    monkeypatch.delenv("PIVAN_TASK_PATH", raising=False)
    monkeypatch.delenv("PI_SESSION_FILE", raising=False)
    monkeypatch.delenv("PIVAN_TASK_START_CHANNEL", raising=False)
    monkeypatch.delenv("PIVAN_TASK_SUCCESSOR_CHANNEL", raising=False)
    task = make_workspace(tmp_path, kanban=True)
    path = task / "kanban.json"
    metadata = json.loads(path.read_text())
    metadata.update(schemaVersion=3, phaseDeclaredAt="2026-09-27T10:00:00Z", currentLane="QA", substate="Working",
                    localValidation={"version":2,"legacyFailure":None,"requirements":[],"observations":[]})
    metadata["scheduler"].update(runState="running", taskPath=str(task))
    path.write_text(json.dumps(metadata))
    record_facts(task, {"repositories": {}, "noSource": "Disposable docs-only task; checklist verification and progress sync are complete textual proof; no source, PR, release fragment or visual surface applies."})
    return task


def finalize(task, **kwargs):
    return finalizer.finalize(finalizer.resolve_context(task), close_authorized=True, current_owner="tester", **kwargs)


def test_normal_close_needs_no_succeeded_declaration_or_notification_channel(close_task):
    task = close_task
    before = json.loads((task / "kanban.json").read_text())["scheduler"]
    result = finalize(task)
    assert result.outcome == "finalized", result
    assert result.closure == "closed"
    assert result.acknowledgment == "not-applicable"
    assert not (task / ".lock").exists()
    assert task_close.completed(task)["closure"] == "closed"
    assert all((task / "state" / name).is_file() for name in ("delivery-facts.json", "close-operation.json", "closure.json"))
    assert not any((task / name).exists() for name in ("delivery-facts.json", "close-operation.json", "closure.json"))
    assert json.loads((task / "kanban.json").read_text())["scheduler"] == before
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    assert "✅ Done" in (task.parent / "INDEX.md").read_text()


def test_invalidated_channel_does_not_prevent_close_or_mint_launch(close_task, monkeypatch):
    monkeypatch.setattr(task_completion, "capture", lambda *a: (_ for _ in ()).throw(ValueError("invalidated")))
    def forbidden(*args):
        pytest.fail("Unavailable native context must not publish/launch")
    monkeypatch.setattr(task_completion, "acknowledge", forbidden)
    result = finalize(close_task)
    assert result.closure == "closed" and result.acknowledgment == "unavailable"
    assert result.outcome == "finalized"


def test_completed_close_is_read_only_after_evidence_cleanup(close_task, monkeypatch):
    assert finalize(close_task).closure == "closed"
    (close_task / "state" / "delivery-facts.json").unlink()
    before = {p.name: p.read_bytes() for p in close_task.iterdir() if p.is_file()}
    def forbidden(*args, **kwargs):
        pytest.fail("Repeated close must not rerun evidence, sync, notification or effects")
    monkeypatch.setattr(finalizer, "verify_checklist", forbidden)
    monkeypatch.setattr(finalizer, "run_index_row_sync", forbidden)
    monkeypatch.setattr(task_completion, "capture", forbidden)
    assert finalize(close_task).closure == "closed"
    assert before == {p.name: p.read_bytes() for p in close_task.iterdir() if p.is_file()}


def test_failed_index_tail_retains_lock_and_retries_without_duplicate_close(close_task, monkeypatch):
    task = close_task
    with monkeypatch.context() as injection:
        injection.setattr(finalizer, "run_index_row_sync", lambda *a: False)
        result = finalize(task)
    assert result.closure == "incomplete" and result.outcome == "failed"
    assert (task / ".lock").exists()
    assert not task_close.completed(task)
    before = json.loads((task / "kanban.json").read_text())
    result = finalize(task)
    assert result.closure == "closed", result
    assert json.loads((task / "kanban.json").read_text()) == before
    assert len([t for t in before["transitions"] if t["toLane"] == "Done"]) == 1
    assert not (task / ".lock").exists()


def test_newer_conflicting_edits_are_never_rolled_back(close_task, monkeypatch):
    with monkeypatch.context() as injection:
        injection.setattr(finalizer, "run_index_row_sync", lambda *a: False)
        assert finalize(close_task).closure == "incomplete"
    path = close_task / "checklist.md"
    path.write_text(path.read_text() + "\nNewer conflicting operator decision\n")
    before = path.read_bytes()
    with pytest.raises(ValueError, match="newer task edits"):
        finalize(close_task)
    assert path.read_bytes() == before
    assert (close_task / ".lock").exists()


def test_standalone_without_scheduler_needs_no_invented_native_session(close_task):
    path = close_task / "kanban.json"
    metadata = json.loads(path.read_text())
    metadata["scheduler"] = None
    path.write_text(json.dumps(metadata))
    record_facts(close_task, {"repositories": {}, "noSource": "Standalone textual task; no repository, check execution, native session or PR applies."})
    answer = finalize(close_task)
    assert answer.closure == "closed", answer
    assert json.loads(path.read_text())["scheduler"] is None


def test_foreign_scheduler_identity_is_not_close_authority(close_task):
    path = close_task / "kanban.json"
    metadata = json.loads(path.read_text())
    metadata["scheduler"]["taskPath"] += "-foreign"
    path.write_text(json.dumps(metadata))
    with pytest.raises(ValueError, match="task identity"):
        finalize(close_task)
    assert not (close_task / "state" / task_close.OPERATION).exists()
    assert "## Status: 🟡 In progress" in (close_task / "checklist.md").read_text()


def test_notes_and_fenced_status_blocker_examples_do_not_change_real_verdict(close_task):
    checklist = close_task / "checklist.md"
    checklist.write_text(checklist.read_text() + "\n## Notes\n\nBlocked by: E9999/T0998 — historical explanation only\n\n```markdown\n## Status: ❌ Cancelled\nBlocked by: E9999/T0998 — code example\n```\n")
    assert finalize(close_task).closure == "closed"


def test_missing_authority_and_foreign_lock_cannot_start_close(close_task):
    ctx = finalizer.resolve_context(close_task)
    assert finalizer.finalize(ctx, close_authorized=False, current_owner="tester").outcome == "needs-operator"
    assert not (close_task / "state" / task_close.OPERATION).exists()
    (close_task / ".lock").write_text('{"owner":"foreign"}')
    assert finalize(close_task).outcome == "blocked"
    assert not (close_task / "state" / task_close.OPERATION).exists()
