from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path


SCRIPT = (
    Path(__file__).resolve().parents[2]
    / "runtime"
    / "hygiene"
    / "rh-worktree-audit.py"
)


def git(cwd: Path, *args: str) -> None:
    subprocess.run(["git", *args], cwd=cwd, check=True, stdout=subprocess.PIPE, text=True)


def init_workspace(root: Path) -> None:
    root.mkdir(parents=True)
    (root / "epics").mkdir()
    (root / "AGENTS.md").write_text("# fixture\n")
    (root / "README.md").write_text("# fixture\n")
    git(root, "init", "-b", "main")
    git(root, "config", "user.email", "test@example.invalid")
    git(root, "config", "user.name", "Pivan Test")
    git(root, "add", "AGENTS.md", "README.md")
    git(root, "commit", "-m", "fixture")


def test_unregistered_empty_directory_never_inherits_parent_git_state(tmp_path: Path):
    workspace = tmp_path / "workspace"
    init_workspace(workspace)
    legacy_repo = workspace / "repos/_worktrees/km-repo-tasks"
    registered = legacy_repo / "t123-active"
    residual = legacy_repo / "task"
    legacy_repo.mkdir(parents=True)
    git(workspace, "worktree", "add", "-b", "task/t123-active", str(registered), "main")
    task_dir = workspace / "epics/E0001-test/T123-active/v1"
    task_dir.mkdir(parents=True)
    (task_dir / "checklist.md").write_text("## Status: 🟡 In progress\n")
    (task_dir.parent / ".lock").write_text('{"owner":"Pivan Test"}\n')
    residual.mkdir()
    residual_file = legacy_repo / "orphan.log"
    residual_file.write_text("preserve for explicit resolution\n")
    (workspace / "untracked-parent-file").write_text("must not leak into residual status\n")
    env = os.environ.copy()
    env["KM_REPO_TASKS_ROOT"] = str(workspace)
    env["PIVAN_WORKTREE_ROOT"] = str(tmp_path / "canonical")

    result = subprocess.run(
        [sys.executable, str(SCRIPT), "--legacy-only", "--json"],
        env=env,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )

    assert result.returncode == 0, result.stderr
    items = {Path(item["path"]).name: item for item in json.loads(result.stdout)}
    assert items["t123-active"]["registered"] is True
    assert items["t123-active"]["branch"] == "task/t123-active"
    assert items["t123-active"]["bucket"] == "keep-active-task"
    assert items["task"]["registered"] is False
    assert items["task"]["branch"] is None
    assert items["task"]["untracked"] == []
    assert items["task"]["bucket"] == "review-unregistered"
    assert "parent discovery is forbidden" in items["task"]["reasons"][0]
    assert items["orphan.log"]["registered"] is False
    assert items["orphan.log"]["bucket"] == "review-unregistered"


def test_migration_plan_is_read_only_and_reports_unregistered_blocker(tmp_path: Path):
    workspace = tmp_path / "workspace"
    init_workspace(workspace)
    residual = workspace / "repos/_worktrees/km-repo-tasks/task"
    residual.mkdir(parents=True)
    env = os.environ.copy()
    env["KM_REPO_TASKS_ROOT"] = str(workspace)
    env["PIVAN_WORKTREE_ROOT"] = str(tmp_path / "canonical")

    result = subprocess.run(
        [sys.executable, str(SCRIPT), "--migration-plan"],
        env=env,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )

    assert result.returncode == 0, result.stderr
    assert "BLOCK-UNREGISTERED" in result.stdout
    assert residual.is_dir()
