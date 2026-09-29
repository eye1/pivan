"""Observation is durable even when destructive permission is unavailable."""
import json
import subprocess
import sys
from datetime import timedelta

import pytest

from test_task_retention import NOW, git, retention, workspace
from task_retention_policy import plan_clock


def record(root):
    ledger = json.loads((root / "tmp/.pivan-maintenance/retention-v1.json").read_text())
    return next(iter(ledger["tasks"].values()))


def test_unknown_participant_blocks_effects_not_durable_observation(workspace, monkeypatch):
    root, _, scratch = workspace
    monkeypatch.setattr(retention, "participant_conflict", lambda *_: "unknown participant")
    first = retention.sweep(root, apply=True, now=NOW)
    assert first["counts"]["skipped"] == 1
    assert first["observationPersisted"] is True
    assert record(root)["firstObservedAt"] == retention.iso(NOW)
    again = retention.sweep(root, apply=True, now=NOW + timedelta(days=3))
    assert again["observationPersisted"] is True
    assert record(root)["firstObservedAt"] == retention.iso(NOW)
    assert record(root)["lastObservedAt"] == retention.iso(NOW + timedelta(days=3))
    assert (scratch / "evidence.log").exists()
    assert (scratch / "evidence.pkg").exists()


def test_independent_shared_admission_allows_clock_persistence(workspace):
    root, _, scratch = workspace
    child = subprocess.Popen([sys.executable, "-u", "-c",
        "import fcntl,os,sys; fd=os.open(sys.argv[1],os.O_RDONLY|os.O_DIRECTORY); "
        "fcntl.flock(fd,fcntl.LOCK_SH); print('ready',flush=True); sys.stdin.readline()",
        str(root)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        assert child.stdout.readline().strip() == "ready"
        result = retention.sweep(root, apply=True, now=NOW)
        assert result["observationPersisted"] is True
        assert result["counts"]["skipped"] == 1
        assert "admission busy" in result["items"][0]["reason"]
        assert record(root)["firstObservedAt"] == retention.iso(NOW)
        assert (scratch / "evidence.log").exists()
    finally:
        child.communicate("\n", timeout=10)
        assert child.returncode == 0
    # Re-read persisted state, as a restarted sweep does; age is not reset.
    retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert not scratch.exists()


def terminal_fixture(root, task):
    from test_rh_kanban_remote_ci import canonical
    metadata = canonical()
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "active")
    metadata["currentLane"] = "Done"
    metadata["transitions"] = [{"at": retention.iso(NOW - timedelta(days=8)),
        "fromLane": "Coding", "toLane": "Done", "reason": "close"}]
    (task / "checklist.md").write_text("## Status: ✅ Done\n")
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "terminal boundary")
    return metadata


@pytest.mark.parametrize("field", ["phase", "evidence", "nextAction"])
def test_optional_null_preserves_committed_terminal_proof(workspace, field):
    root, task, _ = workspace
    metadata = terminal_fixture(root, task)
    before = retention.read_task(root, task, NOW)
    metadata["transitions"][-1][field] = None
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "schema-valid optional null")
    after = retention.read_task(root, task, NOW)
    assert after[1]["transitions"][-1]["at"] == before[1]["transitions"][-1]["at"]
    assert plan_clock(*after, None, NOW)[0]["generation"] == plan_clock(*before, None, NOW)[0]["generation"]


def test_meaningful_transition_change_is_not_equivalent(workspace):
    root, task, _ = workspace
    metadata = terminal_fixture(root, task)
    metadata["transitions"][-1]["reason"] = "different lifecycle evidence"
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "meaningful transition change")
    assert retention.read_task(root, task, NOW)[1]["transitions"][-1]["at"] is None


def test_legacy_raw_fingerprint_migrates_without_resetting_grace():
    from task_retention_policy import terminal_generation
    checklist = "## Status: ✅ Done\n"
    metadata = {"schemaVersion": 1, "currentLane": "Done", "transitions": [
        {"at": None, "fromLane": "Coding", "toLane": "Done", "reason": "close",
         "phase": None, "evidence": None, "nextAction": None}]}
    revision = "unchanged-proved-identity"
    _, previous = plan_clock(checklist, metadata, revision, None, NOW)
    previous["generation"] = terminal_generation(checklist, metadata, revision, semantic=False)["generation"]
    decision, migrated = plan_clock(checklist, metadata, revision, previous, NOW + timedelta(days=7))
    assert decision["state"] == "eligible"
    assert migrated["firstObservedAt"] == retention.iso(NOW)
    assert migrated["clockAt"] == previous["clockAt"]
    assert migrated["generation"] != previous["generation"]


def test_restored_semantic_provenance_never_backdates_existing_grace():
    from copy import deepcopy
    from task_retention_policy import terminal_generation
    checklist = "## Status: ✅ Done\n"
    metadata = {"schemaVersion": 1, "currentLane": "Done", "transitions": [
        {"at": retention.iso(NOW - timedelta(days=30)), "fromLane": "Coding",
         "toLane": "Done", "reason": "close", "evidence": None}]}
    demoted = deepcopy(metadata)
    demoted["transitions"][-1]["at"] = None
    _, previous = plan_clock(checklist, demoted, "same-boundary", None, NOW)
    previous["generation"] = terminal_generation(checklist, demoted, "same-boundary", semantic=False)["generation"]
    decision, migrated = plan_clock(checklist, metadata, "same-boundary", previous, NOW + timedelta(days=6))
    assert decision["state"] == "retained"
    assert migrated["clockAt"] == previous["clockAt"]
    assert migrated["firstObservedAt"] == previous["firstObservedAt"]
    assert migrated["clockSource"] == "first-observed grace"
    assert plan_clock(checklist, metadata, "same-boundary", migrated, NOW + timedelta(days=7))[0]["state"] == "eligible"


def test_unrelated_task_admission_preserves_existing_grace(workspace):
    from task_resource_fence import invalidate
    from datetime import datetime, timezone
    root, task, _ = workspace
    now = datetime.now(timezone.utc)
    other = task.parent / "T0002-unrelated"
    other.mkdir()
    (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "unrelated task")
    retention.sweep(root, apply=True, now=now)
    before = record(root)
    invalidate(root, other)
    retention.sweep(root, apply=True, now=now + timedelta(days=1))
    after = record(root)
    assert after["generation"] == before["generation"]
    assert after["firstObservedAt"] == before["firstObservedAt"]
    invalidate(root, task)
    retention.sweep(root, apply=True, now=now + timedelta(days=2))
    assert record(root)["firstObservedAt"] == retention.iso(now + timedelta(days=2))


def test_persistence_failure_does_not_reach_effects(workspace, monkeypatch):
    root, _, scratch = workspace
    def unavailable(*_):
        raise OSError("storage unavailable")
    def forbidden(*_):
        pytest.fail("destructive candidate entered without durable observation")
    monkeypatch.setattr(retention, "persist", unavailable)
    monkeypatch.setattr(retention, "apply_candidate", forbidden)
    with pytest.raises(OSError, match="storage unavailable"):
        retention.sweep(root, apply=True, now=NOW)
    assert (scratch / "evidence.log").exists()
