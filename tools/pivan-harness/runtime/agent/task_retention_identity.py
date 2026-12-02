from __future__ import annotations

import ctypes
import os
from pathlib import Path
import stat
import sys

from task_retention_compat import TAG, normalized, reconcile_receipt_identity
from task_scratch import path_identity

FIELDS = ("workspaceIdentity", "taskIdentity", "identity", "registration")


def birth_time(path, *, fd=-100):
    if sys.platform != "linux":
        raise ValueError("birth identity unavailable; retain and reconcile exact target")
    libc = ctypes.CDLL(None, use_errno=True)
    call = getattr(libc, "statx", None)
    if call is None:
        raise ValueError("birth identity unavailable; retain and reconcile exact target")
    result = ctypes.create_string_buffer(256)
    call.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_uint, ctypes.c_void_p]
    call.restype = ctypes.c_int
    if call(fd, os.fsencode(path), 0x100 if fd == -100 else 0x1000, 0x800, result) != 0:
        raise OSError(ctypes.get_errno(), "scheduled birth identity unavailable", str(path))
    import struct
    mask = struct.unpack_from("=I", result.raw, 0)[0]
    seconds, nanos = struct.unpack_from("=qI", result.raw, 80)
    if not mask & 0x800:
        raise ValueError("filesystem has no birth identity; retain and reconcile exact target")
    return seconds + nanos / 1_000_000_000


def current(path):
    value = path_identity(path)
    if value[3] is None:
        value[3] = birth_time(path)
        ending = path_identity(path)
        if value[:3] != ending[:3]:
            raise ValueError("scheduled identity changed during birth observation")
    return normalized(value)


def descriptor(fd):
    info = os.fstat(fd)
    birth = getattr(info, "st_birthtime", None)
    if birth is None:
        birth = birth_time("", fd=fd)
    return normalized([TAG, info.st_ino, stat.S_IFMT(info.st_mode), birth])


def descriptor_matches(value, fd):
    return same(value, descriptor(fd))


def same(left, right):
    return normalized(left) == normalized(right)


def matches(value, path):
    return same(value, current(path))


def binding(worktree, workspace, task, admin):
    from worktree_paths import canonical_root
    return {"version": 1, "workspace": str(workspace), "worktreeRoot": str(canonical_root()),
            "identities": {field: current(path) for field, path in zip(
                FIELDS, (workspace, task, worktree, admin))}}


def owner_value(receipt, field, root):
    extra = receipt.get("scheduledBinding")
    if extra is None:
        return normalized(receipt.get(field))
    from worktree_paths import canonical_root
    if (not isinstance(extra, dict) or set(extra) != {"version", "workspace", "worktreeRoot", "identities"}
            or type(extra["version"]) is not int or extra["version"] != 1 or extra["workspace"] != str(root)
            or extra["worktreeRoot"] != str(canonical_root())
            or not isinstance(extra["identities"], dict) or set(extra["identities"]) != set(FIELDS)):
        raise ValueError("unsupported/foreign scheduled binding; preserve and reconcile exact owner")
    return reconcile_receipt_identity(receipt.get(field), extra["identities"][field])


def owner_matches(receipt, field, path, root):
    return owner_value(receipt, field, root) == current(path)


def key_owner(receipt):
    root = Path(receipt["workspace"])
    return {**receipt, **{field: owner_value(receipt, field, root) for field in FIELDS}}


def ancestors_match(recorded, current_values):
    return (isinstance(recorded, list) and len(recorded) == len(current_values)
            and all(old[0] == new[0] and same(old[1], new[1])
                    for old, new in zip(recorded, current_values)))


def entry_matches(old, new):
    return (isinstance(old, list) and len(old) == 2 and isinstance(new, list) and len(new) == 2
            and same(old[0], new[0]) and old[1] == new[1])
