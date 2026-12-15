from __future__ import annotations

from contextlib import contextmanager
import copy
import json
import os
from pathlib import Path
import stat
import subprocess

from branch_health_store_rules import require, same_directory, validate
from git_mutation_lock import hold

MAX_BYTES = 8 * 1024 * 1024
FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


class StoreBusy(BlockingIOError):
    pass


class Store:
    def __init__(self, workspace):
        self.workspace = Path(workspace).resolve(strict=True)
        env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
        try:
            result = subprocess.run(["git", "-C", str(self.workspace), "rev-parse", "--show-toplevel", "--absolute-git-dir"],
                                    env=env, text=True, capture_output=True, check=True, timeout=10)
        except (OSError, subprocess.SubprocessError) as error:
            raise ValueError("branch-health selected workspace Git identity unavailable") from error
        roots = result.stdout.splitlines()
        require(len(roots) == 2 and Path(roots[0]).resolve(strict=True) == self.workspace,
                "branch-health requires the exact selected workspace Git root; no ancestor routing")
        self.git = Path(roots[1])
        require(self.git.is_absolute() and self.git.resolve(strict=True) == self.git,
                "branch-health Git state directory redirected")
        self.workspace_identity = self.identity(self.workspace)
        self.git_identity = self.identity(self.git)

    @staticmethod
    def identity(path):
        info = os.stat(path, follow_symlinks=False)
        require(stat.S_ISDIR(info.st_mode), "branch-health directory replaced")
        return [info.st_dev, info.st_ino]

    @contextmanager
    def directory(self):
        parent = os.open(self.git, FLAGS)
        child = None
        try:
            require(self.identity(self.git) == self.git_identity
                    and [os.fstat(parent).st_dev, os.fstat(parent).st_ino] == self.git_identity,
                    "branch-health Git state directory replaced")
            created = False
            try:
                os.mkdir("pivan-branch-health", 0o700, dir_fd=parent)
                created = True
            except FileExistsError:
                pass
            child = os.open("pivan-branch-health", FLAGS, dir_fd=parent)
            hold(child, busy=lambda: StoreBusy("branch-health store busy; nothing changed, retry later"))
            require(self.identity(self.workspace) == self.workspace_identity,
                    "branch-health workspace replaced")
            current = os.stat("pivan-branch-health", dir_fd=parent, follow_symlinks=False)
            require((current.st_dev, current.st_ino) == (os.fstat(child).st_dev, os.fstat(child).st_ino),
                    "branch-health store directory replaced")
            if created:
                initial = {"schemaVersion": 2, "workspace": str(self.workspace), "generation": 0,
                           "workspaceIdentity": self.workspace_identity,
                           "seeded": False, "cursor": 0, "repositories": {}, "tasks": {}}
                self.publish(child, initial)
                os.fsync(parent)
            yield child
        finally:
            if child is not None:
                os.close(child)
            os.close(parent)

    def read(self, directory):
        try:
            fd = os.open("state.json", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        except FileNotFoundError as error:
            raise ValueError("branch-health state is missing from an existing store; retain bytes and reconcile, never reset to empty health") from error
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(stream.fileno())
            require(stat.S_ISREG(info.st_mode) and info.st_size <= MAX_BYTES,
                    "branch-health state exceeds regular-file bounds")
            raw = stream.read(MAX_BYTES + 1)
        require(len(raw) <= MAX_BYTES, "branch-health state too large")
        value = validate(json.loads(raw), self.workspace)
        require(same_directory(value.get("workspaceIdentity"), self.workspace_identity),
                "branch-health workspace generation replaced")
        value["schemaVersion"] = 2
        return value

    @contextmanager
    def observation(self):
        with self.directory() as directory:
            fd = os.open("observe.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK,
                         0o600, dir_fd=directory)
        try:
            require(stat.S_ISREG(os.fstat(fd).st_mode), "branch-health observation lock redirected")
            hold(fd, busy=lambda: StoreBusy("branch-health observation already running"))
            yield
        finally:
            os.close(fd)

    def load(self):
        with self.directory() as directory:
            return self.read(directory)

    @staticmethod
    def publish(directory, value):
        raw = (json.dumps(value, sort_keys=True, ensure_ascii=False) + "\n").encode()
        require(len(raw) <= MAX_BYTES, "branch-health capacity reached; retain unresolved facts")
        try:
            os.unlink("state.pending", dir_fd=directory)
        except FileNotFoundError:
            pass
        fd = os.open("state.pending", os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                     0o600, dir_fd=directory)
        with os.fdopen(fd, "wb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace("state.pending", "state.json", src_dir_fd=directory, dst_dir_fd=directory)
        os.fsync(directory)

    def update(self, change, *, expected=None):
        with self.directory() as directory:
            value = self.read(directory)
            require(expected is None or value["generation"] == expected,
                    "branch-health generation changed; observation deferred without overwriting enrollment")
            original = copy.deepcopy(value)
            change(value)
            if value == original:
                return value
            value["generation"] += 1
            value["workspaceIdentity"] = self.workspace_identity
            validate(value, self.workspace)
            self.publish(directory, value)
            return value
