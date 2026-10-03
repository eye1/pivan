"""Disposable terminal worktrees: exact ownership, never content/delivery proof.

Manual Sources removal deliberately keeps its independent clean/merged contract.
"""
from __future__ import annotations

import os
from pathlib import Path
import subprocess

from task_scratch import no_symlink_components, path_identity, task_scratch_path
from task_worktree_owner import owner, registration
from task_retention_worktrees import exclusive_owner, git_path
from worktree_paths import canonical_root, worktree_path

LIMIT = 10000


def inventory(root):
    """Bounded direct-child receipt inventory; names alone grant no ownership."""
    result = {}
    base = canonical_root()
    no_symlink_components(base, base)
    if not base.exists():
        return result
    count = 0
    for repository in sorted(base.iterdir()):
        if repository.is_symlink() or not repository.is_dir():
            continue
        for path in sorted(repository.iterdir()):
            count += 1
            if count > LIMIT:
                raise ValueError("worktree inventory exceeds bounded retention scope")
            if path.is_symlink() or not path.is_dir():
                continue
            try:
                receipt = owner(path)
                if receipt.get("workspace") == str(root) and receipt.get("exclusive") is True:
                    result.setdefault(receipt.get("task"), []).append(path)
            except (OSError, ValueError, subprocess.SubprocessError):
                # No authoritative receipt, no deletion permission. Explicit task
                # references below still surface an invalid/unowned target.
                continue
    return result


def associated(root, task, metadata, owned):
    paths = set(owned.get(str(task.relative_to(root)), []))
    for repo in (metadata or {}).get("repositories", []):
        name, branch = repo.get("name"), repo.get("featureBranch")
        if isinstance(name, str) and name and isinstance(branch, str) and branch:
            path = worktree_path(name, branch)
            if os.path.lexists(path):
                paths.add(path)
    scratch = task_scratch_path(task, root)
    named = scratch / "source-worktrees"
    no_symlink_components(named, root)
    aliases = list(named.iterdir()) if named.is_dir() else []
    aliases.append(scratch / "source-worktree")
    for alias in aliases:
        if alias.is_symlink():
            target = Path(os.readlink(alias))
            if not target.is_absolute():
                raise ValueError("relative source alias ownership is uncertain")
            if os.path.lexists(target):
                paths.add(target)
    return sorted(paths)


def competing_reference(root, task, path, tasks):
    # Incomplete unrelated records do not weaken an exclusive physical receipt.
    # Concrete competing references and aliases still refuse shared targets.
    from task_retention_worktrees import read_references
    for other in tasks:
        if other == task:
            continue
        for repo in read_references(root, other):
            if not isinstance(repo, dict):
                continue
            name, branch = repo.get("name"), repo.get("featureBranch")
            if all(isinstance(value, str) and value for value in (name, branch)):
                if worktree_path(name, branch) == path:
                    raise ValueError("worktree is referenced by another task")
        scratch = task_scratch_path(other, root)
        named = scratch / "source-worktrees"
        no_symlink_components(named, root)
        aliases = list(named.iterdir()) if named.is_dir() else []
        aliases.append(scratch / "source-worktree")
        if any(alias.is_symlink() and alias.resolve() == path for alias in aliases):
            raise ValueError("worktree has another task's source alias")


def inspect(root, task, path, tasks):
    base = canonical_root()
    no_symlink_components(path, base)
    if len(path.relative_to(base).parts) != 2 or not path.is_dir():
        raise ValueError("target is not an exact app-owned worktree directory")
    identity = path_identity(path)
    if identity[0] != path_identity(base)[0]:
        raise ValueError("worktree mount/device boundary")
    receipt = exclusive_owner(root, task, path)
    admin = registration(path)
    common = Path(git_path(path, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    # Git's primary registration is independent of task catalog completeness.
    from task_worktree_owner import git
    entries = git(path, "worktree", "list", "--porcelain").splitlines()
    if not entries or not entries[0].startswith("worktree "):
        raise ValueError("primary Git registration is unavailable")
    primary = Path(entries[0][len("worktree "):])
    no_symlink_components(primary, primary)
    if primary.samefile(path) or common != Path(git_path(primary, "rev-parse", "--path-format=absolute", "--git-common-dir")):
        raise ValueError("primary or foreign worktree is protected")
    if (admin / "locked").exists() or list(admin.glob("*.lock")) or list(common.glob("*.lock")):
        raise ValueError("Git operation/worktree lock present")
    competing_reference(root, task, path, tasks)
    return {"identity": identity, "parent": path_identity(path.parent),
            "registration": path_identity(admin), "admin": str(admin),
            "common": str(common), "commonIdentity": path_identity(common),
            "primary": str(primary), "primaryIdentity": path_identity(primary), "receipt": receipt}


def remove(root, task, path, proof, tasks, *, guard):
    if inspect(root, task, path, tasks) != proof:
        raise ValueError("worktree ownership changed immediately before removal")
    guard()  # Fresh lifecycle, admission, cancellation and live-target checks.
    if (path_identity(path) != proof["identity"]
            or path_identity(path.parent) != proof["parent"]
            or path_identity(registration(path)) != proof["registration"]
            or exclusive_owner(root, task, path) != proof["receipt"]):
        raise ValueError("worktree target changed immediately before removal")
    result = subprocess.run(["git", "-C", proof["primary"], "worktree", "remove", "--force", "--", str(path)],
                            text=True, capture_output=True, timeout=60, check=False)
    if result.returncode:
        raise RuntimeError("scheduled Git worktree removal failed; preserve residuals: " + result.stderr.strip()[:500])
    if os.path.lexists(path) or os.path.lexists(proof["admin"]):
        raise RuntimeError("Git reported removal but worktree/registration residuals remain")
