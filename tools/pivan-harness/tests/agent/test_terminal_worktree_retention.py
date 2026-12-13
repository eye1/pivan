from datetime import timedelta
import json

import pytest

from harness_kit import build_task, write_raw
from retention_workspace import NOW, git, retention
from test_scheduled_worktrees import positive_ci
import task_retention_policy as policy
import task_retention_scheduled as scheduled
import task_retention_worktrees as worktrees


def close(root, task, metadata, at, status="✅ Done"):
    def commit_preserving_historical_board(owner_status, closed_at=None):
        marks = (("x" if closed_at else " ", "Fixture work complete."),)
        build_task(task, status=owner_status, closed_at=closed_at, items=marks, index_task=False)
        write_raw(task / "kanban.json", json.dumps(metadata))
        git(root, "add", ".")
        git(root, "commit", "-m", "fixture CI/lifecycle")

    metadata.update(currentLane="Coding", substate="Running", transitions=[])
    commit_preserving_historical_board("🟡 In progress")
    lane = "Done" if status == "✅ Done" else "Cancelled"
    metadata.update(currentLane=lane, substate="Complete" if lane == "Done" else "Cancelled", transitions=[
        {"fromLane": "Coding", "toLane": lane, "at": policy.iso(at), "reason": "fixture close"},
    ])
    commit_preserving_historical_board(status, policy.iso(at))


@pytest.mark.parametrize("status", ["✅ Done", "❌ Cancelled"])
@pytest.mark.parametrize("ci", ["success", "failure", "pending", "missing"])
def test_committed_closure_boundary_ignores_ci(resources, status, ci):
    root, task, scratch, primary, path, metadata = resources
    if ci != "missing":
        positive_ci(task, path, metadata)
        entry = metadata["remoteCi"]["runHistory"][0]
        if ci != "success":
            entry["conclusion"] = "failure" if ci == "failure" else None
            entry["status"] = "completed" if ci == "failure" else "in_progress"
            entry["checks"][0].update(conclusion=entry["conclusion"], status=entry["status"])
    close(root, task, metadata, NOW, status)
    original = (task / "kanban.json").read_bytes()
    refs = git(primary, "show-ref")
    outside = root.parent / "outside.txt"
    outside.write_text("protected outside")
    before = retention.sweep(root, apply=True, now=NOW + timedelta(seconds=21599))
    row = next(row for row in before["items"] if row.get("resource") == "worktree")
    assert row["state"] == "retained" and row["reason"] == "current canonical Closed at", before
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert result["counts"]["deleted"] == 1, result
    assert not path.exists() and scratch.exists()
    assert git(primary, "show-ref") == refs
    assert (task / "kanban.json").read_bytes() == original
    assert outside.read_text() == "protected outside"


def test_legacy_physical_records_preserved_but_never_inherited(resources):
    root, task, scratch, _, path, metadata = resources
    resource = worktrees.associated(root, task, metadata, scratch)[0]
    proof = worktrees.inspect(root, task, resource, retention.canonical_tasks(root), scheduled=True)
    identity = scheduled.physical_identity(resource, proof)
    legacy = {identity: {"clockAt": policy.iso(NOW - timedelta(days=30)),
        "createdAt": policy.iso(NOW - timedelta(days=30)), "clockSource": "physical creation",
        "firstObservedAt": policy.iso(NOW - timedelta(days=20)),
        "lastObservedAt": policy.iso(NOW - timedelta(days=10)), "target": str(path)}}
    state = root / "scratch.noindex/.pivan-maintenance"
    state.mkdir(exist_ok=True)
    ledger_path = state / "retention-v1.json"
    grace = {"task": str(task.relative_to(root)), "target": str(path),
             "generation": "a" * 64, "terminalAt": None,
             "clockSource": "first-observed grace", "clockAt": policy.iso(NOW - timedelta(days=30)),
             "firstObservedAt": policy.iso(NOW - timedelta(days=30)), "lastObservedAt": policy.iso(NOW)}
    ledger_path.write_text(json.dumps({"schemaVersion": 1, "workspace": str(root),
        "tasks": {}, "worktrees": legacy, "worktreeTerminals": {identity: grace}, "reports": []}))
    checklist = task / "checklist.md"
    dated = checklist.read_text()
    write_raw(checklist, "## Status: ✅ Done\n")
    undated = retention.sweep(root, apply=True, now=NOW)
    assert path.exists() and undated["counts"]["deleted"] == 0
    assert any(row.get("target") == str(path) and row["state"] == "skipped" and "Closed at" in row["reason"]
               for row in undated["items"]), undated
    assert retention.read_ledger(root)["worktreeTerminals"][identity] == grace
    checklist.write_text(dated)
    result = retention.sweep(root, apply=True, now=NOW)
    assert path.exists() and result["counts"]["deleted"] == 0
    ledger = retention.read_ledger(root)
    assert ledger["worktrees"] == legacy
    assert ledger["worktreeTerminals"][identity]["clockAt"] == policy.iso(NOW)
    legacy[identity]["clockAt"] = policy.iso(NOW)
    ledger["worktrees"] = legacy
    ledger_path.write_text(json.dumps(ledger))
    original = ledger_path.read_bytes()
    with pytest.raises(ValueError, match="corrupt physical"):
        retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert path.exists() and ledger_path.read_bytes() == original


def test_unreadable_interval_invalidates_old_terminal_permission(resources):
    root, task, scratch, _, path, metadata = resources
    close(root, task, metadata, NOW)
    retention.sweep(root, apply=True, now=NOW)
    original = (task / "checklist.md").read_text()
    write_raw(task / "checklist.md", "uncommitted uncertain state")
    retention.sweep(root, apply=True, now=NOW + timedelta(hours=5))
    (task / "checklist.md").write_text(original)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert not path.exists() and result["counts"]["deleted"] == 1
    row = next(row for row in result["items"] if row.get("resource") == "worktree")
    assert row.get("eligibleAt") == policy.iso(NOW + timedelta(hours=6)), result


@pytest.mark.parametrize("change", ["head", "reclose", "future-admission"])
def test_effect_revalidates_planned_head_and_generation(resources, monkeypatch, change):
    root, task, scratch, _, path, metadata = resources
    close(root, task, metadata, NOW - timedelta(hours=6))
    original = scheduled.apply
    def racing_apply(*args, **kwargs):
        if change == "head":
            (path / "source.txt").write_text("late commit")
            git(path, "commit", "-am", "late commit")
        elif change == "reclose":
            close(root, task, metadata, NOW)
        else:
            state = root / "scratch.noindex/.pivan-maintenance/E0005-T0001-generation.json"
            state.write_text(json.dumps({"at": policy.iso(NOW + timedelta(hours=1)), "token": "new"}))
        return original(*args, **kwargs)
    monkeypatch.setattr(scheduled, "apply", racing_apply)
    result = retention.sweep(root, apply=True, now=NOW)
    assert scratch.exists()
    row = next(row for row in result["items"] if row.get("resource") == "worktree")
    assert not path.exists() and row["state"] == "deleted", result
