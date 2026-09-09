"""Disposable filesystem and embedded-shell contracts; never touches operator scratch."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[4]
AGENT = ROOT / "tools/pivan-harness/runtime/agent"
sys.path.insert(0, str(AGENT))
import task_scratch as policy

spec = importlib.util.spec_from_file_location("scratch_cleanup", AGENT / "rh-task-scratch.py")
cleanup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cleanup)


def task(ws, identity="E0005-epic/T0001-task", status="✅ Done"):
    path = ws / "epics" / identity
    path.mkdir(parents=True)
    (path / "checklist.md").write_text(f"## Status: {status}\n")
    (path / "tmp").mkdir()
    (path / "tmp/evidence.txt").write_text("intentional disposable evidence")
    return path


@pytest.fixture
def probes(monkeypatch):
    monkeypatch.setattr(cleanup, "live_paths", lambda: [])
    monkeypatch.setattr(cleanup, "tracked_paths", lambda root: [])


def test_resolution_is_id_only_and_isolated(tmp_path):
    one = task(tmp_path, "E0005-first/T0001-task with spaces")
    two = task(tmp_path, "E0006-second/T0001-other slug")
    assert policy.task_scratch_path(one) == tmp_path / "tmp/E0005/T0001"
    assert policy.task_scratch_path(two) == tmp_path / "tmp/E0006/T0001"
    assert not (tmp_path / "tmp").exists()
    with pytest.raises(ValueError):
        policy.task_scratch_path(one, tmp_path / "other")
    with pytest.raises(ValueError):
        policy.task_scratch_path(tmp_path / "task")


def test_root_and_task_symlink_escapes_rejected(tmp_path):
    ws = tmp_path / "workspace"
    path = task(ws)
    outside = tmp_path / "outside"
    outside.mkdir()
    (ws / "tmp").symlink_to(outside, target_is_directory=True)
    with pytest.raises(ValueError, match="symlink"):
        policy.task_scratch_path(path, create=True)
    assert list(outside.iterdir()) == []
    (ws / "tmp").unlink()
    original = path.with_name("T0001-original")
    path.rename(original)
    path.symlink_to(original, target_is_directory=True)
    with pytest.raises(ValueError, match="symlink"):
        policy.task_scratch_path(path)


def test_exception_is_bounded_to_original_active_inode_and_expires(tmp_path, probes):
    active = task(tmp_path, status="🟡 In progress")
    assert policy.legacy_scratch_diagnostics(active)
    cleanup.register_exceptions(tmp_path, cleanup.inventory(tmp_path))
    assert policy.legacy_exception(active)
    assert not policy.legacy_scratch_diagnostics(active)
    newer = task(tmp_path, "E0005-epic/T0002-new", "🟡 In progress")
    assert policy.legacy_scratch_diagnostics(newer)
    with pytest.raises(FileExistsError):
        cleanup.register_exceptions(tmp_path, cleanup.inventory(tmp_path))
    (active / "tmp").rename(active / "old-tmp")
    (active / "tmp").mkdir()
    assert not policy.legacy_exception(active)
    (active / "tmp").rmdir()
    (active / "old-tmp").rename(active / "tmp")
    (active / "checklist.md").write_text("## Status: ✅ Done\n")
    assert not policy.legacy_exception(active)


def test_cleanup_deletes_inactive_evidence_preserves_active_unknown_live_and_targets(tmp_path, probes, monkeypatch):
    done = task(tmp_path)
    cancelled = task(tmp_path, "E0005-epic/T0002-cancelled", "❌ Cancelled")
    active = task(tmp_path, "E0005-epic/T0003-active", "🟡 In progress")
    unknown = task(tmp_path, "E0005-epic/T0004-unknown", "unknown")
    locked = task(tmp_path, "E0005-epic/T0005-locked")
    (locked / ".lock").write_text("{}")
    live = task(tmp_path, "E0005-epic/T0006-live")
    monkeypatch.setattr(cleanup, "live_paths", lambda: [str(live / "tmp/evidence.txt")])
    external = tmp_path / "physical-worktree"
    external.mkdir()
    (external / ".git").write_text("sentinel")
    (done / "tmp/alias").symlink_to(external, target_is_directory=True)
    before = {p: (p / "tmp/evidence.txt").read_bytes() for p in (active, unknown, locked, live)}
    manifest = cleanup.inventory(tmp_path)
    assert manifest["counts"]["delete"] == 2
    assert (done / "tmp/evidence.txt").exists()  # dry run
    result = cleanup.apply_cleanup(tmp_path, manifest)
    assert result["counts"]["deleted"] == 2
    assert not (done / "tmp").exists() and not (cancelled / "tmp").exists()
    assert (external / ".git").read_text() == "sentinel"
    for p, content in before.items():
        assert (p / "tmp/evidence.txt").read_bytes() == content
    assert cleanup.apply_cleanup(tmp_path, manifest)["counts"]["deleted"] == 2


@pytest.mark.parametrize("conflict", ["tracked", "worktree", "running", "malformed"])
def test_safety_conflicts_are_preserved(tmp_path, probes, monkeypatch, conflict):
    path = task(tmp_path)
    if conflict == "tracked":
        monkeypatch.setattr(cleanup, "tracked_paths", lambda root: [str((path / "tmp/evidence.txt").relative_to(root))])
    elif conflict == "worktree":
        (path / "tmp/nested").mkdir()
        (path / "tmp/nested/.git").write_text("gitdir: elsewhere")
    elif conflict == "running":
        (path / "kanban.json").write_text(json.dumps({"schemaVersion": 1, "currentLane": "Done", "scheduler": {"runState": "running"}}))
    else:
        (path / "kanban.json").write_text("broken")
    assert cleanup.inventory(tmp_path)["counts"]["preserve"] == 1


@pytest.mark.parametrize("change", ["state", "path", "ancestor", "permission"])
def test_apply_rechecks_state_paths_and_reports_partial_failure(tmp_path, probes, monkeypatch, change):
    path = task(tmp_path)
    manifest = cleanup.inventory(tmp_path)
    if change == "state":
        (path / "checklist.md").write_text("## Status: 🟡 In progress\n")
    elif change == "path":
        (path / "tmp").rename(path / "saved")
        (path / "tmp").mkdir()
    elif change == "ancestor":
        path.rename(path.with_name("T0001-saved"))
        path.mkdir()
        (path / "checklist.md").write_text("## Status: ✅ Done\n")
        (path / "tmp").mkdir()
    else:
        def deny(*args):
            raise PermissionError("fixture denial")
        monkeypatch.setattr(cleanup, "remove_candidate", deny)
    result = cleanup.apply_cleanup(tmp_path, manifest)
    assert result["counts"]["deleted"] == 0
    assert (path / "tmp").exists()
    assert result["counts"]["error" if change == "permission" else "preserve"] == 1


def embedded_context(path, ws):
    rust = (ROOT / "src-tauri/src/pi_rpc_ops.rs").read_text()
    section = rust.split("const SOURCE_CONTEXT_PYTHON:", 1)[1].split("\n);", 1)[0]
    script = (AGENT / "task_scratch.py").read_text() + section.split('r#"', 1)[1].rsplit('"#', 1)[0]
    env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws)}
    result = subprocess.run([sys.executable, "-", str(path)], input=script, env=env, text=True, capture_output=True)
    assert result.returncode == 0, result.stderr
    return result.stdout


def test_embedded_shell_root_precedence_legacy_fallback_and_multi_repo_reset(tmp_path, probes):
    path = task(tmp_path, status="🟡 In progress")
    (path / "tmp/source-worktree").mkdir()
    repos = [{"name": "pivan", "baseBranch": "main", "featureBranch": "task/one"}]
    (path / "kanban.json").write_text(json.dumps({"schemaVersion": 1, "repositories": repos}))
    assert "export PIVAN_SOURCE_WORKTREE=" not in embedded_context(path, tmp_path)
    cleanup.register_exceptions(tmp_path, cleanup.inventory(tmp_path))
    assert f"export PIVAN_SOURCE_WORKTREE='{path}/tmp/source-worktree'" in embedded_context(path, tmp_path)
    scratch = policy.task_scratch_path(path, create=True)
    (scratch / "source-worktree").mkdir()
    out = embedded_context(path, tmp_path)
    assert f"export PIVAN_SOURCE_WORKTREE='{scratch}/source-worktree'" in out
    assert f"export PIVAN_TASK_SCRATCH='{scratch}'" in out
    repos.append({"name": "workspace", "featureBranch": "task/two"})
    (path / "kanban.json").write_text(json.dumps({"schemaVersion": 1, "repositories": repos}))
    (scratch / "source-worktrees/pivan").mkdir(parents=True)
    out = embedded_context(path, tmp_path)
    assert "export PIVAN_SOURCE_WORKTREE=" not in out  # partial multi-repo must not invent default
    (scratch / "source-worktrees/workspace").mkdir()
    out = embedded_context(path, tmp_path)
    assert "export PIVAN_SOURCE_REPO_COUNT='2'" in out
    assert "export PIVAN_SOURCE_REPO_2_NAME='workspace'" in out
    (path / "kanban.json").write_text("malformed")
    out = embedded_context(path, tmp_path)
    assert "export PIVAN_SOURCE_REPO_COUNT='0'" in out
    assert "export PIVAN_SOURCE_WORKTREE=" not in out
