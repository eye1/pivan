"""Closure-only scratch expiry; real Git history and independent live holders."""
from datetime import timedelta
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

from test_task_retention import workspace, NOW, git, retention  # noqa: F401
from test_terminal_worktree_retention import close
from test_rh_kanban_remote_ci import canonical
from task_resource_fence import state_directory


def closed(workspace, at=None, status="✅ Done"):
    root, task, scratch = workspace
    metadata = canonical()
    close(root, task, metadata, at or NOW - timedelta(days=8), status)
    return root, task, scratch, metadata


@pytest.mark.parametrize("status", ["✅ Done", "❌ Cancelled"])
@pytest.mark.parametrize("seconds,state", [(172800, "retained"), (604799.999999, "retained"),
                                         (604800, "deleted"), (604800.000001, "deleted"),
                                         (691200, "deleted")])
def test_exact_latest_closure_boundary(workspace, status, seconds, state):
    root, task, scratch, _ = closed(workspace, NOW, status)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(seconds=seconds))
    assert result["counts"][state] == 1, result
    assert scratch.exists() == (state != "deleted")
    assert task.exists()


def test_t1239_shaped_global_and_local_activity_cannot_veto(workspace, monkeypatch):
    root, task, scratch, metadata = closed(workspace)
    metadata["ownerSession"] = "retained-live-session"
    metadata["scheduler"] = {"runState": "running"}
    metadata["remoteCi"] = {"activeRequests": ["unresolved observation"]}
    # These uncommitted observations are not lifecycle changes.
    (task / "kanban.json").write_text(json.dumps(metadata))
    (task / ".lock").write_text("active fixture lock")
    with state_directory(root, create=True):
        (root / "tmp/.pivan-maintenance/participant-unknown.json").write_text("{malformed activity receipt")
        (root / "tmp/.pivan-maintenance/workspace-generation.json").write_text("{unknown admission")
    def forbidden(*_args, **_kwargs):
        pytest.fail("scratch consulted a removed activity/content veto")
    monkeypatch.setattr(retention, "participant_conflict", forbidden)
    monkeypatch.setattr(retention, "live_use", forbidden)
    import task_retention_processes
    monkeypatch.setattr(task_retention_processes, "retire_quiescent", forbidden)
    before = {p: p.read_bytes() for p in task.iterdir() if p.is_file()}
    refs = git(root, "show-ref")
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["deleted"] == 1, result
    assert not scratch.exists()
    assert all(p.read_bytes() == raw for p, raw in before.items())
    assert git(root, "show-ref") == refs
    assert (root / "tmp/.pivan-maintenance/participant-unknown.json").read_text() == "{malformed activity receipt"


