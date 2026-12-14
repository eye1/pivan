from __future__ import annotations

import errno
import os
import stat
from pathlib import Path
from uuid import uuid4


class PersistedWriteError(OSError):

    def __init__(self, path, error):
        self.path = path
        super().__init__(f"{path.name} replacement persisted; directory durability confirmation failed: {error}")


def _existing_mode(path):
    try:
        mode = path.lstat().st_mode
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(mode):
        raise OSError(errno.ELOOP, "Refusing to replace a symlink", str(path))
    if not stat.S_ISREG(mode):
        raise OSError(errno.EINVAL, "Refusing to replace a non-regular file", str(path))
    return stat.S_IMODE(mode)


def write_atomic(path: Path, content: str | bytes, *, exclusive=False, before_publish=None, new_mode=0o666):
    data = content.encode("utf-8") if isinstance(content, str) else content
    mode = None if exclusive else _existing_mode(path)
    temporary = path.parent / f".atomic-{uuid4().hex}"
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                 new_mode if mode is None else 0o600)
    try:
        with os.fdopen(fd, "wb") as stream:
            if mode is None:
                mode = stat.S_IMODE(os.fstat(stream.fileno()).st_mode)
                os.fchmod(stream.fileno(), 0o600)
            stream.write(data)
            stream.flush()
            os.fchmod(stream.fileno(), mode)
            os.fsync(stream.fileno())
        if not exclusive:
            _existing_mode(path)
        if before_publish is not None:
            before_publish()
        if exclusive:
            os.link(temporary, path)
        else:
            os.replace(temporary, path)
        try:
            if exclusive:
                temporary.unlink()
            directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
        except OSError as error:
            raise PersistedWriteError(path, error) from error
    finally:
        temporary.unlink(missing_ok=True)
