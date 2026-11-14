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
import sys

# Also invoked directly by task-worktree, outside the CLI import router.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from task_scratch import path_identity, same_object, task_workspace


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


def git_paths(path, *fields):
    """One complete current topology observation, never a reusable permission.

    Keep git_path's older-Git option-echo compatibility, but do not accept a
    partial/extra result as positive evidence for any of the requested fields.
    """
    raw = git(path, "rev-parse", "--path-format=absolute", *fields)
    output = raw.splitlines()
    if output and output[0] == "--path-format=absolute":
        output = output[1:]
    if (len(raw) > 64 * 1024 or not fields or len(output) != len(fields)
            or any("\x00" in value or not Path(value).is_absolute() for value in output)):
        raise ValueError("Git ownership probe returned incomplete or malformed paths")
    return tuple(output)


def registration_paths(worktree):
    worktree = Path(worktree)
    if worktree.is_symlink() or not (worktree / ".git").is_file() or (worktree / ".git").is_symlink():
        raise ValueError("not a physical linked worktree")
    admin, common = map(Path, git_paths(worktree, "--absolute-git-dir", "--git-common-dir"))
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
    return admin, common


def registration(worktree):
    return registration_paths(worktree)[0]


def owner(worktree):
    return read_owner(worktree, registration(worktree))


def read_owner(worktree, admin):
    """Receipt for the caller's just-validated registration, within its boundary."""
    path = admin / NAME
    if path.is_symlink():
        raise ValueError("redirected worktree ownership receipt")
    data = json.loads(path.read_text())
    if not isinstance(data, dict) or data.get("schemaVersion") != 1:
        raise ValueError("malformed worktree ownership receipt")
    if not same_object(data.get("identity"), path_identity(worktree)) or not same_object(data.get("registration"), path_identity(admin)):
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
        from task_retention_identity import binding
        try:
            data["scheduledBinding"] = binding(worktree, workspace, task, admin)
        except (OSError, ValueError):
            # Do not turn unavailable scheduled evidence into a new creation or
            # manual-reader requirement. The incomplete legacy evidence remains
            # readable; scheduled retention diagnoses and preserves it.
            pass
    # A reuser encountering an unowned worktree writes a nonexclusive receipt.
    # O_EXCL arbitrates with a concurrent creator: ownership can never be upgraded
    # after another caller was admitted. An incomplete receipt fails closed.
    try:
        with path.open("x") as handle:
            json.dump(data, handle, sort_keys=True)
            handle.write("\n")
    except FileExistsError:
        existing = owner(worktree)
        if existing.get("exclusive") and (any(existing.get(key) != data[key] for key in ("workspace", "task"))
                or not all(same_object(existing.get(key), data[key]) if data[key] is not None else existing.get(key) is None
                           for key in ("workspaceIdentity", "taskIdentity"))):
            raise ValueError("worktree already belongs to another workspace/task; reuse refused")


def claim_new(worktree, task, *, created):
    bind(worktree, task_workspace(task), task, created=created)


if __name__ == "__main__":
    worktree, workspace, task_input, created = sys.argv[1:]
    workspace = Path(workspace).resolve()
    task = None
    if task_input:
        candidate = Path(task_input)
        matches = [candidate] if candidate.is_absolute() else list((workspace / "epics").glob("*/" + task_input))
        if len(matches) == 1 and (matches[0] / "checklist.md").is_file():
            task = matches[0]
    if task is not None and created != "yes":
        existing = owner(worktree)
        if not existing.get("exclusive"):
            raise ValueError("existing worktree has unknown/nonexclusive task ownership; reuse refused")
    bind(worktree, workspace, task, created=created == "yes")
