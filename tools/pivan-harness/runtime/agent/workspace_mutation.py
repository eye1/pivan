"""Cooperative common-directory exclusion shared by native and helper writers."""
from contextlib import contextmanager
import fcntl
import os
from pathlib import Path
import stat
import time


class MutationError(ValueError):
    """Admission failed; distinct from exceptions raised by the admitted caller."""


@contextmanager
def mutation(workspace, common, *, wait=True):
    """Never unlink the shared lock; recheck the admitted root and lock inode."""
    before = workspace.stat()
    path = Path(common) / "pivan-creation-mutation.lock"
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "a") as lock:
        deadline = time.monotonic() + 10
        while True:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if not wait or time.monotonic() >= deadline:
                    raise MutationError("managed creation mutation owner busy; no effects admitted")
                time.sleep(0.02)
        after, held, named = workspace.stat(), os.fstat(lock.fileno()), path.lstat()
        if ((before.st_dev, before.st_ino) != (after.st_dev, after.st_ino)
                or not stat.S_ISREG(held.st_mode) or held.st_nlink != 1
                or held.st_uid != os.geteuid() or held.st_mode & 0o022
                or (held.st_dev, held.st_ino) != (named.st_dev, named.st_ino)):
            raise MutationError("managed creation mutation workspace/lock identity changed or unsafe")
        yield
