"""New disposable fixture allocations only; no live maintenance effects."""
from datetime import timedelta
import json
import os
import stat

import pytest

from test_task_retention import workspace, NOW, retention  # noqa: F401
from test_scratch_expiry import closed
from task_scratch import task_scratch_path
from task_scratch_categories import resolve, verify, receipt_name


def categories(workspace):
    root, task, scratch, _ = closed(workspace, NOW)
    scratch.chmod(0o700)
    evidence = resolve(task, "evidence", create=True)
    disposable = resolve(task, "disposable", create=True)
    (evidence / "log").write_text("recovery")
    (disposable / "binary").write_text("rebuildable")
    return root, task, scratch, evidence, disposable


def test_resolution_is_read_only_private_and_root_compatible(workspace):
    root, task, scratch = workspace
    before = set(scratch.iterdir())
    assert resolve(task, "evidence") == scratch / "evidence"
    assert set(scratch.iterdir()) == before
    assert not (root / "tmp/.pivan-maintenance").exists()
    scratch.chmod(0o700)
    for category in ("evidence", "disposable"):
        target = task_scratch_path(task, create=True, category=category)
        assert stat.S_IMODE(target.stat().st_mode) == 0o700
        assert task_scratch_path(task, create=True, category=category) == target
        verify(task, category)
    assert task_scratch_path(task) == scratch
    for category in ("unknown", "../disposable", "/disposable", ""):
        with pytest.raises(ValueError):
            resolve(task, category, create=True)


@pytest.mark.parametrize("seconds,deleted", [(21599.999999, False), (21600, True), (21600.000001, True), (172800, True)])
def test_disposable_six_hours_evidence_survives_48_hours(workspace, seconds, deleted):
    root, task, scratch, evidence, disposable = categories(workspace)
    outside = root / "outside"
    outside.mkdir()
    (outside / "sentinel").write_text("outside")
    (disposable / "source-alias").symlink_to(outside, target_is_directory=True)
    (scratch / "source-worktree").symlink_to(outside, target_is_directory=True)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(seconds=seconds))
    assert disposable.exists() != deleted, result
    assert (evidence / "log").read_text() == "recovery"
    assert (scratch / "evidence.log").exists()
    assert (scratch / "source-worktree").is_symlink()
    assert (outside / "sentinel").read_text() == "outside"
    assert task.exists()


@pytest.mark.parametrize("seconds,exists", [(604799.999999, True), (604800, False), (604800.000001, False)])
def test_default_evidence_seven_days(workspace, seconds, exists):
    root, _, scratch, evidence, _ = categories(workspace)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(seconds=seconds))
    assert scratch.exists() == exists, result
    assert evidence.exists() == exists


@pytest.mark.parametrize("damage", ["missing", "forged", "stale", "marker", "hardlink", "foreign"])
def test_invalid_classification_never_shortens_age(workspace, damage):
    root, task, scratch, evidence, disposable = categories(workspace)
    receipt = root / "tmp/.pivan-maintenance" / receipt_name(task, "disposable")
    data = json.loads(receipt.read_text())
    if damage == "missing":
        receipt.unlink()
    elif damage == "forged":
        data["exclusive"] = "true"
        receipt.write_text(json.dumps(data))
    elif damage == "foreign":
        data["paths"]["task"] += "-foreign"
        receipt.write_text(json.dumps(data))
    elif damage == "stale":
        disposable.rename(scratch / "old-disposable")
        disposable.mkdir(mode=0o700)
        (disposable / "sentinel").write_text("unclassified")
    else:
        marker = disposable / (".pivan-category-" + data["marker"]["name"])
        if damage == "marker":
            marker.unlink()
        else:
            os.link(marker, scratch / "linked-marker")
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=48))
    assert disposable.exists() and evidence.exists(), result
    assert any(row.get("category") == "disposable" and row["state"] == "skipped" for row in result["items"])
    with pytest.raises((OSError, ValueError)):
        resolve(task, "disposable", create=True)


def test_named_collision_and_nonprivate_root_preserved(workspace):
    _, task, scratch = workspace
    scratch.chmod(0o700)
    target = scratch / "disposable"
    target.mkdir(mode=0o700)
    (target / "old").write_text("unclassified")
    with pytest.raises((OSError, ValueError)):
        resolve(task, "disposable", create=True)
    assert (target / "old").read_text() == "unclassified"
    scratch.chmod(0o755)
    evidence = resolve(task, "evidence", create=True)
    assert stat.S_IMODE(evidence.stat().st_mode) == 0o700
    assert stat.S_IMODE(scratch.stat().st_mode) == 0o755
    scratch.chmod(0o777)
    with pytest.raises(ValueError, match="private"):
        resolve(task, "evidence", create=True)
    assert stat.S_IMODE(scratch.stat().st_mode) == 0o777


def test_observed_category_replacement_retained(workspace, monkeypatch):
    root, _, scratch, evidence, disposable = categories(workspace)
    original = retention.apply_candidate
    def substitute(*args, **kwargs):
        row = args[4]
        if row.get("category"):
            disposable.rename(scratch / "original")
            disposable.mkdir(mode=0o700)
            (disposable / "replacement").write_text("preserve")
        return original(*args, **kwargs)
    monkeypatch.setattr(retention, "apply_candidate", substitute)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert (disposable / "replacement").read_text() == "preserve", result
    assert evidence.exists()


def test_reopen_and_reallocation_never_refresh_closure(workspace):
    root, task, _, evidence, disposable = categories(workspace)
    retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert not disposable.exists()
    recreated = resolve(task, "disposable", create=True)
    retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert not recreated.exists() and evidence.exists()
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n**Closed at:** 2020-01-01T00:00:00Z\n")
    recreated = resolve(task, "disposable", create=True)
    retention.sweep(root, apply=True, now=NOW + timedelta(days=20))
    assert recreated.exists() and evidence.exists()


def test_failure_hold_is_idempotent_default_retention_not_clock_renewal(workspace):
    from task_scratch_categories import preserve
    root, task, scratch, evidence, disposable = categories(workspace)
    original = (task / "checklist.md").read_bytes()
    preserve(task)
    preserve(task)
    assert resolve(task, "disposable", create=True) == disposable
    with pytest.raises(ValueError, match="seven-day"):
        verify(task, "disposable")
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=48))
    assert disposable.exists() and evidence.exists(), result
    assert (task / "checklist.md").read_bytes() == original
    retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert not scratch.exists()
    assert resolve(task, "disposable", create=True).exists()
    verify(task, "disposable")


def test_real_source_category_cli_and_private_preserve(workspace):
    import subprocess
    import sys
    from test_task_scratch import ROOT
    root, task, scratch = workspace
    scratch.chmod(0o700)
    (root / "README.md").write_text("# Disposable workspace\n")
    (root / "AGENTS.md").write_text("# Disposable guidance\n")
    (root / ".agents/skills").mkdir(parents=True)
    cli = ROOT / "tools/pivan-harness/cli.py"
    command = [sys.executable, str(cli), "--workspace", str(root), "task-scratch"]
    result = subprocess.run(command + ["path", str(task), "--category", "disposable", "--create"], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == str(scratch / "disposable")
    result = subprocess.run(command + ["preserve", str(task), "--category", "disposable"], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    with pytest.raises(ValueError, match="seven-day"):
        verify(task, "disposable")
