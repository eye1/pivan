"""Strict worktree retention proof. Never execute generic audit shell commands."""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from repository_paths import repository_path
from worktree_paths import canonical_root, worktree_path
from task_scratch import no_symlink_components, path_identity, task_scratch_path
from task_worktree_owner import git, owner, registration


def associated(root, task, metadata, scratch):
    resources = []
    for repo in (metadata or {}).get("repositories", []):
        name, branch, base = (repo.get(key) for key in ("name", "featureBranch", "baseBranch"))
        if not all(isinstance(value, str) and value for value in (name, branch, base)):
            raise ValueError("incomplete task repository ownership metadata")
        candidate = worktree_path(name, branch)
        if os.path.lexists(candidate):
            no_symlink_components(candidate, canonical_root())
            workspace_common = git(root, "rev-parse", "--path-format=absolute", "--git-common-dir")
            candidate_common = git(candidate, "rev-parse", "--path-format=absolute", "--git-common-dir")
            primary = root if candidate_common == workspace_common else repository_path(name)
            resources.append({"path": candidate, "primary": primary, "branch": branch,
                              "base": base.removeprefix("origin/"), "metadata": repo})
    aliases = []
    if os.path.lexists(scratch):
        no_symlink_components(scratch, root)
        named = scratch / "source-worktrees"
        no_symlink_components(named, root)
        if named.exists():
            if not named.is_dir():
                raise ValueError("source alias parent is not a directory")
            aliases.extend(named.iterdir())
        if os.path.lexists(scratch / "source-worktree"):
            aliases.append(scratch / "source-worktree")
    targets = {str(item["path"]) for item in resources}
    for alias in aliases:
        if not alias.is_symlink():
            raise ValueError("source alias is not a symlink; preserve scratch")
        target = Path(os.readlink(alias))
        if not target.is_absolute():
            raise ValueError("relative source alias ownership is uncertain")
        if os.path.lexists(target) and str(target) not in targets:
            raise ValueError("source alias has no matching task repository ownership")
    return resources


def merged_proof(primary, worktree, branch, base, metadata):
    prs = metadata.get("pullRequests", [])
    if any(pr.get("state") != "MERGED" for pr in prs):
        raise ValueError("open, closed-unmerged or unknown task PR state")
    head = git(worktree, "rev-parse", "HEAD")
    remote = git(primary, "ls-remote", "--exit-code", "origin", f"refs/heads/{base}")
    rows = [line.split() for line in remote.splitlines()]
    if len(rows) != 1 or len(rows[0]) != 2 or rows[0][1] != f"refs/heads/{base}":
        raise ValueError("ambiguous remote base evidence")
    base_sha = rows[0][0]
    def reachable(commit):
        result = subprocess.run(["git", "-C", str(primary), "merge-base", "--is-ancestor", commit, base_sha],
                                capture_output=True, text=True, timeout=30, check=False)
        if result.returncode not in (0, 1):
            raise ValueError("current remote base object unavailable; preserve worktree")
        return result.returncode == 0
    if reachable(head):
        return head
    # Squash/rebase delivery needs authoritative exact-head merged-PR evidence,
    # plus merge commit reachability from the current remote base. CLOSED is not
    # a merge proof and remote feature-branch disappearance proves nothing.
    result = subprocess.run(["gh", "pr", "list", "--state", "all", "--head", branch,
                             "--limit", "100", "--json", "state,headRefOid,baseRefName,mergeCommit"],
                            cwd=primary, text=True, capture_output=True, timeout=30, check=False)
    if result.returncode:
        raise ValueError("authoritative merged PR evidence unavailable")
    items = json.loads(result.stdout)
    if not isinstance(items, list) or len(items) >= 100 or any(item.get("state") == "OPEN" for item in items):
        raise ValueError("ambiguous or open branch PR evidence")
    matches = [item for item in items if item.get("headRefOid") == head and item.get("baseRefName") == base]
    if len(matches) != 1 or matches[0].get("state") != "MERGED":
        raise ValueError("worktree HEAD lacks a unique merged PR proof")
    merge = (matches[0].get("mergeCommit") or {}).get("oid")
    if not isinstance(merge, str) or not reachable(merge):
        raise ValueError("merge commit is not reachable from the current remote base")
    return head


def shared_reference(root, task, resource, tasks):
    for other in tasks:
        if other == task:
            continue
        metadata_path = other / "kanban.json"
        no_symlink_components(metadata_path, root)
        if metadata_path.exists():
            metadata = json.loads(metadata_path.read_text())
            if not isinstance(metadata, dict) or not isinstance(metadata.get("repositories", []), list):
                raise ValueError("uncertain workspace worktree-reference catalog")
            for repo in metadata.get("repositories", []):
                if not isinstance(repo, dict):
                    raise ValueError("malformed workspace repository reference")
                if repo.get("name") == resource["metadata"]["name"] and repo.get("featureBranch") == resource["branch"]:
                    raise ValueError("worktree is referenced by another task")
        scratch = task_scratch_path(other, root)
        named = scratch / "source-worktrees"
        no_symlink_components(named, root)
        aliases = list(named.iterdir()) if named.is_dir() else []
        aliases.append(scratch / "source-worktree")
        if any(alias.is_symlink() and os.readlink(alias) == str(resource["path"]) for alias in aliases):
            raise ValueError("worktree has another task's source alias")


def inspect(root, task, resource, tasks=()):
    path, primary = resource["path"], resource["primary"]
    no_symlink_components(path, canonical_root())
    if path_identity(path)[0] != path_identity(canonical_root())[0]:
        raise ValueError("worktree mount/device boundary")
    shared_reference(root, task, resource, tasks)
    if path == primary or not path.is_dir():
        raise ValueError("primary or missing worktree is protected")
    receipt = owner(path)
    if (receipt.get("exclusive") is not True or receipt.get("workspace") != str(root)
            or receipt.get("task") != str(task.relative_to(root))
            or receipt.get("workspaceIdentity") != path_identity(root)
            or receipt.get("taskIdentity") != path_identity(task)):
        raise ValueError("legacy, shared or conflicting worktree ownership; preserve")
    expected_common = Path(git(primary, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    actual_common = Path(git(path, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    if actual_common != expected_common:
        raise ValueError("worktree does not belong to expected primary repository")
    admin = registration(path)
    if (admin / "locked").exists() or list(admin.glob("*.lock")) or list(expected_common.glob("*.lock")):
        raise ValueError("Git operation/worktree lock present")
    if git(path, "branch", "--show-current") != resource["branch"]:
        raise ValueError("worktree branch ownership changed")
    if git(path, "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"):
        raise ValueError("dirty or untracked worktree content")
    head = merged_proof(primary, path, resource["branch"], resource["base"], resource["metadata"])
    return {"identity": path_identity(path), "parent": path_identity(path.parent), "head": head}


def remove(root, task, resource, proof, tasks=(), *, before_remove=None):
    # A second authoritative check runs immediately before ordinary Git removal.
    if inspect(root, task, resource, tasks) != proof:
        raise ValueError("worktree changed immediately before removal")
    if before_remove is not None:
        before_remove()  # Caller repeats live-use/cancellation after possibly slow Git proof.
    result = subprocess.run(["git", "-C", str(resource["primary"]), "worktree", "remove", "--", str(resource["path"])],
                            text=True, capture_output=True, timeout=60, check=False)
    if result.returncode:
        raise RuntimeError("ordinary Git worktree removal failed; preserve residuals: " + result.stderr.strip()[:500])
