import json
import os
from datetime import timedelta

import pytest

import scratch_filesystem as safety
from harness_kit import HARNESS_ROOT, build_task, cli, isolated_env, write_raw
from retention_workspace import NOW, git, proven_close, retention, terminal_task
from retention_worktree_fixture import resources as resources
from retention_workspace import workspace as workspace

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


@pytest.mark.parametrize("outcome", ["quiescent", "live", "malformed", "cancelled"])
def test_historical_receipt_sweep_preserves_resources_and_outcomes(workspace, monkeypatch, outcome):
    from task_resource_fence import state_directory
    root, task, scratch = workspace
    build_task(task, status="🟡 In progress")
    checklist = (task / "checklist.md").read_bytes()
    git(root, "add", ".")
    git(root, "commit", "-m", "protect nonterminal fixture")
    group = os.getpgrp() + 1000000
    with state_directory(root, create=True):
        path = root / "scratch.noindex/.pivan-maintenance/participant-v2.json"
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
    if outcome == "cancelled":
        monkeypatch.setattr(retention, "_CANCELLED", True)
    result = retention.sweep(root, apply=True, now=NOW)
    state = "cancelled" if outcome == "cancelled" else "nonterminal"
    assert result["counts"][state] == 1, result
    assert result["counts"]["failed"] == result["counts"]["deleted"] == 0
    assert path.read_bytes() == before
    assert (scratch / "evidence.log").read_text() == "intentional temporary evidence"
    assert (task / "checklist.md").read_bytes() == checklist
    assert git(root, "show-ref") == refs


def test_inspection_neither_persists_grace_nor_deletes(workspace):
    root, _, scratch = workspace
    result = retention.sweep(root, now=NOW)
    assert result["counts"]["skipped"] == 1
    assert not (root / "scratch.noindex/.pivan-maintenance").exists()
    assert (scratch / "evidence.log").exists()


def test_exact_inspection_keeps_all_selected_rows_before_display_limit(workspace, monkeypatch):
    import task_retention_branches as branches
    import task_retention_scheduled as scheduled

    root, task, scratch = workspace
    key = str(task.relative_to(root))
    selected = [{"task": key, "state": "retained", "target": f"entry-{i}"} for i in range(retention.REPORT_LIMIT + 1)]
    unrelated = [{"task": "epics/E9999-other/T0001-same-number", "state": "retained"}] * retention.REPORT_LIMIT
    monkeypatch.setattr(scheduled, "inspect", lambda *a, **kw: (selected[:1], {}))
    monkeypatch.setattr(retention, "inspect", lambda *a, **kw: (selected[1:] + unrelated, {}))
    monkeypatch.setattr(branches, "inspect", lambda *a, **kw: [])

    assert retention.sweep(root, now=NOW)["items"] == unrelated
    result = retention.sweep(root, now=NOW, exact_task=task)
    assert not result["applied"] and result["omitted"] == 0
    assert result["items"] == selected and result["counts"]["retained"] == len(selected)
    assert not (root / "scratch.noindex/.pivan-maintenance").exists()
    assert (scratch / "evidence.log").exists()


def test_public_inspection_selects_exact_canonical_task(resources):
    root, task, scratch, primary, worktree, _ = resources
    other = build_task(task.parent / "T0002-other", status="🟡 In progress")
    write_raw(scratch.parent / "T0002" / "other.txt", "outside requested task")
    entry = HARNESS_ROOT / "tests/fixtures/fixture_git_cli.py"
    env = isolated_env({"PIVAN_REPOSITORIES_ROOT": str(primary.parent), "PIVAN_WORKTREE_ROOT": str(worktree.parents[1])})
    args = (entry, HARNESS_ROOT, "--workspace", root, "task-retention", "inspect", "--task")
    result = cli(*args, task.relative_to(root), cwd=root, env=env)
    assert result.returncode == 0, result.stdout + result.stderr
    rows = result.json["items"]
    assert {row["task"] for row in rows} == {str(task.relative_to(root))}
    assert {row.get("resource", "scratch") for row in rows} == {"worktree", "scratch"}
    invalid = cli(*args, other / "checklist.md", cwd=root, env=env)
    assert invalid.returncode != 0 and invalid.json["state"] == "failed"
    assert worktree.is_dir() and (scratch / "evidence.log").is_file()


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
    assert (root / "scratch.noindex/.pivan-maintenance/retention-v1.json").exists()
    assert not (root / "scratch.noindex/.pivan-maintenance/admission-v1.lock").exists()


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


