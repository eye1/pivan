import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from datetime import datetime, timedelta, timezone

import pytest

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"
sys.path.insert(0, str(AGENT))
SPEC = importlib.util.spec_from_file_location("task_retention", AGENT / "task_retention.py")
retention = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(retention)
NOW = datetime(2026, 9, 21, 12, tzinfo=timezone.utc)


def git(root, *args):
    return subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True,
                          text=True, env={**os.environ, "GIT_CONFIG_NOSYSTEM": "1"}).stdout.strip()


@pytest.fixture
def workspace(tmp_path, monkeypatch, workspace_seed):
    root = tmp_path / "workspace"
    home = tmp_path / "cleanup-home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    # Physical-first discovery must never inherit an operator's real resource roots.
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(tmp_path / "worktrees"))
    monkeypatch.setenv("PIVAN_REPOSITORIES_ROOT", str(tmp_path / "repositories"))
    shutil.copytree(workspace_seed, root)
    task = root / "epics/E0005-demo/T0001-example"
    scratch = root / "tmp/E0005/T0001"
    scratch.mkdir(parents=True)
    (scratch / "evidence.log").write_text("intentional temporary evidence")
    monkeypatch.setattr(retention, "participant_conflict", lambda *_args: None)
    monkeypatch.setattr(retention, "live_use", lambda *_args: None)
    monkeypatch.setattr(retention, "worktree_live_use", lambda *_args: None)
    monkeypatch.setattr(retention, "_CANCELLED", False)
    return root, task, scratch


def test_helper_does_not_duplicate_native_automatic_cadence(workspace, monkeypatch):
    import task_retention_scheduled as scheduled
    import task_retention_branches as branches
    root, _, _ = workspace
    calls = []
    monkeypatch.setattr(retention, "cancelled", lambda *_: False)
    monkeypatch.setattr(retention, "inspect", lambda *a, **kw: (calls.append("planned") or [], {}))
    monkeypatch.setattr(scheduled, "inspect", lambda *a, **kw: ([], {}))
    monkeypatch.setattr(branches, "iter_inspect", lambda *a, **kw: iter(()))
    first = retention.sweep(root, apply=True, now=NOW, app_pid=123)
    assert first["counts"]["failed"] == 0 and calls == ["planned"]
    second = retention.sweep(root, apply=True, now=NOW + timedelta(seconds=1), app_pid=456)
    assert not second.get("deferred")
    assert second["counts"]["failed"] == 0 and calls == ["planned", "planned"]
    third = retention.sweep(root, apply=True, now=NOW + timedelta(hours=1), app_pid=789)
    assert third["counts"]["failed"] == 0 and calls == ["planned", "planned", "planned"]


def proven_close(root, task, at=NOW):
    from test_rh_kanban_remote_ci import canonical
    metadata = canonical()
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "active before close")
    metadata["currentLane"] = "Done"
    metadata["transitions"] = [{"at": retention.iso(at), "fromLane": "Coding", "toLane": "Done", "reason": "actual fixture close"}]
    (task / "checklist.md").write_text(f"## Status: ✅ Done\n**Closed at:** {retention.iso(at)}\n")
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "actual close")


@pytest.mark.parametrize("outcome", ["quiescent", "live", "malformed", "cancelled"])
def test_historical_receipt_sweep_preserves_resources_and_outcomes(workspace, monkeypatch, outcome):
    from task_resource_fence import state_directory
    from task_retention_processes import conflict
    root, task, scratch = workspace
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "protect nonterminal fixture")
    group = os.getpgrp() + 1000000
    with state_directory(root, create=True):
        path = root / "tmp/.pivan-maintenance/participant-v2.json"
        data = {"schemaVersion": 2, "workspaceIdentity": retention.path_identity(root)[:2],
                "processGroup": group, "idle": True, "leaderStart": "historical leader",
                "tasks": [{"path": str(task.relative_to(root)), "identity": retention.path_identity(task)[:2]}]}
        if outcome == "malformed":
            del data["idle"]
        path.write_text(json.dumps(data))
    before = path.read_bytes()
    refs = git(root, "show-ref")
    original_command = retention.command

    def command(args):
        if args[0] == "ps":
            return (f"{os.getpid()} 0 {os.getpgrp()} python-fixture\n"
                    + (f"5678 1 {group} /bin/sleep 100\n" if outcome == "live" else ""))
        return original_command(args)

    monkeypatch.setattr(retention, "command", command)
    monkeypatch.setattr(retention, "participant_conflict", lambda app_pid, root: conflict(root, command, app_pid))
    if outcome == "cancelled":
        monkeypatch.setattr(retention, "_CANCELLED", True)
    result = retention.sweep(root, apply=True, now=NOW)
    state = "cancelled" if outcome == "cancelled" else "nonterminal"
    assert result["counts"][state] == 1, result
    assert result["counts"]["failed"] == result["counts"]["deleted"] == 0
    # Receipt retirement is independent, never an expiry prerequisite/effect.
    assert path.read_bytes() == before
    assert (scratch / "evidence.log").read_text() == "intentional temporary evidence"
    assert (task / "checklist.md").read_text() == "## Status: 🟡 In progress\n"
    assert git(root, "show-ref") == refs


