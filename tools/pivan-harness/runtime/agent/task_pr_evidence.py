from pathlib import Path

from git_probe import require_ignored_untracked, require_worktree_root
from task_scratch_categories import paths, write_evidence


def save_snapshot(raw_task, workspace, pr, content):
    task = Path(raw_task)
    if task.name == "kanban.json":
        if task.is_symlink() or not task.is_file():
            raise ValueError(f"expected a physical kanban.json: {task}")
        task = task.parent
    selected = paths(task, "evidence", workspace)
    root = selected["workspace"]
    require_worktree_root(root)
    require_ignored_untracked(root, selected["target"])
    stem = f"pr-{pr['number']}-{pr['state'].lower()}"
    return write_evidence(task, root, stem, content, extension="json",
                          before_publish=lambda: require_ignored_untracked(root, selected["target"]))