def test_shared_lease_open_cwd_file_and_orphan_group_survive_expiry(workspace):
    root, task, scratch, _ = closed(workspace)
    # Launcher exits after spawning a holder in a separate process group. The
    # orphan child independently handshakes while holding shared admission/cwd/fd.
    script = """import fcntl,os,sys
fd=os.open(sys.argv[1],os.O_RDONLY)
fcntl.flock(fd,fcntl.LOCK_SH)
os.chdir(sys.argv[2])
f=open('evidence.log')
print(os.getpid(),flush=True)
sys.stdin.readline()
"""
    launcher = subprocess.Popen([sys.executable, "-c",
        "import subprocess,sys; subprocess.Popen([sys.executable,'-c',sys.argv[1],*sys.argv[2:]],start_new_session=True)",
        script, str(root), str(scratch)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        pid = int(launcher.stdout.readline())
        launcher.wait(timeout=10)  # Group leader/helper survives its launcher.
        # Real holder remains alive, without requiring process discovery success.
        os.kill(pid, 0)
        result = retention.sweep(root, apply=True, now=NOW)
        assert result["counts"]["deleted"] == 1, result
        assert not scratch.exists()
        os.kill(pid, 0)
    finally:
        launcher.communicate("stop\n", timeout=10)
    assert launcher.returncode == 0


def test_disposable_contents_and_aliases_do_not_protect_scratch(workspace):
    root, _, scratch, _ = closed(workspace)
    outside = root / "outside"
    outside.mkdir()
    (outside / "sentinel").write_text("preserved")
    git(root, "add", "-f", str(scratch / "evidence.log"))
    git(root, "commit", "-m", "tracked disposable scratch")
    git(scratch, "init")
    (scratch / "dirty").write_text("unpublished")
    os.mkfifo(scratch / "fifo")
    import socket
    with socket.socket(socket.AF_UNIX) as sock:
        # Keep the pathname short enough for Darwin's Unix socket limit.
        old = os.open(".", os.O_RDONLY)
        try:
            os.chdir(scratch)
            sock.bind("socket")
        finally:
            os.fchdir(old)
            os.close(old)
        (scratch / "source-worktree").symlink_to(outside)
        (scratch / "dangling").symlink_to(root / "absent")
        result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["deleted"] == 1, result
    assert not scratch.exists()
    assert (outside / "sentinel").read_text() == "preserved"


def test_bookkeeping_and_old_ledger_never_renew_proven_closure(workspace):
    root, task, scratch, metadata = closed(workspace, NOW - timedelta(days=8))
    before = retention.sweep(root, apply=True, now=NOW - timedelta(days=2))
    assert before["counts"]["retained"] == 1 and scratch.exists(), before
    # Fresh scratch contents and a same-lane transition after the true close.
    (scratch / "new").write_text("new temporary evidence")
    metadata["transitions"].append({"fromLane": "Done", "toLane": "Done", "at": retention.iso(NOW), "reason": "observation"})
    (task / "kanban.json").write_text(json.dumps(metadata))
    with (task / "checklist.md").open("a") as stream:
        stream.write("\n## Notes\nincidental uncommitted update\n")
    ledger = retention.read_ledger(root)
    legacy = {"generation": "a" * 64, "terminalAt": None,
              "clockAt": retention.iso(NOW), "clockSource": "first-observed grace",
              "firstObservedAt": retention.iso(NOW), "lastObservedAt": retention.iso(NOW)}
    ledger["tasks"][str(task.relative_to(root))] = legacy
    (root / "tmp/.pivan-maintenance/retention-v1.json").write_text(json.dumps(ledger))
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["deleted"] == 1, result
    assert retention.read_ledger(root)["tasks"][str(task.relative_to(root))] == legacy


def test_recreated_scratch_under_old_closure_has_no_new_grace(workspace):
    root, _, scratch, _ = closed(workspace)
    first = retention.sweep(root, apply=True, now=NOW)
    assert first["counts"]["deleted"] == 1 and not scratch.exists(), first
    scratch.mkdir()
    (scratch / "new").write_text("created after expiry")
    second = retention.sweep(root, apply=True, now=NOW + timedelta(hours=1))
    assert second["counts"]["deleted"] == 1 and not scratch.exists(), second


def test_reclose_before_first_observation_and_restart(workspace):
    root, task, scratch, metadata = closed(workspace)
    close(root, task, metadata, NOW)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=7, microseconds=-1))
    assert scratch.exists() and result["counts"]["deleted"] == 0
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert result["counts"]["deleted"] == 1, result


