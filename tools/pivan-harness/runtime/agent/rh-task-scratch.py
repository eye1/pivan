#!/usr/bin/env python3
"""Resolve a task's scratch folder and report its hygiene; also hosts the scheduler's safe-removal helpers."""
from __future__ import annotations

import argparse
import ctypes
import errno
import json
import os
import stat
import sys

from task_scratch import task_scratch_path, task_workspace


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


def main():
    parser = argparse.ArgumentParser(
        prog="pivan-harness task-scratch", formatter_class=argparse.RawDescriptionHelpFormatter,
        description="Resolve a task's scratch folder under <workspace>/tmp/<epic>/<task>/, or report its hygiene.\n\n"
                    "  pivan-harness task-scratch path \"$PIVAN_TASK_PATH\" --create\n"
                    "  pivan-harness task-scratch path \"$PIVAN_TASK_PATH\" --category evidence --create\n"
                    "  pivan-harness task-scratch hygiene \"$PIVAN_TASK_PATH\" [--json]\n\n"
                    "evidence/ keeps logs, receipts and inspected captures (default 7 days after close);\n"
                    "disposable/ is rebuildable bulk (default 6 hours). Removal is scheduler-owned.")
    parser.add_argument("command", choices=("path", "hygiene"),
                        help="path: print (and with --create make) the folder; hygiene: read-only size/content report")
    parser.add_argument("task", help="absolute canonical task directory")
    parser.add_argument("--create", action="store_true", help="path: create the folder (or category) if missing")
    parser.add_argument("--category", choices=("evidence", "disposable"), help="path: a category subfolder")
    parser.add_argument("--json", action="store_true", help="hygiene: structured report")
    parser.add_argument("--recovery-justification", help="hygiene: bounded invocation-scoped exact-tree/group recovery JSON")
    args = parser.parse_args()
    try:
        selected = os.environ.get("PIVAN_WORKSPACE_ROOT")
        if args.command == "hygiene":
            if args.create or args.category:
                parser.error("hygiene is read-only; --create/--category apply to path")
            from task_scratch_hygiene import inspect, render, exit_code
            report = inspect(args.task, selected, recovery_justification=args.recovery_justification)
            print(json.dumps(report, indent=2, ensure_ascii=True) if args.json else render(report))
            return exit_code(report)
        if args.json or args.recovery_justification is not None:
            parser.error("--json and --recovery-justification are hygiene-only")
        root = task_workspace(args.task, selected)
        print(task_scratch_path(args.task, root, create=args.create, category=args.category))
        return 0
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"task-scratch: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