@pytest.mark.parametrize("protection", ["lock", "repository", "tracked"])
def test_expired_scratch_ignores_removed_activity_content_vetoes(workspace, protection):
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
    identity, ancestors = retention.scratch_preflight(root, scratch, safety)
    original = scratch.parent
    moved = root / "scratch.noindex/moved"
    original.rename(moved)
    original.symlink_to(moved, target_is_directory=True)
    with pytest.raises(OSError):
        retention.remove_scratch(root, scratch, identity, ancestors, safety)
    assert (moved / "T0001/evidence.log").exists()


def test_corrupt_ledger_never_restarts_grace_or_deletes(workspace):
    root, _, scratch = workspace
    retention.sweep(root, apply=True, now=NOW)
    path = root / "scratch.noindex/.pivan-maintenance/retention-v1.json"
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
    root, task, scratch = workspace
    stale_close = {"at": retention.iso(NOW - timedelta(days=30)), "fromLane": "Coding", "toLane": "Done", "reason": "old close"}
    build_task(task, status="✅ Done", metadata={"transitions": [stale_close]}, items=(("x", "Fixture work complete."),))
    write_raw(task / "checklist.md", "## Status: ✅ Done\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "old terminal history")
    for status in ("🟡 In progress", "✅ Done"):
        (task / "checklist.md").write_text(f"## Status: {status}\n")
        git(root, "add", ".")
        git(root, "commit", "-m", status)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["skipped"] == 1, result
    assert scratch.exists()


def test_owner_closed_at_not_git_commit_time(workspace):
    root, task, scratch = workspace
    build_task(task, status="🟡 In progress")
    git(root, "add", ".")
    git(root, "commit", "-m", "active fixture")
    at = NOW - timedelta(days=8)
    terminal_task(task, at, metadata={"transitions": [
        {"at": retention.iso(at), "fromLane": "Coding", "toLane": "Done", "reason": "fixture close"},
    ]})
    git(root, "add", ".")
    git(root, "commit", "-m", "terminal transition")
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["deleted"] == 1, result
    assert not scratch.exists()


def test_corrupt_grace_record_cannot_expire_early(workspace):
    root, _, scratch = workspace
    retention.sweep(root, apply=True, now=NOW)
    path = root / "scratch.noindex/.pivan-maintenance/retention-v1.json"
    ledger = json.loads(path.read_text())
    ledger["tasks"]["legacy"] = {"generation": "a" * 64, "terminalAt": None,
        "clockAt": retention.iso(NOW - timedelta(days=100)), "clockSource": "first-observed grace",
        "firstObservedAt": retention.iso(NOW), "lastObservedAt": retention.iso(NOW)}
    path.write_text(json.dumps(ledger))
    with pytest.raises(ValueError):
        retention.sweep(root, apply=True, now=NOW + timedelta(days=1))
    assert scratch.exists()


def test_parent_loss_preserves_resources(workspace, monkeypatch):
    root, _, scratch = workspace
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["skipped"] == 1
    assert (root / "scratch.noindex/.pivan-maintenance/retention-v1.json").exists()
    monkeypatch.setattr(retention.os, "getppid", lambda: 42)
    result = retention.sweep(root, apply=True, now=NOW, app_pid=43)
    assert result["counts"]["cancelled"] == 1
    assert scratch.exists()


def test_legacy_operation_and_apply_coordinate_before_scratch_lock_allocation(workspace):
    import remote_ci_registration as remote
    from task_resource_fence import admission
    root, task, scratch = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    with admission(root, exclusive=True):
        with pytest.raises(RuntimeError):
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


def test_operator_wording(workspace):
    root, _, _ = workspace
    result = retention.sweep(root, now=NOW)
    assert result["counts"]["skipped"] == 1
    assert "closure timestamp unavailable" in result["items"][0]["reason"]
