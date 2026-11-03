"""Cooperative checkout-local Cargo writer/run admission; no cache or lock files."""
from __future__ import annotations

from contextlib import contextmanager
import fcntl
import os
from pathlib import Path
import stat
import sys

FD = 9  # Reserved by supported shell entry points; inherited by nested commands.
FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


def native_root(repo: Path) -> Path:
    path = repo / "src-tauri"
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode):
        raise ValueError("Cargo source directory must be physical, not an alias")
    return path


def inherited(repo: Path, fd: int = FD) -> bool:
    try:
        current, held = native_root(repo).stat(), os.fstat(fd)
        return (current.st_dev, current.st_ino) == (held.st_dev, held.st_ino)
    except OSError:
        return False


def acquire(repo: Path, fd: int = FD) -> None:
    if not inherited(repo, fd):
        raise ValueError("Cargo lease descriptor does not match this checkout")
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError as error:
        raise ValueError("checkout Cargo writer/run busy; finish the current supported command or smoke first") from error
    # Cargo uses its own output locks. Detect an already-active raw Cargo writer,
    # but do not pretend nonparticipating future commands obey our run lease.
    target = native_root(repo) / "target"
    if target.is_symlink():
        raise ValueError("Cargo target must not be an alias")
    if target.exists():
        for profile in ("debug", "release"):
            lock = target / profile / ".cargo-lock"
            if lock.parent.is_symlink():
                raise ValueError("Cargo profile directory must not be an alias")
            if not lock.exists():
                continue
            fd = os.open(lock, os.O_RDONLY | os.O_NOFOLLOW)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as error:
                raise ValueError("Cargo output already has an active writer; finish it before smoke/build") from error
            finally:
                os.close(fd)


@contextmanager
def lease(repo: Path):
    reused = inherited(repo)
    fd = FD if reused else os.open(native_root(repo), FLAGS)
    try:
        acquire(repo, fd)
        yield fd
    finally:
        if not reused:
            os.close(fd)


if __name__ == "__main__":
    try:
        mode, root = sys.argv[1:]
        repo = Path(root).resolve(strict=True)
        if mode == "inherited":
            raise SystemExit(0 if inherited(repo) else 1)
        if mode != "acquire":
            raise ValueError("expected inherited|acquire <checkout>")
        acquire(repo)
    except (OSError, ValueError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        raise SystemExit(1)
