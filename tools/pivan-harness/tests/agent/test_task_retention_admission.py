"""Bounded scratch cleanup releases admission before finishing large trees."""
import json
import os
import subprocess
import sys
from datetime import timedelta

import pytest

from test_task_retention import NOW, git, retention, workspace
from task_resource_fence import admission
import task_retention_scratch as scratch_ops


def shared_probe(root):
    """Independent open-file description/process, not a reentrant in-process mock."""
    return subprocess.run([
        sys.executable, "-c",
        "import os,fcntl,sys; fd=os.open(sys.argv[1],os.O_RDONLY|os.O_DIRECTORY); "
        "fcntl.flock(fd,fcntl.LOCK_SH|fcntl.LOCK_NB); os.close(fd)", str(root),
    ], capture_output=True, timeout=10, check=False).returncode


def populate(scratch, count):
    for index in range(count):
        (scratch / f"temporary-{index:04}.log").write_text("scratch")


def test_large_tree_releases_admission_and_eventually_completes(workspace, monkeypatch):
    root, _, scratch = workspace
    (scratch / "evidence.pkg").unlink()
    populate(scratch, scratch_ops.MAX_REMOVALS * 2)
    # Count-bound evidence is independent of machine/test-runner speed.
    monkeypatch.setattr(scratch_ops.time, "monotonic", lambda: 0)
    calls = []
    original = retention.read_task

    def read(*args, **kwargs):
        calls.append(args)
        return original(*args, **kwargs)

    monkeypatch.setattr(retention, "read_task", read)
    first = retention.sweep(root, apply=True, now=NOW)
    row = first["items"][0]
    assert row["cleanupDeferred"] is True
    assert row["state"] == "retained"
    assert row["removedScratchEntries"] == scratch_ops.MAX_REMOVALS
    assert len(calls) <= scratch_ops.MAX_REMOVALS + 5
    assert scratch.exists() and list(scratch.iterdir())
    assert shared_probe(root) == 0
    with admission(root, exclusive=True):
        assert shared_probe(root) != 0  # Probe is sensitive to the actual lease.
    second = retention.sweep(root, apply=True, now=NOW)
    assert second["items"][0]["cleanupDeferred"] is True
    assert shared_probe(root) == 0
    third = retention.sweep(root, apply=True, now=NOW)
    assert third["counts"]["deleted"] == 1
    assert third["items"][0]["cleanupDeferred"] is False
    assert not scratch.exists()


def test_partial_slice_ends_entire_sweep_not_just_candidate(workspace, monkeypatch):
    root, task, scratch = workspace
    populate(scratch, scratch_ops.MAX_REMOVALS + 1)
    second = task.parent / "T0002-other"
    second.mkdir()
    (second / "checklist.md").write_text("## Status: ✅ Done\n")
    other_scratch = scratch.parent / "T0002"
    other_scratch.mkdir()
    (other_scratch / "keep-until-next-sweep.log").write_text("ordinary scratch")
    git(root, "add", ".")
    git(root, "commit", "-m", "second task")
    monkeypatch.setattr(scratch_ops.time, "monotonic", lambda: 0)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["items"][0]["cleanupDeferred"] is True
    assert result["items"][1]["state"] == "eligible"
    assert (other_scratch / "keep-until-next-sweep.log").exists()
    ledger = json.loads((root / "tmp/.pivan-maintenance/retention-v1.json").read_text())
    assert ledger["lastSweep"]["items"][0]["cleanupDeferred"] is True
    assert shared_probe(root) == 0


