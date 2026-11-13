#!/usr/bin/env python3
"""Resolve root task scratch, check legacy paths, and explicitly clean proven inactive scratch."""
from __future__ import annotations

import argparse
import ctypes
import errno
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import stat
import subprocess
import sys

from task_scratch import (
    EPIC_ID, TASK_ID, EXCEPTIONS, legacy_scratch_diagnostics, no_symlink_components,
    path_identity, protected_reason, task_scratch_path, task_workspace, known_task_status,
)


def command_output(command):
    result = subprocess.run(command, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60)
    if result.returncode or result.stderr.strip():
        raise ValueError(f"safety probe failed: {command[0]}: {result.stderr.strip() or result.returncode}")
    return result.stdout


def live_paths():
    # Process metadata, not a recursive filesystem scan. Incomplete probes fail closed.
    return [line[1:] for line in command_output(["lsof", "-nP", "-F", "n"]).splitlines() if line.startswith("n/")]


def tracked_paths(root):
    return command_output(["git", "-C", str(root), "ls-files", "-z"]).split("\0")


def tasks(root):
    no_symlink_components(root / "epics", root)
    for epic in sorted((root / "epics").iterdir()):
        if EPIC_ID.fullmatch(epic.name):
            if epic.is_symlink():
                raise ValueError(f"symlinked epic must be reviewed: {epic}")
            if epic.is_dir():
                for task in sorted(epic.iterdir()):
                    if TASK_ID.fullmatch(task.name):
                        if task.is_symlink():
                            raise ValueError(f"symlinked task must be reviewed: {task}")
                        if task.is_dir() and os.path.lexists(task / "tmp"):
                            yield task


def tree_conflict(path, device):
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode):
        return None
    if info.st_dev != device:
        return f"mount/device boundary: {path}"
    if not stat.S_ISDIR(info.st_mode):
        return None if stat.S_ISREG(info.st_mode) else f"special/live filesystem entry: {path}"
    fd = os.open(path, DIRECTORY_FLAGS)
    try:
        return tree_conflict_fd(fd, device)
    finally:
        os.close(fd)


def tree_conflict_fd(fd, device):
    for name in os.listdir(fd):
        if name == ".git":
            return "physical repository/worktree marker: .git"
        info = os.stat(name, dir_fd=fd, follow_symlinks=False)
        if stat.S_ISLNK(info.st_mode):
            continue
        if info.st_dev != device:
            return f"mount/device boundary: {name}"
        if stat.S_ISDIR(info.st_mode):
            child = os.open(name, DIRECTORY_FLAGS, dir_fd=fd)
            try:
                conflict = tree_conflict_fd(child, device)
                if conflict:
                    return conflict
            finally:
                os.close(child)
        elif not stat.S_ISREG(info.st_mode):
            return f"special/live filesystem entry: {name}"
    return None


def inspect_task(root, task, open_paths, tracked):
    legacy = task / "tmp"
    row = {"task": str(task.relative_to(root)), "path": str(legacy), "action": "preserve"}
    try:
        task_workspace(task, root)
        row["identity"] = path_identity(legacy)
        row["ancestors"] = [path_identity(p) for p in (root, root / "epics", task.parent, task)]
        reason = protected_reason(task)
        if not reason:
            prefixes = (str(task), str(legacy))
            if any(p == prefix or p.startswith(prefix + "/") for p in open_paths for prefix in prefixes):
                reason = "possible live process file/cwd use"
        if not reason:
            relative = str(legacy.relative_to(root))
            if any(p == relative or p.startswith(relative + "/") for p in tracked):
                reason = "tracked material under legacy scratch"
        if not reason:
            reason = tree_conflict(legacy, legacy.lstat().st_dev)
        row["reason"] = reason or "terminal checklist, quiescent metadata/process snapshot, untracked scratch, no physical worktree"
        if not reason:
            row["action"] = "delete"
    except (OSError, ValueError) as exc:
        row["reason"] = f"safety conflict: {exc}"
    return row


def inventory(root):
    open_paths, tracked = live_paths(), tracked_paths(root)
    entries = [inspect_task(root, task, open_paths, tracked) for task in tasks(root)]
    return {"schemaVersion": 1, "workspace": str(root), "capturedAt": datetime.now(timezone.utc).isoformat(),
            "entries": entries, "counts": counts(entries)}


def counts(entries):
    return {action: sum(row["action"] == action for row in entries)
            for action in ("delete", "deleted", "preserve", "error")}


def read_inventory(path, root):
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("schemaVersion") != 1 or data.get("workspace") != str(root) or not isinstance(data.get("entries"), list):
        raise ValueError("inventory does not belong to the selected workspace")
    return data


