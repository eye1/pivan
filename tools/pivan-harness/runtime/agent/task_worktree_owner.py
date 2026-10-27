"""Retention ownership receipts bound to Git's registered worktree identity.

Only newly created worktrees may acquire a receipt. Legacy/unowned worktrees are
preserved; an alias or a branch-name match alone cannot establish exclusive owner.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
import os
from pathlib import Path
import subprocess

from task_scratch import path_identity, task_workspace


NAME = "pivan-task-owner-v1.json"


def git(path, *args):
    from task_retention_progress import probe_timeout
    result = subprocess.run(["git", "-C", str(path), *args], text=True, capture_output=True,
                            check=False, timeout=probe_timeout("ownership"))
    if result.returncode:
        raise ValueError("Git ownership probe failed: " + result.stderr.strip()[:500])
    return result.stdout.strip()


def git_path(path, *args):
    # Older compatible Git may echo an unsupported path-format option first.
    output = git(path, *args).splitlines()
    if not output:
        raise ValueError("Git ownership probe returned no path")
    return output[-1]


def registration(worktree):
    worktree = Path(worktree)
    if worktree.is_symlink() or not (worktree / ".git").is_file() or (worktree / ".git").is_symlink():
        raise ValueError("not a physical linked worktree")
    admin = Path(git_path(worktree, "rev-parse", "--absolute-git-dir"))
    common = Path(git_path(worktree, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    if admin.is_symlink() or not admin.parent.samefile(common / "worktrees"):
        raise ValueError("worktree is not in the repository registration directory")
    registered = Path((admin / "gitdir").read_text().strip())
    # Git may record macOS /var while callers use /private/var. Compare the
    # registered physical directory/file, not spelling; this reference is never
    # a deletion target, and retention separately rejects candidate aliases.
    if (registered.name != ".git" or registered.is_symlink()
            or not registered.parent.samefile(worktree)
            or not registered.samefile(worktree / ".git")):
        raise ValueError("Git worktree registration identity conflict")
    return admin


def owner(worktree):
    admin = registration(worktree)
    path = admin / NAME
    if path.is_symlink():
        raise ValueError("redirected worktree ownership receipt")
    data = json.loads(path.read_text())
    if not isinstance(data, dict) or data.get("schemaVersion") != 1:
        raise ValueError("malformed worktree ownership receipt")
    if data.get("identity") != path_identity(worktree) or data.get("registration") != path_identity(admin):
        raise ValueError("worktree ownership identity changed")
    return data


def bind(worktree, workspace, task, *, created):
    worktree, workspace = Path(worktree), Path(workspace)
    task = Path(task) if task else None
    if task is not None:
        task_workspace(task, workspace)
    admin = registration(worktree)
    path = admin / NAME
    data = {"schemaVersion": 1, "workspace": str(workspace),
            "task": str(task.relative_to(workspace)) if task else None,
            "workspaceIdentity": path_identity(workspace),
            "taskIdentity": path_identity(task) if task else None,
            "exclusive": bool(created and task), "identity": path_identity(worktree),
            "registration": path_identity(admin)}
    if created and task:
        # Written only on successful physical creation, never on reuse/rebind.
        data["createdAt"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    # A reuser encountering an unowned worktree writes a nonexclusive receipt.
    # O_EXCL arbitrates with a concurrent creator: ownership can never be upgraded
    # after another caller was admitted. An incomplete receipt fails closed.
    try:
        with path.open("x") as handle:
            json.dump(data, handle, sort_keys=True)
            handle.write("\n")
    except FileExistsError:
        existing = owner(worktree)
        if existing.get("exclusive") and any(existing.get(key) != data[key] for key in ("workspace", "task", "workspaceIdentity", "taskIdentity")):
            raise ValueError("worktree already belongs to another workspace/task; reuse refused")


def claim_new(worktree, task, *, created):
    bind(worktree, task_workspace(task), task, created=created)


if __name__ == "__main__":
    import sys
    worktree, workspace, task_input, created = sys.argv[1:]
    workspace = Path(workspace).resolve()
    task = None
    if task_input:
        candidate = Path(task_input)
        matches = [candidate] if candidate.is_absolute() else list((workspace / "epics").glob("*/" + task_input))
        if len(matches) == 1 and (matches[0] / "checklist.md").is_file():
            task = matches[0]
    bind(worktree, workspace, task, created=created == "yes")
