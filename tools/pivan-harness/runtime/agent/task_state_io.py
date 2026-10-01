"""Cooperative task-state writer exclusion, independent of retention admission.

The task directory inode is stable across atomic file replacements. Native file
writers use the same flock. This does not intercept external editors/old builds.
"""
from contextlib import contextmanager
import errno
import fcntl
import json
import os
import stat
from pathlib import Path
import tempfile


def read_task_metadata(task: Path, *, current_writer=False):
    """One bounded regular-file snapshot; ownership is not native launch consent."""
    try:
        fd = os.open(task / "kanban.json", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError as error:
        if error.errno == errno.ELOOP:
            raise ValueError("Redirected task metadata") from error
        raise
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > 1024 * 1024:
            raise ValueError("Task metadata must be a regular file within 1 MiB")
        content = stream.read(1024 * 1024 + 1)
    if len(content) > 1024 * 1024:
        raise ValueError("Task metadata exceeds 1 MiB")
    text = content.decode("utf-8")
    metadata = json.loads(text)
    if not isinstance(metadata, dict):
        raise ValueError("Task metadata must be an object")
    if current_writer:
        binding = os.environ.get("PIVAN_TASK_PATH")
        if binding and Path(binding).resolve() != task:
            raise ValueError("Foreign task writer binding")
        scheduler = metadata.get("scheduler")
        if scheduler is not None and (not isinstance(scheduler, dict) or scheduler.get("taskPath") != str(task)):
            raise ValueError("Scheduler task identity differs from writer task")
        session = os.environ.get("PI_SESSION_FILE")
        if session and (scheduler or {}).get("piSessionPath") != session:
            raise ValueError("Current writer session differs from scheduler owner")
        # Standalone work without a native session needs no invented scheduler.
    return metadata, text


@contextmanager
def task_writer(task: Path, *, allow_incomplete=False):
    fd = os.open(task, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise ValueError("Task state writer busy; reread current state before retrying") from exc
        opened, current = os.fstat(fd), os.stat(task, follow_symlinks=False)
        if (opened.st_dev, opened.st_ino) != (current.st_dev, current.st_ino):
            raise ValueError("Task directory identity changed; reread before retrying")
        if task.parent.parent.name == "epics":
            recovery = task.parents[2] / "tmp" / task.parent.name[:5] / task.name[:5] / "checkpoint-incomplete.json"
            if recovery.exists() and not allow_incomplete:
                raise ValueError(f"Incomplete checkpoint: inspect/reconcile {recovery} before writing task state")
        yield
    finally:
        os.close(fd)


def atomic_text(path: Path, content: str):
    """Replace one regular file, never claim atomicity across multiple files."""
    if path.is_symlink():
        raise ValueError(f"Refusing redirected task state: {path}")
    mode = path.stat().st_mode & 0o777 if path.exists() else 0o600
    fd, temporary = tempfile.mkstemp(prefix=f".{path.name}-", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            os.fchmod(stream.fileno(), mode)
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def compare_replace(path: Path, original: str, candidate: str):
    with task_writer(path.parent):
        if path.read_text(encoding="utf-8") != original:
            raise ValueError(f"Task state changed since read: {path}; reread before retrying")
        atomic_text(path, candidate)
