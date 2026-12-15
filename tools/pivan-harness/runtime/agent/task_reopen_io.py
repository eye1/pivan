from pathlib import Path
import subprocess
import sys

import task_completion as writer
from task_reopen_rules import single_line
from task_scratch import no_symlink_components, task_scratch_path, task_workspace


def target(requested, workspace):
    path = requested.expanduser().absolute()
    if path != path.resolve():
        raise ValueError("Reopen requires a canonical task path, not a symlink or redirected path.")
    task = path.parent if path.name == "checklist.md" else path
    task_workspace(task, workspace)
    return task


def receipt_path(task, workspace):
    path = task_scratch_path(task, workspace) / "task-reopen-recovery.json"
    no_symlink_components(path, workspace)
    return path


def actor_name(workspace):
    return single_line(writer.git(workspace, "config", "user.name").decode("utf-8").rstrip("\r\n"), "git config user.name")


def sync_progress(workspace, task):
    command = [sys.executable, str(Path(__file__).with_name("rh-sync-progress.py")), task.parent.name, task.name[:5]]
    result = subprocess.run(command, cwd=workspace, capture_output=True, text=True, timeout=120)
    if result.returncode:
        raise ValueError((result.stderr or result.stdout).strip()[-1000:] or f"sync-progress exit {result.returncode}")