def test_inspection_neither_persists_grace_nor_deletes(workspace):
    root, _, scratch = workspace
    result = retention.sweep(root, now=NOW)
    assert result["counts"]["skipped"] == 1
    assert "closure timestamp unavailable" in result["items"][0]["reason"]
    assert not (root / "tmp/.pivan-maintenance").exists()
    assert (scratch / "evidence.log").exists()


def test_closure_then_expiry_preserves_durable_documents_and_branches(workspace):
    root, task, scratch = workspace
    proven_close(root, task)
    branches = git(root, "show-ref")
    retention.sweep(root, apply=True, now=NOW)
    before = retention.sweep(root, apply=True, now=NOW + timedelta(days=7, microseconds=-1))
    assert before["counts"]["deleted"] == 0
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert result["counts"]["deleted"] == 1
    assert not scratch.exists()
    assert (task / "checklist.md").is_file()
    assert git(root, "show-ref") == branches
    assert (root / "tmp/.pivan-maintenance/retention-v1.json").exists()
    assert not (root / "tmp/.pivan-maintenance/admission-v1.lock").exists()


def test_reopen_and_reclose_invalidates_grace(workspace):
    root, task, scratch = workspace
    retention.sweep(root, apply=True, now=NOW)
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "reopen")
    retention.sweep(root, apply=True, now=NOW + timedelta(days=6))
    (task / "checklist.md").write_text("## Status: ✅ Done\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "reclose")
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert result["counts"]["deleted"] == 0
    assert scratch.exists()


def test_unobserved_reopen_reclose_changes_committed_generation(workspace):
    root, task, scratch = workspace
    retention.sweep(root, apply=True, now=NOW)
    for status in ("🟡 In progress", "✅ Done"):
        (task / "checklist.md").write_text(f"## Status: {status}\n")
        git(root, "add", ".")
        git(root, "commit", "-m", status)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert result["counts"]["deleted"] == 0
    assert scratch.exists()


@pytest.mark.parametrize("protection", ["lock", "repository", "tracked", "live"])
def test_expired_scratch_ignores_removed_activity_content_vetoes(workspace, monkeypatch, protection):
    root, task, scratch = workspace
    proven_close(root, task)
    retention.sweep(root, apply=True, now=NOW)
    if protection == "lock":
        (task / ".lock").write_text("{}")
    elif protection == "repository":
        (scratch / ".git").write_text("protected repository")
    elif protection == "tracked":
        git(root, "add", "-f", str(scratch / "evidence.log"))
        git(root, "commit", "-m", "durable evidence")
    else:
        monkeypatch.setattr(retention, "live_use", lambda *_args: "active process")
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert result["counts"]["deleted"] == 1, result
    assert not scratch.exists()


def test_aliases_unlinked_without_following_targets(workspace):
    root, task, scratch = workspace
    proven_close(root, task)
    outside = root / "outside"
    outside.mkdir()
    sentinel = outside / "sentinel"
    sentinel.write_text("preserve")
    (scratch / "temporary-alias").symlink_to(outside, target_is_directory=True)
    retention.sweep(root, apply=True, now=NOW)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert result["counts"]["deleted"] == 1
    assert sentinel.read_text() == "preserve"


def test_symlink_parent_swap_and_partial_failure_preserve_truth(workspace, monkeypatch):
    root, _, scratch = workspace
    safety = retention.legacy_safety()
    identity, ancestors = retention.scratch_preflight(root, scratch, safety)
    original = scratch.parent
    moved = root / "tmp/moved"
    original.rename(moved)
    original.symlink_to(moved, target_is_directory=True)
    with pytest.raises(OSError):
        retention.remove_scratch(root, scratch, identity, ancestors, safety)
    assert (moved / "T0001/evidence.log").exists()


def test_corrupt_ledger_never_restarts_grace_or_deletes(workspace):
    root, _, scratch = workspace
    retention.sweep(root, apply=True, now=NOW)
    path = root / "tmp/.pivan-maintenance/retention-v1.json"
    path.write_text("{broken")
    with pytest.raises(json.JSONDecodeError):
        retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert scratch.exists()


def test_cancellation_stops_before_mutation(workspace, monkeypatch):
    root, _, scratch = workspace
    retention.sweep(root, apply=True, now=NOW)
    monkeypatch.setattr(retention, "_CANCELLED", True)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert result["counts"]["cancelled"] == 1
    assert scratch.exists()


def test_old_transition_cannot_survive_a_reopen_before_first_observation(workspace):
    from test_rh_kanban_remote_ci import canonical
    root, task, scratch = workspace
    metadata = canonical()
    metadata["currentLane"] = "Done"
    metadata["transitions"] = [{"at": retention.iso(NOW - timedelta(days=30)), "fromLane": "Coding", "toLane": "Done", "reason": "old close"}]
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "old terminal history")
    for status in ("🟡 In progress", "✅ Done"):
        (task / "checklist.md").write_text(f"## Status: {status}\n")
        git(root, "add", ".")
        git(root, "commit", "-m", status)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["skipped"] == 1, result
    assert "closure timestamp unavailable" in result["items"][0]["reason"]
    assert scratch.exists()