@pytest.mark.parametrize("change", ["reopen", "lock", "tracked", "live", "cancel"])
def test_next_slice_revalidates_authority(workspace, monkeypatch, change):
    root, task, scratch = workspace
    populate(scratch, scratch_ops.MAX_REMOVALS + 1)
    monkeypatch.setattr(scratch_ops.time, "monotonic", lambda: 0)
    assert retention.sweep(root, apply=True, now=NOW)["items"][0]["cleanupDeferred"]
    remaining = set(scratch.iterdir())
    if change == "reopen":
        (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        git(root, "add", ".")
        git(root, "commit", "-m", "reopen between slices")
    elif change == "lock":
        (task / ".lock").write_text("execution")
    elif change == "tracked":
        git(root, "add", "-f", str(scratch / "evidence.pkg"))
        git(root, "commit", "-m", "protect remaining resource")
    elif change == "live":
        monkeypatch.setattr(retention, "live_use", lambda *_: "new live participant")
    else:
        retention.cancel()
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["deleted"] == 0
    assert all(path.exists() for path in remaining)
    assert shared_probe(root) == 0


def test_expired_scratch_is_also_bounded_and_guarded(workspace, monkeypatch):
    root, _, scratch = workspace
    monkeypatch.setattr(scratch_ops.time, "monotonic", lambda: 0)
    retention.sweep(root, apply=True, now=NOW)
    for index in range(scratch_ops.MAX_REMOVALS + 1):
        (scratch / f"installer-{index:04}.pkg").write_text("expired installer")
    first = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    row = first["items"][0]
    assert row["stage"] == "expiry"
    assert row["cleanupDeferred"] is True
    assert row["removedScratchEntries"] == scratch_ops.MAX_REMOVALS
    assert row["retainedDistributionEntries"] == 0
    assert scratch.exists() and shared_probe(root) == 0
    second = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert second["counts"]["deleted"] == 1
    assert not scratch.exists()


def test_time_budget_yields_after_one_slow_guard_without_skipping_proof(workspace, monkeypatch):
    _, _, scratch = workspace
    (scratch / "evidence.pkg").unlink()
    populate(scratch, 3)
    clock, guards = [0.0], []
    monkeypatch.setattr(scratch_ops.time, "monotonic", lambda: clock[0])

    def guard(pins):
        guards.append(pins)
        clock[0] += scratch_ops.SLICE_SECONDS * 2

    parent = os.open(scratch.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        result = scratch_ops.remove_at(parent, scratch.name, scratch.stat().st_dev, guard)
    finally:
        os.close(parent)
    assert result["cleanupDeferred"] is True
    assert result["removedScratchEntries"] == 1
    assert len(guards) == 1
    assert len(list(scratch.iterdir())) == 3


def test_empty_root_removal_consumes_budget_and_nested_directories_resume(workspace, monkeypatch):
    root, _, scratch = workspace
    for path in scratch.iterdir():
        path.unlink()
    nested = scratch / "nested"
    nested.mkdir()
    (nested / "log").write_text("scratch")
    monkeypatch.setattr(scratch_ops, "MAX_REMOVALS", 1)
    monkeypatch.setattr(scratch_ops.time, "monotonic", lambda: 0)
    for expected in (nested, scratch):
        row = retention.sweep(root, apply=True, now=NOW)["items"][0]
        assert row["removedScratchEntries"] == 1
        assert row["cleanupDeferred"] is True
        assert expected.exists()
        assert shared_probe(root) == 0
    row = retention.sweep(root, apply=True, now=NOW)["items"][0]
    assert row["removedScratchEntries"] == 1
    assert row["cleanupDeferred"] is False
    assert not scratch.exists()


def test_expiry_rejects_receipt_recreated_after_its_own_unlink(workspace, monkeypatch):
    _, _, scratch = workspace
    for path in scratch.iterdir():
        path.unlink()
    receipt = scratch / "distributions-v1.json"
    receipt.write_text('{"schemaVersion":1,"paths":[]}')
    (scratch / "z.log").write_text("must survive race")
    monkeypatch.setattr(scratch_ops.time, "monotonic", lambda: 0)
    calls = []

    def guard(pins):
        calls.append(pins)
        if len(calls) == 2:
            receipt.write_text('{"schemaVersion":1,"paths":["z.log"]}')

    parent = os.open(scratch.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        with pytest.raises(ValueError, match="classification changed"):
            scratch_ops.remove_at(parent, scratch.name, scratch.stat().st_dev,
                                  guard, retain_distributions=False)
    finally:
        os.close(parent)
    assert (scratch / "z.log").exists()
    assert receipt.exists()


def test_partial_ordinary_cleanup_never_claims_distribution_cleanup_complete(workspace, monkeypatch):
    root, _, scratch = workspace
    populate(scratch, scratch_ops.MAX_REMOVALS + 1)
    monkeypatch.setattr(scratch_ops.time, "monotonic", lambda: 0)
    row = retention.sweep(root, apply=True, now=NOW)["items"][0]
    assert row["cleanupDeferred"] is True
    assert row["state"] == "retained"
    assert "remaining entries deferred" in row["reason"]
    assert row["retainedDistributionEntries"] == 1
    assert (scratch / "evidence.pkg").exists()