def register_exceptions(root, manifest):
    destination = root / EXCEPTIONS
    no_symlink_components(destination, root)
    entries = {}
    for row in manifest["entries"]:
        task = root / row["task"]
        task_workspace(task, root)
        if row["action"] == "preserve" and known_task_status(task) and protected_reason(task) and not (task / "tmp").is_symlink():
            if path_identity(task / "tmp") != row.get("identity"):
                raise ValueError(f"legacy path changed since inventory: {task}")
            entries[row["task"]] = {"identity": row["identity"], "reason": row["reason"]}
    destination.parent.mkdir(exist_ok=True)
    # Never widen a rollout's allowance implicitly on a later run.
    with destination.open("x", encoding="utf-8") as handle:
        json.dump({"schemaVersion": 1, "workspace": str(root), "entries": entries}, handle, indent=2)
        handle.write("\n")
    return {"registered": len(entries), "path": str(destination)}


DIRECTORY_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


def directory_has_acl(fd):
    """Inspect the pinned directory, never a pathname or alias; unknown refuses."""
    if sys.platform == "darwin":
        libc = ctypes.CDLL(None, use_errno=True)
        libc.acl_get_fd.argtypes = [ctypes.c_int]
        libc.acl_get_fd.restype = ctypes.c_void_p
        libc.acl_free.argtypes = [ctypes.c_void_p]
        acl = libc.acl_get_fd(fd)
        if not acl:
            error = ctypes.get_errno()
            if error == errno.ENOENT:  # Darwin: no extended ACL attached.
                return False
            raise OSError(error, "cannot inspect scheduled directory ACL")
        # Any attached ACL, including an empty one, is conservatively protected.
        libc.acl_free(acl)
        return True
    if sys.platform.startswith("linux"):
        return any(name in ("system.posix_acl_access", "system.posix_acl_default")
                   for name in os.listxattr(fd))
    raise ValueError("scheduled directory permission preparation unsupported on this platform")


def prepare_scheduled_directory(fd, info):
    """Add only owner-write for a proven same-user disposable directory.

    Not an error fallback: ACLs, flags, foreign owners and special mode bits are
    independent protections. File write bits do not govern unlink and stay intact.
    """
    if info.st_mode & stat.S_IWUSR:
        return
    if (info.st_uid != os.geteuid() or getattr(info, "st_flags", 0)
            or info.st_mode & (stat.S_ISUID | stat.S_ISGID | stat.S_ISVTX)
            or directory_has_acl(fd)):
        raise ValueError("protected/foreign read-only directory; scheduled preparation refused")
    os.fchmod(fd, stat.S_IMODE(info.st_mode) | stat.S_IWUSR)


def remove_tree_at(parent_fd, name, expected_device, *, allow_repository_markers=False,
                   allow_special_entries=False, expected_identity=None,
                   prepare_readonly_directories=False):
    """No-follow traversal with explicit scheduled disposable-content modes.

    Automatic canonical scratch permits repository markers and non-directories;
    scheduled worktree residuals permit markers only. Only scheduled scratch opts
    into same-owner read-only directory preparation. Legacy/manual defaults stay
    protective. These options grant no target/age authority; callers prove it.
    """
    if name == ".git" and not allow_repository_markers:
        raise ValueError("new physical repository marker encountered; partial cleanup stopped")
    info = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
    if expected_identity is not None and [info.st_dev, info.st_ino] != list(expected_identity):
        raise ValueError("deletion target identity changed before traversal")
    if info.st_dev != expected_device:
        raise ValueError("device boundary changed during cleanup")
    if stat.S_ISDIR(info.st_mode):
        fd = os.open(name, DIRECTORY_FLAGS, dir_fd=parent_fd)
        try:
            opened = os.fstat(fd)
            if (opened.st_dev, opened.st_ino) != (info.st_dev, info.st_ino):
                raise ValueError("directory changed while opening")
            names = os.listdir(fd)
            if ".git" in names and not allow_repository_markers:
                raise ValueError("physical repository marker encountered; cleanup stopped")
            if prepare_readonly_directories:
                current = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
                if (current.st_dev, current.st_ino) != (opened.st_dev, opened.st_ino):
                    raise ValueError("directory replaced before scheduled preparation")
                prepare_scheduled_directory(fd, opened)
            for child in names:
                remove_tree_at(fd, child, expected_device,
                               allow_repository_markers=allow_repository_markers,
                               allow_special_entries=allow_special_entries,
                               prepare_readonly_directories=prepare_readonly_directories)
            current = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
            if current.st_ino != info.st_ino or current.st_dev != info.st_dev:
                raise ValueError("directory replaced during cleanup")
        finally:
            os.close(fd)
        os.rmdir(name, dir_fd=parent_fd)
    elif stat.S_ISLNK(info.st_mode) or stat.S_ISREG(info.st_mode) or allow_special_entries:
        os.unlink(name, dir_fd=parent_fd)
    else:
        raise ValueError("special/live entry encountered; cleanup stopped")


