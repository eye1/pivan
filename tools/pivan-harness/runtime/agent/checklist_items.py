from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
import fcntl
import os
from pathlib import Path
import secrets
import stat

from checklist_progress import visible_lines
from checklist_rules import Item as Item, checked_content as checked_content, select_items as select_items
from checklist_rules import index_items as index_visible_items


def index_items(content: str) -> dict[str, Item]:
    return index_visible_items(content, visible_lines(content))


def _fingerprint(info: os.stat_result) -> tuple:
    return (info.st_dev, info.st_ino, info.st_mode, info.st_nlink,
            info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def _read_regular(parent: int, name: str) -> tuple[bytes, os.stat_result]:
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    with os.fdopen(fd, "rb") as file:
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError("Expected a singly linked regular checklist file; symlinks/hardlinks are unsafe.")
        data = file.read()
        if _fingerprint(os.fstat(file.fileno())) != _fingerprint(info):
            raise ValueError("Checklist changed while reading; inspect list and retry.")
        return data, info


@dataclass
class Snapshot:
    path: Path
    parent: int
    data: bytes
    info: os.stat_result

    def assert_current(self) -> None:
        parent_info = os.stat(self.path.parent, follow_symlinks=False)
        pinned = os.fstat(self.parent)
        if (parent_info.st_dev, parent_info.st_ino) != (pinned.st_dev, pinned.st_ino):
            raise ValueError("Checklist directory changed; inspect list and retry.")
        current, info = _read_regular(self.parent, self.path.name)
        if current != self.data or _fingerprint(info) != _fingerprint(self.info):
            raise ValueError("Checklist snapshot changed; inspect list and retry.")

    def replace(self, candidate: bytes) -> None:
        if candidate == self.data:
            self.assert_current()
            return
        temporary = ".checklist-check-" + secrets.token_hex(12)
        owned = False
        try:
            fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                         0o600, dir_fd=self.parent)
            owned = True
            with os.fdopen(fd, "wb") as file:
                file.write(candidate)
                file.flush()
                os.fchmod(file.fileno(), stat.S_IMODE(self.info.st_mode))
                os.fsync(file.fileno())
            self.assert_current()
            os.replace(temporary, self.path.name, src_dir_fd=self.parent, dst_dir_fd=self.parent)
            owned = False
        finally:
            if owned:
                os.unlink(temporary, dir_fd=self.parent)


@contextmanager
def read_snapshot(path: Path, *, writable: bool):
    parent = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    fd = None
    try:
        fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError("Expected a singly linked regular checklist file; symlinks/hardlinks are unsafe.")
        if writable:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise ValueError("Checklist is busy with another writer; inspect list and retry.") from exc
        with os.fdopen(os.dup(fd), "rb") as file:
            data = file.read()
        if _fingerprint(os.fstat(fd)) != _fingerprint(info):
            raise ValueError("Checklist changed while reading; inspect list and retry.")
        snapshot = Snapshot(path, parent, data, info)
        snapshot.assert_current()
        yield snapshot
    finally:
        if fd is not None:
            os.close(fd)
        os.close(parent)
