import importlib.util
import json
import os
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path

import pytest

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"
SPEC = importlib.util.spec_from_file_location("task_retention", AGENT / "task_retention.py")
assert SPEC is not None and SPEC.loader is not None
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
