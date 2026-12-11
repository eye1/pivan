from __future__ import annotations

from contextlib import ExitStack
from datetime import datetime, timezone
import os
from pathlib import Path
import subprocess

from storage_classification_rules import Refusal, protected_descendant
from storage_classify import Classifier, ProcessUse, run
from storage_lease import DIRECTORY_FLAGS, LeaseBusy, storage_change
from storage_measure import Budget, measure
from storage_roots import locate, resolve_roots
from task_resource_fence import AdmissionBusy, admission, maintenance, verify_admission, verify_maintenance
from task_scratch import no_symlink_components, path_identity, same_object

SCHEMA_VERSION = 1
GLOB = set("*?[]{}")
DESCENDANT_SECONDS = 60
DESCENDANT_ENTRIES = 2_000_000
REPOSITORY_KINDS = ("task-scratch", "scratch-bulk")


class Kept(ValueError):
    pass


def admit(roots, raw):
    if not raw or raw != os.path.normpath(raw) or not os.path.isabs(raw) or raw.endswith("/"):
        raise Kept("not an exact absolute normalized path")
    if GLOB & set(raw) or ".." in Path(raw).parts:
        raise Kept("globs and parent references are not accepted")
    path = Path(raw)
    if path in (roots.workspace, roots.repositories, roots.worktrees):
        raise Kept("a root or category root is never removed")
    location = locate(roots, path)
    if location is None:
        raise Kept("outside the workspace, repositories and worktree roots")
    if not location.relative:
        raise Kept("a root or category root is never removed")
    if location.category == "taskFiles":
        raise Kept("task files (epics/) are excluded")
    try:
        no_symlink_components(path, location.category_root)
        info = os.lstat(path)
        root_info = os.lstat(location.category_root)
    except FileNotFoundError:
        return location, None
    except (OSError, ValueError) as exc:
        raise Kept(str(exc)[:300]) from exc
    if info.st_dev != root_info.st_dev:
        raise Kept("on a different device than its root (mount boundary)")
    return location, info


def tracked(workspace, path):
    try:
        relative = Path(path).relative_to(workspace)
    except ValueError:
        return None
    try:
        result = run(["git", "-C", str(workspace), "ls-files", "-z", "--", str(relative)])
    except (OSError, subprocess.SubprocessError):
        return "Git tracking evidence unavailable"
    if result.returncode:
        return "Git tracking evidence unavailable"
    return "contains files tracked by Git" if result.stdout.strip("\0") else None


def descendants(path, kind):
    result, _ = measure(path, Budget(DESCENDANT_SECONDS, DESCENDANT_ENTRIES))
    if not result.complete:
        raise Kept("descendants could not be fully verified: " + "; ".join(result.reasons)[:300])
    problem = protected_descendant(kind, worktree_links=result.worktree_links, repositories=result.repositories)
    if problem:
        raise Kept(problem)
    return result.allocated


def identities(location):
    chain = [location.category_root]
    for part in location.relative:
        chain.append(chain[-1] / part)
    return [path_identity(item) for item in chain]


def unchanged(expected, location):
    try:
        current = identities(location)
    except FileNotFoundError:
        return False
    return len(current) == len(expected) and all(same_object(old, new) for old, new in zip(expected, current))


def free_bytes(path):
    info = os.statvfs(path)
    return info.f_bavail * info.f_frsize


