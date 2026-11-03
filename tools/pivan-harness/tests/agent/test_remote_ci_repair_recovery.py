"""Real disposable publication/resource boundaries, never live adoption or disposal."""
import json
import multiprocessing
import os
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

import pytest
from test_remote_ci_repair_tasks import repair, incident, inspect, provider, AGENT  # noqa: F401
from test_rh_create_task_stub import git


def setup_creation(repair, incident, monkeypatch):
    ws, task, _ = incident
    monkeypatch.chdir(ws)
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(ws))
    selected = inspect(repair, ws, task)["failures"][0]["selection"]
    return ws, task, selected


def test_concurrent_clicks_coalesce_one_publication_one_start_intent(repair, incident, monkeypatch):
    ws, task, selected = setup_creation(repair, incident, monkeypatch)
    context = multiprocessing.get_context("fork")
    queue = context.Queue()
    def click():
        with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")):
            queue.put(repair.create_task(ws, str(task), "incident", selected, "create-and-start", query=provider))
    children = [context.Process(target=click) for _ in range(2)]
    for child in children:
        child.start()
    results = [queue.get(timeout=30) for _ in children]
    for child in children:
        child.join(30)
        assert child.exitcode == 0
    assert len({result["taskPath"] for result in results}) == 1
    assert sorted(result["start"]["state"] for result in results) == ["authorized", "uncertain"]
    assert len(list(task.parent.glob("T*"))) == 2


@pytest.mark.parametrize("point", ["before-allocation", "after-bind"])
def test_crash_retains_original_request_without_reallocating(repair, incident, monkeypatch, point):
    ws, task, selected = setup_creation(repair, incident, monkeypatch)
    publisher = repair.module("rh-create-task-stub")
    patched = mock.patch.object(publisher, "publish_with_retries", side_effect=RuntimeError("interrupted before allocation")) if point == "before-allocation" else mock.patch.object(repair.RepairPacket, "expand", side_effect=RuntimeError("interrupted after bind"))
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")), patched:
        first = repair.create_task(ws, str(task), "incident", selected, "create-and-start", query=provider)
    assert first["publication"]["state"] == "uncertain"
    identities = sorted(str(path) for path in task.parent.glob("T*"))
    # Fresh module simulates process restart; only original attempt observation is allowed.
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")):
        again = repair.create_task(ws, str(task), "incident", selected, "create-and-start", query=provider)
    assert again["key"] == first["key"]
    assert again["start"]["state"] != "authorized"
    assert sorted(str(path) for path in task.parent.glob("T*")) == identities


def test_pending_push_reconciles_exact_identity_without_push_or_start_replay(repair, incident, monkeypatch):
    ws, task, selected = setup_creation(repair, incident, monkeypatch)
    publisher = repair.module("rh-create-task-stub")
    actual_run = publisher.run
    pushes = []
    def refused(args, **kwargs):
        if args[:3] == ["git", "push", "origin"]:
            pushes.append(args)
            return publisher.CommandResult(args, 1, "", "fixture push refusal")
        return actual_run(args, **kwargs)
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")), mock.patch.object(publisher, "run", side_effect=refused):
        first = repair.create_task(ws, str(task), "incident", selected, "create-and-start", query=provider)
        again = repair.create_task(ws, str(task), "incident", selected, "create-and-start", query=provider)
    assert first["publication"]["state"] == "pending", first
    assert again["taskPath"] == first["taskPath"] and len(pushes) == 1
    git(ws, "push", "origin", "HEAD:main")  # Independent fixture publication, not producer retry.
    recovered = repair.create_task(ws, str(task), "incident", selected, "create-and-start", query=provider)
    assert recovered["taskPath"] == first["taskPath"]
    assert recovered["publication"]["state"] == "published", recovered
    assert recovered["start"]["state"] != "authorized"
    assert len(list(task.parent.glob("T*"))) == 2