@pytest.mark.parametrize("change", ["reopen", "reclose", "bookkeeping"])
def test_effect_rechecks_lifecycle_not_observation_bytes(workspace, monkeypatch, change):
    root, task, scratch, metadata = closed(workspace)
    original = retention.remove_scratch
    def racing_remove(*args, **kwargs):
        if change == "reclose":
            close(root, task, metadata, NOW)
        elif change == "reopen":
            (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        else:
            with (task / "checklist.md").open("a") as stream:
                stream.write("\n## Notes\nbookkeeping during effect\n")
        return original(*args, **kwargs)
    monkeypatch.setattr(retention, "remove_scratch", racing_remove)
    result = retention.sweep(root, apply=True, now=NOW)
    assert not scratch.exists(), result
    assert result["counts"]["deleted"] == 1, result  # Accepted post-observation lifecycle race.


def test_missing_actual_closure_is_diagnostic_not_first_seen_grace(workspace):
    root, _, scratch = workspace
    for days in (0, 8, 80):
        result = retention.sweep(root, apply=True, now=NOW + timedelta(days=days))
        assert result["counts"]["deleted"] == 0, result
        assert "closure" in result["items"][0]["reason"], result
    assert scratch.exists()


@pytest.mark.parametrize("replacement", ["target", "parent", "symlink"])
def test_replaced_canonical_target_or_ancestor_is_not_adopted(workspace, monkeypatch, replacement):
    root, task, scratch, _ = closed(workspace)
    original = retention.remove_scratch
    saved = root / "tmp/saved"
    def racing_remove(*args, **kwargs):
        if replacement == "parent":
            scratch.parent.rename(saved)
            scratch.parent.mkdir()
            (scratch.parent / "T0001").mkdir()
            (scratch.parent / "T0001/replacement").write_text("preserved")
        else:
            scratch.rename(saved)
            if replacement == "symlink":
                scratch.symlink_to(saved)
            else:
                scratch.mkdir()
                (scratch / "replacement").write_text("preserved")
        return original(*args, **kwargs)
    monkeypatch.setattr(retention, "remove_scratch", racing_remove)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["deleted"] == 0, result
    assert (saved / ("T0001/evidence.log" if replacement == "parent" else "evidence.log")).exists()
    assert scratch.exists()


def test_target_replacement_at_traversal_is_not_deleted(workspace, monkeypatch):
    root, _, scratch, _ = closed(workspace)
    original = retention.legacy_safety().remove_tree_at
    saved = root / "tmp/saved"
    def racing_traversal(parent, name, device, **kwargs):
        if name == "T0001":
            scratch.rename(saved)
            scratch.mkdir()
            (scratch / "replacement").write_text("preserved")
        return original(parent, name, device, **kwargs)
    monkeypatch.setattr(retention.legacy_safety(), "remove_tree_at", racing_traversal)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["deleted"] == 0, result
    assert (scratch / "replacement").read_text() == "preserved"
    assert (saved / "evidence.log").exists()


def test_partial_error_does_not_block_sibling_and_next_opportunity_retries(workspace, monkeypatch):
    root, task, scratch, metadata = closed(workspace)
    sibling = task.parent / "T0002-sibling"
    sibling.mkdir()
    close(root, sibling, canonical(), NOW - timedelta(days=8))
    other = root / "tmp/E0005/T0002"
    other.mkdir()
    (other / "temporary").write_text("expired")
    original = retention.legacy_safety().remove_tree_at
    def fail_once(parent, name, device, **kwargs):
        if name == "T0001":
            raise PermissionError("fixture access refusal")
        return original(parent, name, device, **kwargs)
    monkeypatch.setattr(retention.legacy_safety(), "remove_tree_at", fail_once)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["failed"] == result["counts"]["deleted"] == 1, result
    assert scratch.exists() and not other.exists()
    monkeypatch.setattr(retention.legacy_safety(), "remove_tree_at", original)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=1))
    assert result["counts"]["deleted"] == 1 and not scratch.exists(), result


def test_actual_close_after_preclose_done_lane_not_later_same_lane_update(workspace):
    root, task, scratch = workspace
    metadata = canonical()
    metadata["currentLane"] = "Done"
    metadata["transitions"] = [{"fromLane": "Coding", "toLane": "Done", "at": retention.iso(NOW - timedelta(days=30)), "reason": "preclose lane only"}]
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "preclose Done lane is not actual closure")
    metadata["transitions"].append({"fromLane": "Done", "toLane": "Done", "at": retention.iso(NOW), "reason": "actual finalizer close"})
    (task / "checklist.md").write_text(f"## Status: ✅ Done\n**Closed at:** {retention.iso(NOW)}\n")
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "actual status boundary")
    before = retention.sweep(root, apply=True, now=NOW + timedelta(days=6))
    assert before["counts"]["retained"] == 1 and scratch.exists(), before
    metadata["transitions"].append({"fromLane": "Done", "toLane": "Done", "at": retention.iso(NOW + timedelta(days=6)), "reason": "later bookkeeping"})
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "same lane bookkeeping")
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert result["counts"]["deleted"] == 1 and not scratch.exists(), result


@pytest.mark.parametrize("at", [None, "malformed", retention.iso(NOW + timedelta(days=1))])
def test_unavailable_or_future_actual_closure_is_never_guessed(workspace, at):
    root, task, scratch, metadata = closed(workspace)
    text = "## Status: ✅ Done\n" + (f"**Closed at:** {at}\n" if at else "")
    (task / "checklist.md").write_text(text)
    git(root, "add", ".")
    git(root, "commit", "-m", "invalid current closure timestamp")
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["deleted"] == 0 and scratch.exists(), result


def test_cancellation_after_planning_and_before_traversal_preserves_target(workspace, monkeypatch):
    root, _, scratch, _ = closed(workspace)
    original = retention.remove_scratch
    def cancelling_remove(*args, **kwargs):
        monkeypatch.setattr(retention, "_CANCELLED", True)
        return original(*args, **kwargs)
    monkeypatch.setattr(retention, "remove_scratch", cancelling_remove)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["deleted"] == 0 and scratch.exists(), result
