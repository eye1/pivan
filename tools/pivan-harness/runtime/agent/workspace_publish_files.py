from __future__ import annotations

from contextlib import contextmanager
import hashlib
import os
from pathlib import PurePosixPath
import stat
import tempfile

import managed_tools
from atomic_write import write_atomic
from workspace_publish_rules import Refusal


def validate_root(root):
    if not root.is_absolute() or root.resolve() != root:
        raise Refusal("Workspace must be an absolute physical path without aliases.")
    for parent in (root, *root.parents):
        if parent.is_symlink():
            raise Refusal("Symlinked workspace root is unsafe.")
    if not (root / ".git").is_dir() or (root / ".git").is_symlink():
        raise Refusal("Selected primary workspace requires a real .git directory, not a worktree/alias.")


def validate_metadata(directory):
    for name in ("HEAD", "config", "packed-refs", "refs/heads", "refs/heads/main", "info", "objects/info", "objects/pack"):
        path = directory / name
        if path.is_symlink():
            raise Refusal(f"Unsafe aliased Git metadata: {name}.")
    for path in (directory, directory / "objects", directory / "refs"):
        if path.is_symlink() or not path.is_dir():
            raise Refusal("Unsafe Git metadata directory.")


def has_shallow_history(directory):
    return (directory / "shallow").exists()


def has_grafts(directory):
    return (directory / "info/grafts").exists()


def workspace_identity(root, directory):
    return tuple((p.stat().st_dev, p.stat().st_ino) for p in (root, directory))


def active_git_operation(directory):
    for name in ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge",
                 "rebase-apply", "sequencer", "BISECT_LOG"):
        if os.path.lexists(directory / name):
            return name
    return None


def validate_path(root, value, parts):
    path = root
    for part in parts:
        path = path / part
        if path.is_symlink():
            raise Refusal(f"Symlinked selection/parent: {value!r}")
        if path != root and path.is_dir() and os.path.lexists(path / ".git"):
            raise Refusal(f"Nested Git target: {value!r}")
    if path.exists() and not path.is_file():
        raise Refusal(f"Directories/nonregular selections are unsupported: {value!r}")


def probe_candidates(root, untracked):
    return sorted(p for p in untracked if (root / p).is_file()
                  and not any(parent.is_symlink() for parent in (root / p, *(root / p).parents)))


def path_exists(root, path):
    return os.path.lexists(root / path)


def temporary_directory(directory, *, prefix):
    return tempfile.TemporaryDirectory(prefix=prefix, dir=directory)


def snapshot(root, selected):
    result = []
    for value in selected:
        descriptors = []
        try:
            parent = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            descriptors.append(parent)
            parts = PurePosixPath(value).parts
            for part in parts[:-1]:
                parent = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
                descriptors.append(parent)
                try:
                    os.stat(".git", dir_fd=parent, follow_symlinks=False)
                except FileNotFoundError:
                    pass
                else:
                    raise Refusal("Nested Git parent changed during selection.")
            fd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        except FileNotFoundError:
            result.append((value, None))
            continue
        finally:
            for descriptor in reversed(descriptors):
                os.close(descriptor)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise Refusal(f"Unsafe selected file: {value!r}")
            digest = hashlib.file_digest(stream, "sha256").hexdigest() if hasattr(hashlib, "file_digest") else hashlib.sha256(stream.read()).hexdigest()
            result.append((value, info.st_dev, info.st_ino, info.st_mode, digest))
    return result


@contextmanager
def index_lock(root, directory):
    index, lock = directory / "index", directory / "index.lock"
    with managed_tools.helper_index_interval(root, index) as interval:
        fd = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        held = os.fstat(fd)
        interval.acquired(held)
        try:
            yield index, lock, fd
        finally:
            os.close(fd)
            try:
                current = lock.lstat()
                if (held.st_dev, held.st_ino) == (current.st_dev, current.st_ino):
                    lock.unlink()
                    interval.release = "unlinked"
                else:
                    interval.release = "replaced"
            except FileNotFoundError:
                interval.release = "missing"


def index_bytes(index):
    with os.fdopen(os.open(index, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise Refusal("Unsafe Git index.")
        return stream.read()


def lock_identity_unchanged(fd, lock):
    held, named = os.fstat(fd), lock.lstat()
    return (held.st_dev, held.st_ino) == (named.st_dev, named.st_ino)


def prepare_index(reconciled, original_index):
    write_atomic(reconciled, original_index)


def install_index(reconciled, index):
    with reconciled.open("rb") as stream:
        os.fsync(stream.fileno())
    os.replace(reconciled, index)
