from contextlib import contextmanager
import errno
import fcntl
import os
from pathlib import Path
import stat
import time

LOCK_NAME = "pivan-creation-mutation.lock"
MUTATION = "git-mutation"
INDEX = "git-index"
POLL_SECONDS = 0.02
BUSY = {
    MUTATION: "managed creation mutation owner busy; no effects admitted",
    INDEX: "Git index writer is busy; reconcile the current operation, never remove its lock.",
}
UNSAFE = "managed creation mutation workspace/lock identity changed or unsafe"


class GitMutationBusy(ValueError):
    def __init__(self, resource, wait):
        self.resource = resource
        self.wait = wait
        super().__init__(BUSY[resource])


class GitMutationUnsafe(ValueError):
    def __init__(self, kind):
        self.kind = kind
        super().__init__(UNSAFE)


def _safe(info):
    return (stat.S_ISREG(info.st_mode) and info.st_nlink == 1
            and info.st_uid == os.geteuid() and not info.st_mode & 0o022)


def _identity(info):
    return info.st_dev, info.st_ino


def _open_lock(parent):
    try:
        return os.open(LOCK_NAME, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=parent)
    except OSError as error:
        if error.errno in (errno.ELOOP, errno.ENXIO, errno.EISDIR, errno.EMLINK):
            raise GitMutationUnsafe("unsafe-lock") from error
        raise


def _flock(fd, wait):
    deadline = time.monotonic() + wait
    while True:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return
        except BlockingIOError:
            if time.monotonic() >= deadline:
                raise GitMutationBusy(MUTATION, wait) from None
            time.sleep(POLL_SECONDS)


@contextmanager
def git_mutation(common, *, anchor, wait=0.0):
    common = Path(common)
    before = os.stat(anchor)
    parent = os.open(common, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fd = _open_lock(parent)
        try:
            if not _safe(os.fstat(fd)):
                raise GitMutationUnsafe("unsafe-lock")
            _flock(fd, wait)
            try:
                named = os.stat(LOCK_NAME, dir_fd=parent, follow_symlinks=False)
            except FileNotFoundError as error:
                raise GitMutationUnsafe("replaced") from error
            current = os.fstat(fd)
            if (not _safe(current) or _identity(current) != _identity(named)
                    or _identity(before) != _identity(os.stat(anchor))
                    or _identity(os.stat(common)) != _identity(os.fstat(parent))):
                raise GitMutationUnsafe("replaced")
            yield fd
        finally:
            os.close(fd)
    finally:
        os.close(parent)


@contextmanager
def index_writer(workspace, index, *, task=None, purpose="unspecified"):
    import managed_tools
    index = Path(index)
    lock = index.with_name(index.name + ".lock")
    with managed_tools.helper_index_interval(workspace, index, task=task, purpose=purpose) as interval:
        try:
            fd = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        except FileExistsError as error:
            interval.release = "not-acquired"
            raise GitMutationBusy(INDEX, 0.0) from error
        except OSError:
            interval.release = "not-acquired"
            raise
        identity = os.fstat(fd)
        interval.acquired(identity)
        try:
            yield lock, fd
        finally:
            os.close(fd)
            try:
                current = lock.lstat()
                if _identity(current) == _identity(identity):
                    lock.unlink()
                    interval.release = "unlinked"
                else:
                    interval.release = "replaced"
            except FileNotFoundError:
                interval.release = "missing"