def remove_candidate(root, task, row):
    """Pin every ancestor with O_NOFOLLOW; don't follow replaced parent paths."""
    fds = []
    try:
        fd = os.open(root, DIRECTORY_FLAGS)
        fds.append(fd)
        for part in ("epics", task.parent.name, task.name):
            fd = os.open(part, DIRECTORY_FLAGS, dir_fd=fd)
            fds.append(fd)
        for fd, expected in zip(fds, row["ancestors"]):
            info = os.fstat(fd)
            if [info.st_dev, info.st_ino] != expected[:2]:
                raise ValueError("ancestor changed since inventory")
        info = os.stat("tmp", dir_fd=fds[-1], follow_symlinks=False)
        if [info.st_dev, info.st_ino] != row["identity"][:2]:
            raise ValueError("legacy path changed since inventory")
        # Recheck metadata after opening/pinning the candidate's ancestors.
        if protected_reason(task):
            raise ValueError("task became protected before deletion")
        remove_tree_at(fds[-1], "tmp", info.st_dev)
    finally:
        for fd in reversed(fds):
            os.close(fd)


def apply_cleanup(root, manifest):
    results = []
    for old in manifest["entries"]:
        task = root / old["task"]
        task_workspace(task, root)
        if old["action"] != "delete":
            results.append({**old, "action": "preserve"})
            continue
        if not os.path.lexists(task / "tmp"):
            results.append({**old, "action": "deleted", "reason": "already absent"})
            continue
        try:
            fresh = inspect_task(root, task, live_paths(), tracked_paths(root))
            if fresh["action"] != "delete" or any(fresh.get(k) != old.get(k) for k in ("identity", "ancestors", "path")):
                results.append({**fresh, "action": "preserve", "reason": "fresh safety/state/path recheck: " + fresh["reason"]})
                continue
            remove_candidate(root, task, fresh)
            results.append({**fresh, "action": "deleted"})
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            results.append({**old, "action": "error", "reason": f"cleanup stopped; inspect residuals: {exc}"})
    return {"schemaVersion": 1, "workspace": str(root), "entries": results, "counts": counts(results)}


def main():
    parser = argparse.ArgumentParser(prog="pivan-harness task-scratch", description=__doc__)
    parser.add_argument("command", choices=("path", "preserve", "hygiene", "inventory", "check", "register-exceptions", "cleanup"))
    parser.add_argument("task", nargs="?")
    parser.add_argument("--inventory", type=Path)
    parser.add_argument("--create", action="store_true", help="create root or exclusively classified category for path")
    parser.add_argument("--category", choices=("evidence", "disposable"), help="finite canonical scratch category (path only)")
    parser.add_argument("--apply", action="store_true", help="explicitly remove candidates after fresh safety checks")
    parser.add_argument("--json", action="store_true", help="structured hygiene report")
    parser.add_argument("--recovery-justification", help="bounded invocation-scoped exact-tree recovery JSON; hygiene only")
    args = parser.parse_args()
    try:
        selected = os.environ.get("PIVAN_WORKSPACE_ROOT")
        if args.command == "hygiene":
            if not args.task or args.create or args.apply or args.category or args.inventory:
                parser.error("hygiene requires one canonical task; no create/apply/category/inventory")
            from task_scratch_hygiene import inspect, render, exit_code
            report = inspect(args.task, selected, recovery_justification=args.recovery_justification)
            print(json.dumps(report, indent=2, ensure_ascii=True) if args.json else render(report))
            return exit_code(report)
        if args.json or args.recovery_justification is not None:
            parser.error("--json and --recovery-justification are hygiene-only")
        if args.command in ("path", "preserve") and args.task:
            root = task_workspace(args.task, selected)
        elif selected:
            root = Path(selected).absolute()
        else:
            raise ValueError("selected workspace is required")
        if args.command == "path":
            if not args.task:
                parser.error("path requires a canonical task path")
            print(task_scratch_path(args.task, root, create=args.create, category=args.category))
            return 0
        if args.command == "preserve":
            if not args.task or args.category != "disposable" or args.create or args.apply:
                parser.error("preserve requires a canonical task and --category disposable; no create/apply")
            from task_scratch_categories import preserve
            print(preserve(args.task, root))
            return 0
        if args.category:
            parser.error("--category is supported only by path or preserve")
        if args.command == "check":
            errors = [error for task in tasks(root) for error in legacy_scratch_diagnostics(task)]
            for error in errors:
                print(error, file=sys.stderr)
            if not errors:
                print("Root-only task scratch check passed")
            return bool(errors)
        if args.command in ("cleanup", "register-exceptions"):
            if not args.inventory:
                parser.error("an explicit --inventory file is required")
            manifest = read_inventory(args.inventory, root)
            if args.command == "register-exceptions":
                result = register_exceptions(root, manifest)
            else:
                result = apply_cleanup(root, manifest) if args.apply else inventory(root)
        else:
            result = inventory(root)
        print(json.dumps(result, indent=2, ensure_ascii=False))
        return bool(result.get("counts", {}).get("error"))
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        print(f"task-scratch: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
