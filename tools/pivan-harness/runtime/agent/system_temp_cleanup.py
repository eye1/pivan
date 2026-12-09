from contextlib import contextmanager
from dataclasses import dataclass
import os
import stat
import time

MAX_REMOVALS = 5000
MAX_SECONDS = 60
MAX_DEPTH = 64
DIRECTORY_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
PREFIXES = ("pivan-", "pi-claude-code-")
EXCLUDED = "pivan-pi-rpc-image-attachments"


class StopPass(Exception):
    pass


class ChangedEntry(Exception):
    pass


def identity(info):
    return info.st_dev, info.st_ino, info.st_uid, info.st_mode


def fingerprint(info):
    return identity(info), info.st_mtime_ns, info.st_ctime_ns, info.st_size


@dataclass(frozen=True)
class Directory:
    name: str
    fd: int
    info: os.stat_result
    parent: "Directory | None" = None

    def verify_binding(self):
        if self.parent is not None:
            self.parent.verify_binding()
        parent_fd = self.parent.fd if self.parent is not None else None
        current = os.stat(self.name, dir_fd=parent_fd, follow_symlinks=False)
        if identity(current) != identity(self.info):
            raise ChangedEntry


def summary(reason=None):
    return {"removed": 0, "keptYoung": 0, "skipped": int(reason is not None),
            "errors": 0, "capped": False, "cancelled": False, "reason": reason}


class TempPass:
    def __init__(self, expiry_ns, cancelled, max_removals, max_seconds):
        self.expiry_ns = expiry_ns
        self.cancelled = cancelled
        self.limit = max_removals
        self.deadline = time.monotonic() + max_seconds
        self.uid = os.getuid()
        self.result = summary()

    def check(self):
        if self.cancelled():
            self.result["cancelled"] = True
            raise StopPass
        if self.result["removed"] >= self.limit or time.monotonic() >= self.deadline:
            self.result["capped"] = True
            raise StopPass

    @contextmanager
    def entry(self):
        try:
            yield
        except (ChangedEntry, FileNotFoundError):
            self.result["skipped"] += 1
        except OSError:
            self.result["errors"] += 1

    def entries(self, directory):
        with os.scandir(directory.fd) as entries:
            for entry in entries:
                self.check()
                yield entry.name

    def observe(self, directory, name):
        info = os.stat(name, dir_fd=directory.fd, follow_symlinks=False)
        if info.st_uid != self.uid or info.st_dev != directory.info.st_dev:
            raise PermissionError("foreign owner or mount boundary")
        return info

    def old(self, info):
        if info.st_mtime_ns < self.expiry_ns:
            return True
        self.result["keptYoung"] += 1
        return False

    @contextmanager
    def open_directory(self, name, info, parent=None):
        self.check()
        if parent is not None:
            parent.verify_binding()
        fd = os.open(name, DIRECTORY_FLAGS, dir_fd=parent.fd if parent is not None else None)
        try:
            opened = os.fstat(fd)
            if fingerprint(opened) != fingerprint(info):
                raise ChangedEntry
            directory = Directory(name, fd, opened, parent)
            directory.verify_binding()
            yield directory
        finally:
            os.close(fd)

    def remove(self, directory, name, info, *, is_dir=False):
        self.check()
        directory.verify_binding()
        if fingerprint(self.observe(directory, name)) != fingerprint(info):
            raise ChangedEntry
        if is_dir:
            os.rmdir(name, dir_fd=directory.fd)
        else:
            os.unlink(name, dir_fd=directory.fd)
        self.result["removed"] += 1

    def remove_tree(self, parent, name, info, depth):
        mode = info.st_mode
        if not stat.S_ISDIR(mode):
            self.remove(parent, name, info)
        elif depth < MAX_DEPTH:
            with self.open_directory(name, info, parent) as directory:
                for child in self.entries(directory):
                    with self.entry():
                        self.remove_tree(directory, child, self.observe(directory, child), depth + 1)
                self.remove(parent, name, os.fstat(directory.fd), is_dir=True)
        else:
            self.result["skipped"] += 1

    def allowlisted(self, root):
        for name in self.entries(root):
            if not name.startswith(PREFIXES):
                continue
            if name == EXCLUDED:
                self.result["skipped"] += 1
                continue
            with self.entry():
                info = self.observe(root, name)
                if self.old(info):
                    self.remove_tree(root, name, info, 0)

    def compile_cache(self, root):
        name = "node-compile-cache"
        try:
            info = self.observe(root, name)
        except FileNotFoundError:
            return
        if not stat.S_ISDIR(info.st_mode):
            self.result["skipped"] += 1
            return
        with self.open_directory(name, info, root) as cache:
            for version in self.entries(cache):
                with self.entry():
                    self.cache_version(cache, version)

    def cache_version(self, cache, version):
        info = self.observe(cache, version)
        if not stat.S_ISDIR(info.st_mode):
            self.result["skipped"] += 1
            return
        with self.open_directory(version, info, cache) as directory:
            empty = True
            for name in self.entries(directory):
                removed = self.result["removed"]
                with self.entry():
                    file = self.observe(directory, name)
                    if not stat.S_ISREG(file.st_mode):
                        self.result["skipped"] += 1
                    elif self.old(file):
                        self.remove(directory, name, file)
                empty &= self.result["removed"] > removed
            if empty:
                self.remove(cache, version, os.fstat(directory.fd), is_dir=True)


def clean(expiry_ns, cancelled, *, max_removals=MAX_REMOVALS, max_seconds=MAX_SECONDS):
    raw = os.environ.get("TMPDIR", "").rstrip("/")
    if not os.path.isabs(raw) or any(part in (".", "..") for part in raw.split("/")):
        return summary("TMPDIR is unset or not an absolute directory path")
    cleanup = TempPass(expiry_ns, cancelled, max_removals, max_seconds)
    try:
        cleanup.check()
        info = os.stat(raw, follow_symlinks=False)
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != cleanup.uid or info.st_mode & 0o077:
            return summary("TMPDIR is not a private, user-owned directory (no symlinks)")
        with cleanup.open_directory(raw, info) as root:
            with cleanup.entry():
                cleanup.allowlisted(root)
            with cleanup.entry():
                cleanup.compile_cache(root)
    except StopPass:
        pass
    except (ChangedEntry, FileNotFoundError):
        cleanup.result["skipped"] += 1
        cleanup.result["reason"] = "TMPDIR disappeared or changed"
    except OSError:
        cleanup.result["errors"] += 1
        cleanup.result["reason"] = "TMPDIR could not be opened safely"
    return cleanup.result
