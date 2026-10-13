"""Private run artifacts, atomic receipts and cooperative native-tool exclusion."""
from __future__ import annotations

from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import stat
import tempfile

from .model import CaptureError


def canonical(path: Path) -> Path:
    path = Path(path)
    if not path.is_absolute() or path.resolve() != path:
        raise CaptureError("absolute-non-aliased-path-required")
    return path


def private_directory(path: Path) -> Path:
    path = canonical(path)
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = path.stat()
    if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) & 0o077:
        raise CaptureError("private-owned-directory-required")
    return path


def atomic_json(path: Path, data: dict):
    if path.is_symlink():
        raise CaptureError("unsafe-receipt-path")
    fd, temporary = tempfile.mkstemp(prefix=".receipt-", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(data, stream, indent=2, allow_nan=False)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


class RunStore:
    def __init__(self, path: Path):
        self.path = canonical(path)
        try:
            encoded = str(self.path).encode("utf-16-le")
            str(self.path).encode("utf-8")
        except UnicodeError as error:
            raise CaptureError("unsupported-native-save-path", "unsupported") from error
        if len(encoded) // 2 + 2 > 1024 or any(ord(c) < 32 or ord(c) == 127 for c in str(self.path)):
            raise CaptureError("unsupported-native-save-path", "unsupported")
        try:
            self.path.mkdir(mode=0o700)  # Exclusive, existing parent, never reuse a capture.
        except FileExistsError as error:
            raise CaptureError("run-already-exists") from error
        self.manifest_path = self.path / "manifest.json"

    def write(self, name: str, data: dict):
        if Path(name).name != name:
            raise CaptureError("invalid-artifact-name")
        atomic_json(self.path / name, data)

    def export_path(self, checkpoint: str) -> Path:
        if checkpoint not in ("A", "B", "C", "final", "memory", "snapshot"):
            raise CaptureError("invalid-checkpoint")
        folder = self.path / checkpoint
        folder.mkdir(mode=0o700)
        return folder / "native-timeline.json"

    def manifest(self, data: dict):
        atomic_json(self.manifest_path, data)

    def cancelled(self):
        # A token in a private run directory is a request, never process-kill authority.
        path = self.path / "cancel.request"
        if path.is_symlink():
            raise CaptureError("unsafe-cancel-token")
        return path.exists()


@contextmanager
def capture_lock(state_root: Path, safari_pid: int):
    root = private_directory(state_root)
    path = root / ("safari-" + str(safari_pid) + ".lock")
    flags = os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(path, flags, 0o600)
    except OSError as error:
        raise CaptureError("unsafe-lock-file", "busy") from error
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != os.getuid():
            raise CaptureError("unsafe-lock-file", "busy")
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise CaptureError("safari-capture-already-active", "busy") from error
        yield
    finally:
        os.close(fd)  # Kernel releases on exit/crash; never unlink a locked inode.
