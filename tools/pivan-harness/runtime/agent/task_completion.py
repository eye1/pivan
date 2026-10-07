"""Mechanical persistence for an explicitly attributed task lifecycle operation.

No evidence, policy, provider or worker-success adjudication belongs here. The
caller supplies the lifecycle judgment. Files are independently atomic: callers
must report a partial effect if a later write/tail refuses.
"""
from contextlib import contextmanager
import fcntl
import os
from pathlib import Path
import stat
import tempfile

from task_resource_fence import admission
from task_scratch import task_workspace

CAPABILITY = {
    "protocol": "pivan-task-completion",
    "version": 1,
    "judgment": "caller-attributed",
    "evidenceAdmission": False,
    "workerOutcomeMutation": False,
}


class PersistedWriteError(OSError):
    """Replacement happened, but its directory durability confirmation failed."""

    def __init__(self, path, error):
        self.path = path
        super().__init__(f"{path.name} replacement persisted; directory durability confirmation failed: {error}")


def read_regular(path):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > 1024 * 1024:
            raise ValueError(f"Unsupported completion input type/size: {path.name}")
        return stream.read()


@contextmanager
def task_writer(task, workspace):
    task_workspace(task, workspace)
    with admission(workspace):
        fd = os.open(task, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as error:
                raise ValueError("Task completion writer is busy; reconcile after the current writer finishes.") from error
            identity = os.fstat(fd)
            before = {name: read_regular(task / name) for name in ("checklist.md", "kanban.json", ".lock")}
            yield before, (identity.st_dev, identity.st_ino)
            unchanged(task, {}, identity=(identity.st_dev, identity.st_ino))
        finally:
            os.close(fd)


def unchanged(task, expected, *, identity=None):
    current = task.lstat()
    if not stat.S_ISDIR(current.st_mode) or (identity is not None and identity != (current.st_dev, current.st_ino)):
        raise ValueError("Task directory changed during completion; inspect persisted partial effects.")
    for name, content in expected.items():
        if read_regular(task / name) != content:
            raise ValueError(f"Concurrent task write: {name} changed; reconcile without overwriting it.")


def replace(path: Path, expected: bytes, content: str):
    """Compare before atomic replacement; advisory writers hold task_writer."""
    data = content.encode("utf-8")
    if read_regular(path) != expected:
        raise ValueError(f"Concurrent task write: {path.name} changed; not overwritten.")
    if data == expected:
        return False
    mode = stat.S_IMODE(path.stat().st_mode)
    fd, temporary = tempfile.mkstemp(prefix=".completion-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            os.fchmod(stream.fileno(), mode)
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        if read_regular(path) != expected:
            raise ValueError(f"Concurrent task write: {path.name} changed; not overwritten.")
        os.replace(temporary, path)
        try:
            directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
        except OSError as error:
            raise PersistedWriteError(path, error) from error
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    return True
