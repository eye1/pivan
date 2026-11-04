"""Synthetic allocated-category observations, never live retention effects."""
import json
import os

import pytest
from test_task_retention import workspace  # noqa: F401
from task_scratch_categories import verify, receipt_name, resolve
import storage_disposable as storage


def contents(root):
    return {str(path.relative_to(root)): path.read_bytes() for path in root.rglob("*")
            if path.is_file() and not path.is_symlink()}


def test_no_state_is_allocated_by_empty_read(workspace):
    root, _, _ = workspace
    before = contents(root)
    assert storage.inventory(root) == {"targets": [], "complete": True}
    assert contents(root) == before
    assert not (root / "tmp/.pivan-maintenance").exists()


def test_current_and_historical_marker_proof_are_disposable_without_writes(workspace):
    root, task, scratch = workspace
    scratch.chmod(0o700)
    target = resolve(task, "disposable", create=True)
    (target / "build").write_bytes(b"rebuildable")
    (scratch / "source-worktree").symlink_to(root / "epics")
    orphan = scratch / "other/disposable"
    orphan.mkdir(parents=True)
    (orphan / "old").write_text("unclassified")
    before = contents(root)
    result = storage.inventory(root)
    assert result == {"targets": [{"path": str(target), "device": target.stat().st_dev, "inode": target.stat().st_ino}], "complete": True}
    assert contents(root) == before
    proof = verify(task, "disposable")
    (target / (".pivan-category-" + proof["marker"]["name"])).write_bytes(b"preserve-recovery-v1\n")
    before = contents(root)
    assert storage.inventory(root) == result
    assert contents(root) == before


@pytest.mark.parametrize("damage", ["missing", "foreign", "replacement", "marker", "receipt-alias"])
def test_unverifiable_allocations_stay_default(workspace, damage):
    root, task, scratch = workspace
    scratch.chmod(0o700)
    target = resolve(task, "disposable", create=True)
    receipt = root / "tmp/.pivan-maintenance" / receipt_name(task, "disposable")
    data = json.loads(receipt.read_text())
    if damage == "missing":
        receipt.unlink()
    elif damage == "foreign":
        data["paths"]["task"] = str(root / "outside")
        receipt.write_text(json.dumps(data))
    elif damage == "replacement":
        target.rename(scratch / "original")
        target.mkdir(mode=0o700)
    elif damage == "receipt-alias":
        saved = receipt.with_suffix(".saved")
        receipt.rename(saved)
        receipt.symlink_to(saved)
    else:
        (target / (".pivan-category-" + data["marker"]["name"])).unlink()
    before = contents(root)
    assert storage.inventory(root) == {"targets": [], "complete": True}
    assert contents(root) == before


def test_bounded_inventory_is_explicitly_incomplete(workspace, monkeypatch):
    root, task, scratch = workspace
    scratch.chmod(0o700)
    resolve(task, "disposable", create=True)
    monkeypatch.setattr(storage, "MAX_RECEIPTS", 0)
    before = contents(root)
    assert storage.inventory(root) == {"targets": [], "complete": False}
    assert contents(root) == before