class Removal:
    def __init__(self, workspace, *, now=None, policy=None, classifier=None, processes=ProcessUse,
                 worktree_remove=None):
        from task_cleanup_configuration import load
        self.roots = resolve_roots(workspace)
        self.now = now or datetime.now(timezone.utc)
        self.policy = policy or load()
        self.classifier = classifier or Classifier(self.roots, self.now, self.policy)
        self.processes = processes
        self.worktree_remove = worktree_remove or remove_worktree

    def inspect(self, raw):
        location, info = admit(self.roots, raw)
        if info is None:
            return location, None, None
        try:
            item = self.classifier.classify(Path(raw))
        except Refusal as exc:
            raise Kept(str(exc)) from exc
        if item["verdict"] != "candidate":
            raise Kept("; ".join(item["reasons"]) or "kept by the classifier")
        problem = tracked(self.roots.workspace, raw)
        if problem:
            raise Kept(problem)
        if item["kind"] != "worktree":
            item["allocatedBytes"] = descendants(Path(raw), item["kind"])
        return location, info, item

    def one(self, raw, dry_run):
        row = {"path": raw, "state": "kept", "reason": ""}
        try:
            location, info, item = self.inspect(raw)
            if info is None:
                return {**row, "state": "absent", "reason": "path does not exist"}
            row.update(kind=item["kind"], category=item["category"], allocatedBytes=item.get("allocatedBytes"))
            if item["kind"] == "worktree":
                return {**row, **self.worktree(raw, location, dry_run)}
            return {**row, **self.tree(raw, location, item, dry_run)}
        except Kept as exc:
            return {**row, "reason": str(exc)[:500]}
        except (AdmissionBusy, LeaseBusy) as exc:
            return {**row, "reason": f"{exc}; nothing was removed"[:500]}
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
            return {**row, "reason": f"refused before effects: {exc}"[:500]}

    def fresh_use(self, path):
        use, _ = self.processes().check(path)
        if use:
            raise Kept("; ".join(use["reasons"]))

    def tree(self, raw, location, item, dry_run):
        path = Path(raw)
        try:
            expected = identities(location)
        except FileNotFoundError:
            return {"state": "absent", "reason": "path disappeared before removal"}
        workspace = self.roots.workspace
        with ExitStack() as stack:
            directory = stack.enter_context(maintenance(workspace))
            root_fd = stack.enter_context(admission(workspace))
            owner = (item.get("owner") or {})
            if item["kind"] in REPOSITORY_KINDS and owner.get("task"):
                from task_scratch_categories import scratch_lease
                task = workspace / "epics" / owner["epic"] / owner["task"]
                stack.enter_context(scratch_lease(task, workspace, operation="manual removal", wait=False))
            if not os.path.lexists(path):
                return {"state": "absent", "reason": "path disappeared before removal"}
            fresh = self.classifier.classify(path)
            if fresh["verdict"] != "candidate":
                raise Kept("; ".join(fresh["reasons"]) or "no longer a candidate")
            self.fresh_use(path)
            if not unchanged(expected, location):
                raise Kept("target or an ancestor was replaced since admission")
            if dry_run:
                return {"state": "wouldRemove", "reason": item["reasons"][0] if item["reasons"] else ""}
            verify_admission(workspace, root_fd)
            verify_maintenance(workspace, directory)
            with storage_change(location, path) as lease:
                if not unchanged(expected, location):
                    raise Kept("target or an ancestor was replaced at the effect boundary")
                return self.remove_tree(path, expected, item["kind"], lease)

    def remove_tree(self, path, expected, kind, lease):
        from task_retention import legacy_safety
        safety = legacy_safety()
        identity = expected[-1]
        parent = os.open(path.parent, DIRECTORY_FLAGS)
        try:
            info = os.fstat(parent)
            if [info.st_dev, info.st_ino] != expected[-2][:2]:
                raise Kept("parent directory replaced at the effect boundary")
            scratch = kind in REPOSITORY_KINDS or kind == "unowned-scratch"
            try:
                safety.remove_tree_at(parent, path.name, identity[0],
                                      allow_repository_markers=kind in REPOSITORY_KINDS,
                                      allow_special_entries=scratch,
                                      expected_identity=identity[:2])
            except (OSError, ValueError) as exc:
                survives = os.path.lexists(path)
                return {"state": "partial" if survives else "removed", "lease": lease,
                        "reason": (f"removal stopped: {exc}; part of the path survives" if survives
                                   else f"removed; a late error was reported: {exc}")[:500]}
        finally:
            os.close(parent)
        return {"state": "removed", "reason": "removed under the storage-change lease", "lease": lease}

    def worktree(self, raw, location, dry_run):
        return self.worktree_remove(self.roots.workspace, raw, location, dry_run, self.fresh_use)


def remove_worktree(workspace, raw, location, dry_run, fresh_use):
    import source_worktree_lifecycle as lifecycle
    fresh_use(Path(raw))
    checked = lifecycle.execute(workspace, raw)
    if checked["state"] != "eligible":
        raise Kept(checked["reason"] or "worktree-only removal refused")
    if dry_run:
        return {"state": "wouldRemove", "reason": checked["reason"]}
    with storage_change(location, Path(raw)) as lease:
        result = lifecycle.execute(workspace, raw, expected=checked["token"])
    if result["state"] == "removed":
        return {"state": "removed", "reason": result["reason"], "lease": lease}
    if result["state"] == "refused":
        raise Kept(result["reason"] or "worktree-only removal refused")
    return {"state": "partial" if os.path.lexists(raw) else "removed", "reason": result["reason"][:500],
            "lease": lease}


def volumes(roots):
    seen = {}
    for _, root in roots.category_roots():
        try:
            device = os.lstat(root).st_dev
        except OSError:
            continue
        seen.setdefault(device, root)
    return seen


def execute(workspace, paths, *, dry_run=False, removal=None):
    removal = removal or Removal(workspace)
    roots = removal.roots
    mounts = volumes(roots)
    before = {device: free_bytes(root) for device, root in mounts.items()}
    results = [removal.one(raw, dry_run) for raw in paths]
    after = {device: free_bytes(root) for device, root in mounts.items()}
    affected = set()
    for row in results:
        location = locate(roots, Path(row["path"])) if os.path.isabs(row["path"]) else None
        if location is not None and row["state"] in ("removed", "partial"):
            try:
                affected.add(os.lstat(location.category_root).st_dev)
            except OSError:
                pass
    success = {"removed", "absent", "wouldRemove"}
    return {
        "schemaVersion": SCHEMA_VERSION,
        "dryRun": dry_run,
        "roots": roots.as_dict(),
        "results": results,
        "volumes": [{"root": str(mounts[device]), "device": device, "freeBytesBefore": before[device],
                     "freeBytesAfter": after[device], "freedBytes": after[device] - before[device]}
                    for device in sorted(affected or (mounts if dry_run else set()))],
        "exitCode": 0 if all(row["state"] in success for row in results) else 1,
    }


def render(result):
    lines = []
    for row in result["results"]:
        lines.append(f"{row['state']:<11} {row['path']}")
        if row.get("reason"):
            lines.append(f"{'':<11} {row['reason']}")
        if row.get("lease"):
            lines.append(f"{'':<11} stamped {row['lease']['measuredRoot']}")
    for volume in result["volumes"]:
        lines.append(f"df {volume['root']}: free {volume['freeBytesBefore']} -> {volume['freeBytesAfter']} bytes "
                     f"({volume['freedBytes']:+d})")
    if result["dryRun"]:
        lines.append("Dry run: nothing was removed or stamped.")
    return "\n".join(lines)
