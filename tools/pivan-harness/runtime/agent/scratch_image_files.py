from contextlib import ExitStack, contextmanager
from hashlib import sha256
import os
from pathlib import Path
import shutil
import stat

from scratch_filesystem import DIRECTORY_FLAGS
from task_retention_identity import descriptor_matches
from task_scratch_categories import paths, pinned_root, verify

READ_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK


def absolute_path(raw):
    path = Path(raw)
    if path.anchor != "/" or str(path) != raw or ".." in path.parts:
        raise ValueError(f"expected an absolute, canonical path without traversal: {raw!r}")
    return path


@contextmanager
def open_directory(path):
    with ExitStack() as stack:
        fd = os.open(path.anchor, DIRECTORY_FLAGS)
        stack.callback(os.close, fd)
        for part in path.parts[1:]:
            try:
                fd = os.open(part, DIRECTORY_FLAGS, dir_fd=fd)
            except OSError as exc:
                raise ValueError(f"cannot open directory component {part!r} (symlinks are refused): {exc}") from exc
            stack.callback(os.close, fd)
        yield fd


@contextmanager
def input_directory(task, root):
    receipt = verify(task, "evidence", root)
    with pinned_root(paths(task, "evidence", root)) as scratch_fd, ExitStack() as stack:
        evidence_fd = os.open("evidence", DIRECTORY_FLAGS, dir_fd=scratch_fd)
        stack.callback(os.close, evidence_fd)
        if not descriptor_matches(receipt["identities"]["target"], evidence_fd):
            raise ValueError("evidence directory changed while opening input-images")
        try:
            os.mkdir("input-images", 0o700, dir_fd=evidence_fd)
        except FileExistsError:
            pass
        fd = os.open("input-images", DIRECTORY_FLAGS, dir_fd=evidence_fd)
        stack.callback(os.close, fd)
        info = os.fstat(fd)
        if info.st_dev != os.fstat(evidence_fd).st_dev or info.st_uid != os.getuid() or info.st_mode & 0o022:
            raise ValueError("unsafe input-images directory: expected an owner-controlled directory on the evidence device")
        yield fd


def _revision(info):
    return (info.st_dev, info.st_ino, info.st_mode, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def entry_stat(parent, name):
    return os.stat(name, dir_fd=parent, follow_symlinks=False)


@contextmanager
def open_regular(parent, name, *, destination=False):
    info = entry_stat(parent, name)
    if stat.S_ISLNK(info.st_mode):
        raise ValueError(f"symlink refused: {name!r}")
    if not stat.S_ISREG(info.st_mode):
        raise ValueError(f"not a regular file: {name!r}")
    fd = os.open(name, READ_FLAGS, dir_fd=parent)
    with os.fdopen(fd, "rb") as stream:
        opened = os.fstat(fd)
        if _revision(opened) != _revision(info):
            raise ValueError(f"file changed while opening: {name!r}")
        if destination and (opened.st_uid != os.getuid() or opened.st_mode & 0o022 or opened.st_nlink != 1):
            raise ValueError(f"unsafe existing destination: {name!r}")
        yield stream


def fingerprint(stream, parent, name):
    info = os.fstat(stream.fileno())
    digest = sha256()
    size = 0
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(block)
        size += len(block)
    if size != info.st_size or _revision(entry_stat(parent, name)) != _revision(info):
        raise ValueError(f"file changed while reading: {name!r}")
    return (size, digest.hexdigest()), info


def existing_fingerprint(parent, name):
    with open_regular(parent, name, destination=True) as stream:
        return fingerprint(stream, parent, name)


@contextmanager
def copy_exclusive(source, parent, name):
    fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
    created = os.fstat(fd)
    try:
        with os.fdopen(fd, "wb") as out:
            source.seek(0)
            shutil.copyfileobj(source, out)
        yield created
    except BaseException:
        try:
            if os.path.samestat(entry_stat(parent, name), created):
                os.unlink(name, dir_fd=parent)
        except FileNotFoundError:
            pass
        raise


def verify_visible_copy(directory, parent, name, readback):
    with open_directory(directory) as visible:
        if (not os.path.samestat(os.fstat(visible), os.fstat(parent))
                or _revision(entry_stat(visible, name)) != _revision(readback)):
            raise ValueError(f"destination changed during verification: {directory / name}")
