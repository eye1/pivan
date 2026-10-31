"""Exact absent-worktree registration transactions; never remove target contents.

Git's worktree remove can delete a recreated directory. Instead reserve the absent
name atomically with a journaled, maintenance-owned regular inode, then operate
only on pinned registration descriptors. Unknown/partial transactions preserve
both their journal and reservation; origin cleanup must not pass that uncertainty.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import stat
import uuid

from task_resource_fence import DIRECTORY_FLAGS
from task_scratch import no_symlink_components, path_identity
from task_worktree_owner import NAME, git_path
from worktree_paths import canonical_root, worktree_path
import task_retention_identity as identities

MODE = "orphan-registration-v1"


def validate_proof(proof):
    required = {"mode", "identity", "parent", "registration", "admin", "owner", "primary", "common", "ancestors", "entries"}
    if (not isinstance(proof, dict) or set(proof) not in (required, required | {"guard"})
            or proof["mode"] != MODE or proof["identity"] is not None
            or not isinstance(proof["admin"], str) or not Path(proof["admin"]).is_absolute()
            or not isinstance(proof["owner"], dict)
            or any(not isinstance(proof[field], list) or len(proof[field]) != 4 for field in ("parent", "registration", "primary"))
            or not isinstance(proof["common"], list) or len(proof["common"]) != 2
            or not isinstance(proof["entries"], dict) or not 1 <= len(proof["entries"]) <= 4096
            or not isinstance(proof["ancestors"], list) or len(proof["ancestors"]) != 5):
        raise ValueError("corrupt orphan registration transaction; preserve")
    for name, value in proof["entries"].items():
        parts = Path(name).parts if isinstance(name, str) else ()
        if (not parts or Path(name).is_absolute() or any(part in (".", "..") for part in parts)
                or len(parts) > 18 or not isinstance(value, list) or len(value) != 2
                or not isinstance(value[0], list) or len(value[0]) != 4
                or value[0][2] not in (stat.S_IFDIR, stat.S_IFREG)
                or (value[0][2] == stat.S_IFREG and not re.fullmatch(r"[a-f0-9]{64}", str(value[1])))):
            raise ValueError("corrupt orphan registration entry identity")
    guard = proof.get("guard")
    if guard is not None and (not isinstance(guard, dict) or set(guard) != {"source", "identity", "token"}
            or not isinstance(guard["source"], str) or not Path(guard["source"]).is_absolute()
            or not isinstance(guard["identity"], list) or len(guard["identity"]) != 4
            or guard["identity"][2] != stat.S_IFREG
            or not re.fullmatch(r"[a-f0-9]{32}\n", str(guard["token"]))):
        raise ValueError("corrupt orphan registration guard identity")


def regular(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > 64 * 1024 * 1024:
            raise ValueError("unsafe/oversized registration file")
        with os.fdopen(os.dup(fd), "rb") as stream:
            content = stream.read(64 * 1024 * 1024 + 1)
        if len(content) > 64 * 1024 * 1024:
            raise ValueError("registration file grew beyond bound")
        return content
    finally:
        os.close(fd)


def tree(path):
    result = {}
    def visit(directory, prefix):
        for name in sorted(os.listdir(directory)):
            if len(Path(prefix).parts) > 16:
                raise ValueError("registration tree depth exceeds bounded scope")
            info = os.stat(name, dir_fd=directory, follow_symlinks=False)
            identity = [info.st_dev, info.st_ino, stat.S_IFMT(info.st_mode), getattr(info, "st_birthtime", None)]
            relative = str(Path(prefix) / name)
            if identity[2] not in (stat.S_IFDIR, stat.S_IFREG):
                raise ValueError("redirected/special registration entry; preserve")
            flags = DIRECTORY_FLAGS if identity[2] == stat.S_IFDIR else os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            child = os.open(name, flags, dir_fd=directory)
            try:
                opened = os.fstat(child)
                if (opened.st_dev, opened.st_ino) != (info.st_dev, info.st_ino):
                    raise ValueError("registration entry changed while opening")
                identity = identities.descriptor(child)
                if identity[2] == stat.S_IFDIR:
                    result[relative] = [identity, None]
                    visit(child, relative)
                else:
                    if opened.st_size > 64 * 1024 * 1024:
                        raise ValueError("registration file exceeds bounded scope")
                    with os.fdopen(os.dup(child), "rb") as stream:
                        content = stream.read(64 * 1024 * 1024 + 1)
                    if len(content) > 64 * 1024 * 1024:
                        raise ValueError("registration file grew beyond bound")
                    result[relative] = [identity, hashlib.sha256(content).hexdigest()]
                if len(result) > 4096:
                    raise ValueError("registration tree exceeds bounded reconciliation scope")
            finally:
                os.close(child)
    descriptor = os.open(path, DIRECTORY_FLAGS)
    try:
        visit(descriptor, "")
    finally:
        os.close(descriptor)
    return result


def topology(root, resource):
    target, primary = resource["path"], resource["primary"]
    if resource.get("physicalDiscovery"):
        from task_retention_discovery import target_topology
        target_topology(target)
        expected = target  # Receipt/registration proof, never mutable branch spelling.
    else:
        expected = worktree_path(resource["metadata"]["name"], resource["branch"])
    base = canonical_root()
    no_symlink_components(target, base)
    common = Path(git_path(primary, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    no_symlink_components(common, primary)
    admin = resource["admin"]
    no_symlink_components(admin, common)
    if target != expected or target in (root, primary) or admin.parent != common / "worktrees":
        raise ValueError("orphan registration topology disagrees with canonical association")
    ancestors = [base, target.parent, primary, common, admin.parent]
    observed = [identities.current(path) for path in ancestors]
    if any(identity[2] != stat.S_IFDIR for identity in observed):
        raise ValueError("missing/non-directory orphan registration ancestor")
    if path_identity(base)[0] != path_identity(target.parent)[0]:
        raise ValueError("orphan worktree parent mount/device boundary")
    return common, [[str(path), identity] for path, identity in zip(ancestors, observed)]


def discover(root, task, repo, inventory=None):
    from repository_paths import repository_path
    import task_retention_worktrees as worktrees
    target = worktree_path(repo["name"], repo["featureBranch"])
    if os.path.lexists(target):
        return []
    # Workspace source associations may own the workspace's own common Git dir.
    primaries = [repository_path(repo["name"])]
    if repo["name"] == root.name and root not in primaries:
        primaries.append(root)
    matches = []
    for primary in primaries:
        if not primary.is_dir():
            continue
        common_key = (str(primary), "common")
        common = None if inventory is None else inventory.get(common_key)
        if common is None:
            common = Path(git_path(primary, "rev-parse", "--path-format=absolute", "--git-common-dir"))
            if inventory is not None:
                inventory[common_key] = common
        no_symlink_components(common, primary)
        parent = common / "worktrees"
        no_symlink_components(parent, common)
        if not parent.exists():
            continue
        key = str(primary)
        cached = None if inventory is None else inventory.get(key)
        if cached is None:
            listed = worktrees.git(primary, "worktree", "list", "--porcelain", "-z").split("\0")
            entries = list(parent.iterdir())
            if len(entries) > 4096:
                raise ValueError("registration discovery exceeds bounded scope")
            descriptors = []
            for admin in entries:
                if admin.is_symlink() or not admin.is_dir():
                    continue
                try:
                    descriptors.append((admin, regular(admin / "gitdir").decode().strip()))
                except (OSError, ValueError):
                    continue
            cached = listed, descriptors
            if inventory is not None:
                inventory[key] = cached
        listed, descriptors = cached
        listed_target = "worktree " + str(target) in listed
        matched = False
        for admin, association in descriptors:
            if association != str(target / ".git"):
                continue
            matched = True
            resource = {"path": target, "primary": primary, "branch": repo["featureBranch"],
                        "base": repo["baseBranch"].removeprefix("origin/"), "metadata": repo,
                        "admin": admin, "workspace": root, "registrationOnly": True}
            inspect(root, task, resource, ())
            matches.append(resource)
        if listed_target and not matched:
            raise ValueError("listed absent worktree lacks a safe exact registration proof")
    if len(matches) > 1:
        raise ValueError("multiple registrations claim absent canonical worktree")
    return matches


def guard_matches(resource, guard):
    source = Path(guard["source"])
    if (source.parent != resource["workspace"] / "tmp/.pivan-maintenance"
            or not re.fullmatch(r"orphan-[a-f0-9]{32}\.guard", source.name)
            or not re.fullmatch(r"[a-f0-9]{32}\n", guard["token"])):
        raise ValueError("invalid orphan transaction guard binding")
    no_symlink_components(source, resource["workspace"])
    if not identities.matches(guard["identity"], source) or regular(source).decode() != guard["token"]:
        raise ValueError("orphan transaction guard source changed")
    target = resource["path"]
    if os.path.lexists(target):
        if not identities.matches(guard["identity"], target) or regular(target).decode() != guard["token"]:
            raise ValueError("orphan target recreated/replaced; preserve")
        return True
    return False


def require_reservation(resource, guard):
    if not guard_matches(resource, guard):
        raise ValueError("orphan target reservation lost before registration effect")


def corroborate_association(root, task, resource, head):
    """Absent targets require a current independent exact path/HEAD association.

    A receipt alone has no immutable pathname. Missing current corroboration is
    retained for review; scheduled retention never reconstructs it from history.
    """
    from repository_paths import repository_path
    from worktree_paths import normalize_segment
    target, primary = resource["path"], resource["primary"]

    def matches(records):
        for repo in records:
            if not isinstance(repo, dict):
                continue
            name, branch = repo.get("name"), repo.get("featureBranch")
            if not isinstance(name, str) or not isinstance(branch, str) or not branch:
                continue
            if head != "ref: refs/heads/" + branch:
                continue
            if target == worktree_path(name, branch):
                return True
            if (target.name == normalize_segment(branch) and target.parent.name == normalize_segment(primary.name)
                    and (primary == root or repository_path(name) == primary)):
                return True
        return False

    if matches([resource["metadata"]]):
        return
    raise ValueError("orphan registration lacks independent current target/HEAD association; preserve and reconcile")


def inspect(root, task, resource, tasks):
    import task_retention_worktrees as worktrees
    common, ancestors = topology(root, resource)
    previous = resource.get("residualProof")
    target, admin = resource["path"], resource["admin"]
    worktrees.scheduled_shared_reference(root, task, resource, tasks)
    if previous:
        validate_proof(previous)
        receipt = previous["owner"]
        if (receipt.get("workspace") != str(root) or receipt.get("task") != str(task.relative_to(root))
                or not identities.owner_matches(receipt, "workspaceIdentity", root, root)
                or not identities.owner_matches(receipt, "taskIdentity", task, root)
                or receipt.get("exclusive") is not True):
            raise ValueError("orphan registration workspace/task owner changed")
        if (previous.get("mode") != MODE or previous["admin"] != str(admin)
                or not identities.ancestors_match(previous["ancestors"], ancestors)
                or not identities.matches(previous["parent"], target.parent)
                or not identities.matches(previous["primary"], resource["primary"])
                or previous["common"][0] != str(common)
                or not identities.matches(previous["common"][1], common)
                or not identities.same(identities.owner_value(receipt, "registration", root), previous["registration"])
                or identities.owner_value(receipt, "identity", root)[2] != stat.S_IFDIR):
            raise ValueError("orphan registration ancestors/owner topology changed")
        if previous.get("guard"):
            guard = previous["guard"]
            if not (not os.path.lexists(admin) and not os.path.lexists(target)
                    and not os.path.lexists(guard["source"])):
                guard_matches(resource, guard)
        elif os.path.lexists(target):
            raise ValueError("orphan target recreated before reservation")
        if os.path.lexists(admin):
            if not identities.matches(previous["registration"], admin):
                raise ValueError("orphan registration replaced")
            current = tree(admin)
            if any(not identities.entry_matches(previous["entries"].get(name), value) for name, value in current.items()):
                raise ValueError("orphan registration changed during reconciliation")
        return previous
    if os.path.lexists(target):
        raise ValueError("orphan target is no longer absent")
    receipt_path = admin / NAME
    receipt = json.loads(regular(receipt_path))
    registration = identities.current(admin)
    if (receipt.get("schemaVersion") != 1 or receipt.get("exclusive") is not True
            or receipt.get("workspace") != str(root) or receipt.get("task") != str(task.relative_to(root))
            or not identities.owner_matches(receipt, "workspaceIdentity", root, root)
            or not identities.owner_matches(receipt, "taskIdentity", task, root)
            or not identities.owner_matches(receipt, "registration", admin, root)
            or identities.owner_value(receipt, "identity", root)[2] != stat.S_IFDIR):
        raise ValueError("orphan registration lacks matching exclusive owner/topology; preserve")
    if regular(admin / "commondir").decode().strip() != "../..":
        raise ValueError("orphan registration common Git association changed")
    if regular(admin / "gitdir").decode().strip() != str(target / ".git"):
        raise ValueError("orphan registration gitdir changed")
    head = regular(admin / "HEAD").decode().strip()
    if resource.get("residualPhysicalProof"):
        # An actual started physical effect already pinned the original target
        # pathname/receipt/admin. Revalidate that journal, not historical claims.
        worktrees.residual_proof(root, task, resource, resource["residualPhysicalProof"], tasks)
    elif resource.get("physicalDiscovery"):
        corroborate_association(root, task, resource, head)
    elif head != "ref: refs/heads/" + resource["branch"]:
        raise ValueError("orphan registration HEAD association changed")
    if head.startswith("ref: refs/heads/"):
        association = "branch " + head.removeprefix("ref: ")
    elif re.fullmatch(r"[a-f0-9]{40}|[a-f0-9]{64}", head):
        association = "HEAD " + head
    else:
        raise ValueError("orphan registration HEAD association unavailable")
    listed = worktrees.git(primary := resource["primary"], "worktree", "list", "--porcelain", "-z").split("\0\0")
    matches = [block.split("\0") for block in listed if "worktree " + str(target) in block.split("\0")]
    if len(matches) != 1 or association not in matches[0]:
        raise ValueError("orphan registration/listed checkout association uncertain")
    return {"mode": MODE, "identity": None, "parent": identities.current(target.parent),
            "registration": registration, "admin": str(admin), "owner": receipt,
            "primary": identities.current(primary), "common": [str(common), identities.current(common)],
            "ancestors": ancestors, "entries": tree(admin)}


def remove(root, task, resource, proof, tasks, fd, persist, before_remove):
    # All journal updates precede dependent effects; no original physical inode
    # is ever invented. The guard inode is our new reservation, not the worktree.
    resource = {**resource, "residualProof": proof}
    if inspect(root, task, resource, tasks) != proof:
        raise ValueError("orphan registration proof changed")
    before_remove()
    if not os.path.lexists(resource["admin"]) and not os.path.lexists(resource["path"]):
        if proof.get("guard") and os.path.lexists(proof["guard"]["source"]):
            guard_matches(resource, proof["guard"])
            os.unlink(Path(proof["guard"]["source"]).name, dir_fd=fd)
        return  # reconcile authoritative absence, never count it newly deleted
    if not proof.get("guard"):
        name = "orphan-" + uuid.uuid4().hex + ".guard"
        token = uuid.uuid4().hex + "\n"
        guard_fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=fd)
        try:
            os.write(guard_fd, token.encode())
            os.fsync(guard_fd)
        finally:
            os.close(guard_fd)
        source = root / "tmp/.pivan-maintenance" / name
        proof["guard"] = {"source": str(source), "identity": identities.current(source), "token": token}
        persist()
    guard = proof["guard"]
    parent_fd = os.open(resource["path"].parent, DIRECTORY_FLAGS)
    admin_parent = os.open(resource["admin"].parent, DIRECTORY_FLAGS)
    try:
        if not identities.descriptor_matches(proof["parent"], parent_fd):
            raise ValueError("orphan parent replaced before reservation")
        if not guard_matches(resource, guard):
            # linkat is exclusive and atomic: no empty-directory creation gap,
            # and cross-device/occupied names fail without modifying that target.
            os.link(Path(guard["source"]).name, resource["path"].name,
                    src_dir_fd=fd, dst_dir_fd=parent_fd, follow_symlinks=False)
        require_reservation(resource, guard)
        inspect(root, task, resource, tasks)
        before_remove()
        admin = resource["admin"]
        if os.path.lexists(admin):
            admin_fd = os.open(admin.name, DIRECTORY_FLAGS, dir_fd=admin_parent)
            try:
                if not identities.descriptor_matches(proof["registration"], admin_fd):
                    raise ValueError("orphan registration replaced at descriptor boundary")
                # Original file/inode inventory is bounded and exact. Never
                # traverse a newly added entry or follow a symlink. Pins ensure
                # a renamed admin cannot redirect deletion to a replacement.
                for name in sorted(proof["entries"], key=lambda name: (-name.count("/"), name)):
                    require_reservation(resource, guard)
                    before_remove()
                    entry = admin / name
                    if not os.path.lexists(entry):
                        continue  # journaled partial effect, not new permission
                    if not identities.entry_matches(proof["entries"][name], tree(admin).get(name)):
                        raise ValueError("orphan registration entry replaced during effect")
                    # Descendant directories need their own no-follow descriptors.
                    parts = Path(name).parts
                    descriptors = [os.dup(admin_fd)]
                    try:
                        for index, part in enumerate(parts[:-1]):
                            descriptors.append(os.open(part, DIRECTORY_FLAGS, dir_fd=descriptors[-1]))
                            expected = proof["entries"][str(Path(*parts[:index + 1]))][0]
                            if not identities.descriptor_matches(expected, descriptors[-1]):
                                raise ValueError("orphan registration descendant replaced")
                        info = os.stat(parts[-1], dir_fd=descriptors[-1], follow_symlinks=False)
                        if (info.st_ino != proof["entries"][name][0][1]
                                or not identities.matches(proof["entries"][name][0], entry)):
                            raise ValueError("orphan registration entry replaced at unlink boundary")
                        if not identities.matches(proof["registration"], admin):
                            raise ValueError("orphan registration renamed/replaced before unlink")
                        require_reservation(resource, guard)
                        if proof["entries"][name][0][2] == stat.S_IFDIR:
                            os.rmdir(parts[-1], dir_fd=descriptors[-1])
                        else:
                            os.unlink(parts[-1], dir_fd=descriptors[-1])
                    finally:
                        for descriptor in reversed(descriptors):
                            os.close(descriptor)
                require_reservation(resource, guard)
                before_remove()
                require_reservation(resource, guard)
                if not identities.matches(proof["registration"], admin) or os.listdir(admin_fd):
                    raise ValueError("orphan registration replaced/nonempty after effect")
                os.rmdir(admin.name, dir_fd=admin_parent)
            finally:
                os.close(admin_fd)
        if os.path.lexists(admin):
            raise ValueError("orphan registration absence unconfirmed")
        if not guard_matches(resource, guard):
            raise ValueError("orphan target reservation unexpectedly absent")
        os.unlink(resource["path"].name, dir_fd=parent_fd)
        os.unlink(Path(guard["source"]).name, dir_fd=fd)
    finally:
        os.close(admin_parent)
        os.close(parent_fd)
    if os.path.lexists(resource["path"]) or os.path.lexists(resource["admin"]):
        raise ValueError("orphan reconciliation post-effect uncertainty")
