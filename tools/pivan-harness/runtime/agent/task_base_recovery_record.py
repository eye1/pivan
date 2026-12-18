from __future__ import annotations

import json

from atomic_write import write_atomic
from task_completion import read_regular
from task_scratch import no_symlink_components, path_identity, same_object, task_scratch_path
from task_scratch_categories import paths, prepare_locked_category
from worktree_paths import normalize_segment


def location(task, workspace, branch):
    directory = task_scratch_path(task, workspace, category="evidence") / "base-recovery"
    no_symlink_components(directory, workspace)
    return directory / (normalize_segment(branch) + ".json")


def load(path, task, workspace, branch):
    data = read_regular(path)
    if data is None:
        return None
    record = json.loads(data)
    if (not isinstance(record, dict) or record.get("schemaVersion") != 1
            or record.get("status") not in ("allocating", "transferring", "conflicted", "recovered")
            or record.get("task") != str(task) or record.get("replacementBranch") != branch
            or not same_object(record.get("workspaceIdentity"), path_identity(workspace))
            or not same_object(record.get("taskIdentity"), path_identity(task))):
        raise ValueError("Recovery record does not match this exact task and replacement; leave it in place.")
    return record


def save(path, result, task, workspace, *, first=False):
    no_symlink_components(path.parent, workspace)
    if first:
        prepare_locked_category(paths(task, "evidence", workspace), "evidence")
        path.parent.mkdir(mode=0o700, exist_ok=True)
    record = dict(result, schemaVersion=1, task=str(task), taskIdentity=path_identity(task),
                  workspaceIdentity=path_identity(workspace))
    write_atomic(path, json.dumps(record, indent=2) + "\n", exclusive=first, new_mode=0o600)
