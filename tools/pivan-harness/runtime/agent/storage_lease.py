from __future__ import annotations

from contextlib import contextmanager
import fcntl
import os
from pathlib import Path
import stat
import time

DIRECTORY_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC


class LeaseBusy(RuntimeError):
    pass


def lease_plan(location, target):
    exclusive = location.measured_root
    if exclusive is None or Path(target) == exclusive:
        exclusive = location.container
    ancestors = []
    current = location.category_root
    for part in exclusive.relative_to(location.category_root).parts:
        ancestors.append(current)
        current = current / part
    return ancestors, exclusive


def pin(path):
    path = Path(path)
    if not path.is_absolute() or path == Path("/") or len(str(path)) > 4096:
        raise ValueError("invalid storage notification path")
    fd = os.open("/", DIRECTORY_FLAGS)
    try:
        for part in path.parts[1:]:
            if part in ("", ".", ".."):
                raise ValueError("nonordinary storage notification path")
            child = os.open(part, DIRECTORY_FLAGS, dir_fd=fd)
            os.close(fd)
            fd = child
        return fd
    except BaseException:
        os.close(fd)
        raise


def same_directory(fd, path):
    held = pin(path)
    try:
        current = os.fstat(held)
    finally:
        os.close(held)
    info = os.fstat(fd)
    return stat.S_ISDIR(info.st_mode) and (info.st_dev, info.st_ino) == (current.st_dev, current.st_ino)


def lock(fd, mode, path):
    try:
        fcntl.flock(fd, mode | fcntl.LOCK_NB)
    except BlockingIOError as exc:
        raise LeaseBusy(f"storage lease busy: {path}") from exc
    if not same_directory(fd, path):
        raise ValueError(f"storage lease directory replaced: {path}")


@contextmanager
def storage_change(location, target):
    ancestors, exclusive = lease_plan(location, target)
    descriptors = []
    try:
        for ancestor in ancestors:
            descriptors.append(pin(ancestor))
            lock(descriptors[-1], fcntl.LOCK_SH, ancestor)
        fd = pin(exclusive)
        descriptors.append(fd)
        before = os.fstat(fd)
        if before.st_uid != os.geteuid() or not before.st_mode & stat.S_IWUSR:
            raise ValueError("storage notification requires a writable same-owner measured root")
        lock(fd, fcntl.LOCK_EX, exclusive)
        parent = Path(target) if Path(target) == exclusive else Path(target).parent
        held = pin(parent)
        try:
            if os.fstat(held).st_dev != before.st_dev:
                raise ValueError("storage notification device changed")
        finally:
            os.close(held)
        os.utime(fd, ns=(before.st_atime_ns, max(time.time_ns(), before.st_mtime_ns + 1)))
        os.fsync(fd)
        yield {"measuredRoot": str(exclusive), "ancestors": [str(path) for path in ancestors],
               "mtimeBeforeNs": before.st_mtime_ns, "mtimeAfterNs": os.fstat(fd).st_mtime_ns}
    finally:
        for descriptor in reversed(descriptors):
            os.close(descriptor)
