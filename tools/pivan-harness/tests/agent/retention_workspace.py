import importlib.util
import json
import shutil
from datetime import datetime, timezone
from pathlib import Path

import pytest

from harness_kit import build_task, isolated_env, run, write_raw

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"
SPEC = importlib.util.spec_from_file_location("task_retention", AGENT / "task_retention.py")
assert SPEC is not None and SPEC.loader is not None
retention = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(retention)
NOW = datetime(2026, 9, 21, 12, tzinfo=timezone.utc)


def git(root, *args):
    return run(["git", "-C", str(root), *args], check=True,
               env=isolated_env({"GIT_CONFIG_NOSYSTEM": "1"})).stdout.strip()


def clear_provenance_caches(provenance):
    provenance._FILES.clear()
    provenance._FILE_BYTES = 0
    provenance._HISTORIES.clear()
    provenance._HISTORY_BYTES = 0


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
    scratch = root / "scratch.noindex/E0005/T0001"
    write_raw(scratch / "evidence.log", "intentional temporary evidence")
    monkeypatch.setattr(retention, "_CANCELLED", False)
    return root, task, scratch


def terminal_task(task, at=NOW, *, metadata=None, status="✅ Done"):
    build_task(task, status=status, closed_at=retention.iso(at), metadata=metadata,
               items=(("x", "Fixture work complete."),))
    return json.loads((task / "kanban.json").read_text())


def proven_close(root, task, at=NOW):
    build_task(task, status="🟡 In progress")
    git(root, "add", ".")
    git(root, "commit", "-m", "active before close")
    terminal_task(task, at, metadata={"transitions": [
        {"at": retention.iso(at), "fromLane": "Coding", "toLane": "Done", "reason": "actual fixture close"},
    ]})
    git(root, "add", ".")
    git(root, "commit", "-m", "actual close")