def test_owner_closed_at_not_git_commit_time(workspace):
    from test_rh_kanban_remote_ci import canonical
    root, task, scratch = workspace
    metadata = canonical()
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "active fixture")
    metadata["currentLane"] = "Done"
    metadata["transitions"] = [{"at": retention.iso(NOW - timedelta(days=8)), "fromLane": "Coding", "toLane": "Done", "reason": "fixture close"}]
    (task / "checklist.md").write_text(f"## Status: ✅ Done\n**Closed at:** {retention.iso(NOW - timedelta(days=8))}\n")
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "terminal transition")
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["deleted"] == 1, result
    assert not scratch.exists()


def test_corrupt_grace_record_cannot_expire_early(workspace):
    root, _, scratch = workspace
    retention.sweep(root, apply=True, now=NOW)
    path = root / "tmp/.pivan-maintenance/retention-v1.json"
    ledger = json.loads(path.read_text())
    ledger["tasks"]["legacy"] = {"generation": "a" * 64, "terminalAt": None,
        "clockAt": retention.iso(NOW - timedelta(days=100)), "clockSource": "first-observed grace",
        "firstObservedAt": retention.iso(NOW), "lastObservedAt": retention.iso(NOW)}
    path.write_text(json.dumps(ledger))
    with pytest.raises(ValueError, match="corrupt retention generation"):
        retention.sweep(root, apply=True, now=NOW + timedelta(days=1))
    assert scratch.exists()


def test_parent_loss_and_incompatible_participant_preserve_resources(workspace, monkeypatch):
    root, _, scratch = workspace
    monkeypatch.setattr(retention, "participant_conflict", lambda *_args: "older participant")
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["skipped"] == 1
    assert (root / "tmp/.pivan-maintenance/retention-v1.json").exists()
    assert "closure timestamp unavailable" in result["items"][0]["reason"]
    monkeypatch.setattr(retention, "participant_conflict", lambda *_args: None)
    monkeypatch.setattr(retention.os, "getppid", lambda: 42)
    result = retention.sweep(root, apply=True, now=NOW, app_pid=43)
    assert result["counts"]["cancelled"] == 1
    assert scratch.exists()


def test_legacy_operation_and_apply_coordinate_before_scratch_lock_allocation(workspace):
    from test_rh_kanban_remote_ci import mod as remote
    from task_resource_fence import admission
    root, task, scratch = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    with admission(root, exclusive=True):
        # Explicit legacy operations retain the resource admission boundary;
        # routine branch monitoring no longer allocates task scratch locks.
        assert not hasattr(remote, "observe_kanban")
        with pytest.raises(RuntimeError, match="admission busy"):
            with remote.operation_lock(task / "kanban.json"):
                pytest.fail("real observation admitted during deletion")
    assert not (scratch / "remote-ci-operation.lock").exists()
    with remote.operation_lock(task / "kanban.json"):
        result = retention.sweep(root, apply=True, now=NOW)
        assert result["counts"]["deleted"] == 1, result
    assert not scratch.exists()


def test_single_flight_does_not_exclude_writers_during_planning(workspace):
    from task_resource_fence import admission, maintenance
    root, _, scratch = workspace
    with maintenance(root), admission(root):
        result = retention.sweep(root, apply=True, now=NOW)
        assert result["counts"]["skipped"] == 1
        assert "already active" in result["items"][0]["reason"]
    assert scratch.exists()


def test_parent_stream_cancels_without_signalling_launchers(workspace):
    root, _, scratch = workspace
    reader, writer = os.pipe()
    try:
        assert not retention.cancelled(app_pid=123, parent_stream=reader)
        os.close(writer)
        writer = None
        result = retention.sweep(root, apply=True, now=NOW, app_pid=123, parent_stream=reader)
        assert result["counts"]["cancelled"] == 1
        assert scratch.exists()
    finally:
        os.close(reader)
        if writer is not None:
            os.close(writer)