def test_explicit_repair_owner_overrides_stale_original_context_and_owns_closure(repair, incident, monkeypatch, tmp_path):
    import task_worktree_owner as ownership
    import task_retention_worktrees as worktrees
    from task_retention_policy import current_closure
    import task_scratch_categories as categories
    ws, original, selected = setup_creation(repair, incident, monkeypatch)
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")):
        result = repair.create_task(ws, str(original), "incident", selected, "create-only", query=provider)
    task = Path(result["taskPath"])
    monkeypatch.setenv("PIVAN_TASK_PATH", str(original))
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(tmp_path / "worktrees"))
    repositories = tmp_path / "repositories"
    repositories.mkdir()
    primary = repositories / "source"
    git(ws, "clone", "--no-hardlinks", str(ws), str(primary))
    monkeypatch.setenv("PIVAN_REPOSITORIES_ROOT", str(repositories))
    import sys
    command = [sys.executable, str(AGENT / "rh-task-source-setup.py"), str(task), "--repo-path", str(primary), "--repo", "source",
               "--branch", "repair-owned", "--base", "origin/main"]
    created = subprocess.run(command, cwd=ws, text=True, capture_output=True, timeout=30)
    assert created.returncode == 0, created.stdout + created.stderr
    path = tmp_path / "worktrees/source/repair-owned"
    receipt = worktrees.exclusive_owner(ws, task, path)
    assert receipt["task"] == str(task.relative_to(ws))
    with pytest.raises(ValueError):
        worktrees.exclusive_owner(ws, original, path)
    evidence = categories.resolve(task, "evidence", ws, create=True)
    disposable = categories.resolve(task, "disposable", ws, create=True)
    assert str(task.name.split("-", 1)[0]) in str(evidence)
    assert categories.verify(task, "disposable", ws)
    now = datetime(2026, 11, 3, tzinfo=timezone.utc)
    assert current_closure((task / "checklist.md").read_text(), now, 21600)["state"] == "nonterminal"
    import task_retention as retention
    active = retention.sweep(ws, apply=False, now=now)
    own_rows = [row for row in active["items"] if row.get("resource") == "worktree" and row.get("target") == str(path)]
    assert own_rows and all(row["task"] == str(task.relative_to(ws)) and row["state"] != "eligible" for row in own_rows), active
    closed = "## Status: ✅ Done\n**Closed at:** 2026-11-02T00:00:00Z\n"
    assert current_closure(closed, now, 21600)["state"] == "eligible"
    (task / "checklist.md").write_text(closed)
    closed_inspection = retention.sweep(ws, apply=False, now=now)
    closed_rows = [row for row in closed_inspection["items"] if row.get("resource") == "worktree" and row.get("target") == str(path)]
    assert any(row["task"] == str(task.relative_to(ws)) and row["state"] == "eligible" for row in closed_rows), closed_inspection
    assert path.exists() and Path(disposable).exists()  # Read-only policy; no apply/disposal.
    legacy = tmp_path / "worktrees/source/legacy"
    git(primary, "worktree", "add", "-b", "legacy", str(legacy), "origin/main")
    ownership.bind(legacy, ws, None, created=True)
    admin, _ = ownership.registration_paths(legacy)
    old = (admin / ownership.NAME).read_bytes()
    ownership.bind(legacy, ws, task, created=False)
    assert (admin / ownership.NAME).read_bytes() == old
    with pytest.raises(ValueError, match="legacy|conflicting"):
        worktrees.exclusive_owner(ws, task, legacy)


@pytest.mark.parametrize("refusal", [None, "directory", "original-stop", "repair-stop", "session"])
def test_native_start_commits_exact_binding_once_or_refuses_without_fallback(repair, incident, monkeypatch, refusal):
    ws, original, selected = setup_creation(repair, incident, monkeypatch)
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")):
        result = repair.create_task(ws, str(original), "incident", selected, "create-and-start", query=provider)
    task = Path(result["taskPath"])
    config_path = task / "kanban.json"
    config = json.loads(config_path.read_text())
    config["scheduler"] = {"runId": "fixture-run", "piSession": "kanban-task-fixture-run", "piSessionPath": str(ws / "worker.jsonl")}
    if refusal == "directory":
        task.rename(task.with_name(task.name + "-retained"))
        import shutil
        shutil.copytree(task.with_name(task.name + "-retained"), task)
    if refusal == "original-stop":
        original_config = json.loads((original / "kanban.json").read_text())
        original_config["scheduler"] = {"pauseRequested": True}
        (original / "kanban.json").write_text(json.dumps(original_config))
    if refusal == "repair-stop":
        config["scheduler"]["stopRequested"] = True
    if refusal == "session":
        config["scheduler"]["piSession"] = "foreign-worker"
    config_path.write_text(json.dumps(config))
    begin = lambda: repair.begin_start(ws, result["key"], str(task), "kanban-task-fixture-run", str(ws / "worker.jsonl"))
    if refusal:
        with pytest.raises((ValueError, RuntimeError)):
            begin()
    else:
        assert begin()["status"] == "committed"
    with pytest.raises(ValueError, match="consumed|unbound"):
        begin()
    assert not (ws / "worker.jsonl").exists()  # Commitment is not a worker or prompt acknowledgment.


def test_current_stop_refuses_before_allocation(repair, incident, monkeypatch):
    ws, task, selected = setup_creation(repair, incident, monkeypatch)
    path = task / "kanban.json"
    metadata = json.loads(path.read_text())
    metadata["scheduler"] = {"stopRequested": True}
    path.write_text(json.dumps(metadata))
    with pytest.raises(ValueError, match="Stop/Pause"):
        repair.create_task(ws, str(task), "incident", selected, "create-and-start", query=provider)
    assert len(list(task.parent.glob("T*"))) == 1
