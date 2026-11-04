"""Stable workspace admission fence, outside every retention deletion candidate.

All participating native writers, Pi sessions and packaged CLI invocations hold a
shared lease on the workspace directory inode itself. Maintenance single-flight
uses its separate directory inode; scratch effects additionally exclude only the
exact task transaction. Explicit global exclusive admission remains available;
no read-only operation needs to allocate a lock file.
This is coordination, not proof that arbitrary external/older writers are safe.
"""
from __future__ import annotations

from contextlib import ExitStack, contextmanager
import fcntl
import hashlib
import json
from datetime import datetime, timezone
import uuid
import os
from pathlib import Path
import stat
import subprocess
import sys

DIRECTORY_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
STATE_DIRECTORY = ".pivan-maintenance"


class AdmissionBusy(RuntimeError):
    """Another compatible participant currently owns the required lease."""


@contextmanager
def state_directory(workspace, *, create=False):
    """Pin no-follow ancestors; never resolve a redirected tmp/state directory."""
    descriptors = []
    try:
        fd = os.open(Path(workspace), DIRECTORY_FLAGS)
        descriptors.append(fd)
        device = os.fstat(fd).st_dev
        for name in ("tmp", STATE_DIRECTORY):
            if create:
                try:
                    os.mkdir(name, 0o700, dir_fd=fd)
                except FileExistsError:
                    pass
            fd = os.open(name, DIRECTORY_FLAGS, dir_fd=fd)
            descriptors.append(fd)
            if os.fstat(fd).st_dev != device:
                raise ValueError("maintenance state crosses a filesystem boundary")
        yield fd
    finally:
        for fd in reversed(descriptors):
            os.close(fd)


def verify_admission(workspace, fd):
    info = os.fstat(fd)
    current = os.stat(workspace, follow_symlinks=False)
    if (not stat.S_ISDIR(current.st_mode)
            or (info.st_dev, info.st_ino) != (current.st_dev, current.st_ino)):
        raise ValueError("workspace admission identity changed")


@contextmanager
def admission(workspace, *, exclusive=False):
    fd = os.open(workspace, DIRECTORY_FLAGS)
    try:
        try:
            fcntl.flock(fd, (fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH) | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise AdmissionBusy("workspace resource admission busy; retry on a later sweep") from exc
        verify_admission(workspace, fd)
        yield fd
    finally:
        os.close(fd)


@contextmanager
def maintenance(workspace):
    """Single-flight sweep lease, without excluding writers during planning."""
    with ExitStack() as stack:
        with admission(workspace):
            fd = stack.enter_context(state_directory(workspace, create=True))
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise AdmissionBusy("workspace retention sweep already active") from exc
        yield fd


def verify_maintenance(workspace, fd):
    with state_directory(workspace) as current:
        expected, actual = os.fstat(fd), os.fstat(current)
        if (expected.st_dev, expected.st_ino) != (actual.st_dev, actual.st_ino):
            raise ValueError("maintenance state identity changed")


def revision_name(workspace, task=None):
    if task is None:
        return "workspace-generation.json"
    from task_scratch import task_workspace
    task = Path(task)
    task_workspace(task, workspace)
    return f"{task.parent.name[:5]}-{task.name[:5]}-generation.json"


def invalidate(workspace, task=None):
    """Remember admission even if a task is reopened/reclosed between sweeps."""
    with admission(workspace), state_directory(workspace, create=True) as directory:
        name = revision_name(workspace, task)
        temporary = f".generation-{uuid.uuid4().hex}.tmp"
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory)
        try:
            with os.fdopen(fd, "w") as stream:
                json.dump({"at": datetime.now(timezone.utc).isoformat(), "token": uuid.uuid4().hex}, stream)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, name, src_dir_fd=directory, dst_dir_fd=directory)
        finally:
            try:
                os.unlink(temporary, dir_fd=directory)
            except FileNotFoundError:
                pass


def revisions(workspace, task, *, scoped=False):
    """Default automatic clock values; manual observations additionally bind scope/bytes/inode."""
    values = []
    try:
        with state_directory(workspace) as directory:
            for name in (revision_name(workspace), revision_name(workspace, task)):
                try:
                    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=directory)
                except FileNotFoundError:
                    continue
                with os.fdopen(fd, "rb") as stream:
                    identity = os.fstat(stream.fileno())
                    raw = stream.read()
                value = json.loads(raw.decode("utf-8"))
                if not isinstance(value, dict) or set(value) != {"at", "token"} or not isinstance(value["token"], str):
                    raise ValueError("corrupt resource admission generation")
                if scoped:
                    from task_retention_policy import instant
                    instant(value["at"])
                    if not value["token"]:
                        raise ValueError("corrupt resource admission generation token")
                    values.append({"scope": "workspace" if name == revision_name(workspace) else "task",
                                   "value": value, "identity": [identity.st_dev, identity.st_ino],
                                   "digest": hashlib.sha256(raw).hexdigest()})
                else:
                    values.append(value)
    except FileNotFoundError:
        pass
    return values


def inherited_admission(workspace):
    try:
        inherited = int(os.environ["PIVAN_RESOURCE_FENCE_FD"])
        verify_admission(workspace, inherited)
        fcntl.flock(inherited, fcntl.LOCK_SH | fcntl.LOCK_NB)
        return True
    except (KeyError, OSError, ValueError):
        return False


def run_admitted(workspace, command):
    with admission(workspace) as fd:
        env = {**os.environ, "PIVAN_RESOURCE_FENCE_FD": str(fd)}
        return subprocess.run(command, env=env, pass_fds=(fd,), check=False).returncode


if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[1] == "check":
        raise SystemExit(0 if inherited_admission(sys.argv[2]) else 1)
    if len(sys.argv) >= 4 and sys.argv[1] == "run":
        raise SystemExit(run_admitted(sys.argv[2], sys.argv[3:]))
    raise SystemExit("Expected check <workspace> or run <workspace> <command> [args]")
