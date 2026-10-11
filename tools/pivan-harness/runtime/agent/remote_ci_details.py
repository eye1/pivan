"""Disposable observer-owned terminal detail reuse; never an authority receipt."""
from __future__ import annotations

import copy
from datetime import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import stat
import time

MAX_ENTRIES = 128
MAX_BYTES = 2 * 1024 * 1024
MAX_AGE = 3600
PROVIDER_SECONDS = 30
SWEEP_SECONDS = 150
TASK_SECONDS = 45


class ObservationBudgetExceeded(Exception):
    """Separate from provider failures so domain fallback cannot consume exhaustion."""
    def __init__(self, message, *, cacheable=False):
        super().__init__(message)
        # A full read timeout can be shared within this invocation; a clipped
        # task quantum must not prevent another task using its fresh quantum.
        self.cacheable = cacheable


class Budget:
    def __init__(self):
        self.deadline = time.monotonic() + SWEEP_SECONDS
        self.task_deadline = self.deadline

    def begin_task(self):
        self.task_deadline = min(self.deadline, time.monotonic() + TASK_SECONDS)

    def timeout(self):
        remaining = min(self.deadline, self.task_deadline) - time.monotonic()
        if remaining <= 0:
            raise ObservationBudgetExceeded("remote CI observation provider budget exhausted; retained evidence preserved; next normal sweep reconciles")
        return min(PROVIDER_SECONDS, remaining)


def identity(repository, run, required_checks):
    """A fresh complete manifest validates reuse, including a same-ID rerun."""
    if (run.get("status") != "completed" or not isinstance(run.get("conclusion"), str)
        or not run["conclusion"] or run.get("event") != "push"
        or type(run.get("attempt")) is not int or run["attempt"] < 1
        or type(run.get("databaseId")) is not int or run["databaseId"] < 1
        or type(run.get("workflowDatabaseId")) is not int or run["workflowDatabaseId"] < 1
        or any(not isinstance(run.get(field), str) or not run[field]
               for field in ("headSha", "headBranch", "updatedAt", "createdAt", "url"))):
        return None
    try:
        if any(datetime.fromisoformat(run[field].replace("Z", "+00:00")).utcoffset() is None
               for field in ("createdAt", "updatedAt")):
            return None
    except ValueError:
        return None
    if run["url"] != f"https://github.com/{repository['owner']}/{repository['name']}/actions/runs/{run['databaseId']}":
        return None
    return [repository["owner"], repository["name"], run["databaseId"], run["workflowDatabaseId"],
            run["headSha"], run["headBranch"], run["attempt"], run["status"], run["conclusion"],
            run["updatedAt"], run["createdAt"], run["url"], sorted(set(required_checks))]


def valid_jobs(jobs):
    return (isinstance(jobs, list) and bool(jobs) and len(jobs) <= 1000 and all(
        isinstance(job, dict) and set(job) == {"name", "status", "conclusion", "detailsUrl"}
        and isinstance(job["name"], str) and bool(job["name"])
        and job["status"] == "completed"
        and isinstance(job["conclusion"], str) and bool(job["conclusion"])
        and (job["detailsUrl"] is None or isinstance(job["detailsUrl"], str))
        for job in jobs))


class DetailStore:
    """One bounded atomic snapshot. Concurrent lost inserts are harmless misses.

    Open each directory relative to an admitted workspace fd with NOFOLLOW;
    a replacement cannot redirect IO outside that exact opened directory.
    No provider errors or credentials are stored. Account identity is read fresh.
    """
    def __init__(self, root: Path):
        self.root = root
        self.fd = None
        self.entries = {}
        self.cursor = None
        self.dirty = False

    def open(self, *, create=True):
        if self.fd is not None:
            return
        flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
        parent = os.open(self.root, flags)
        try:
            for name in ("tmp", ".remote-ci-observer"):
                if create:
                    try:
                        os.mkdir(name, mode=0o700, dir_fd=parent)
                    except FileExistsError:
                        pass
                child = os.open(name, flags, dir_fd=parent)
                os.close(parent)
                parent = child
            self.fd = parent
            parent = None
            try:
                fd = os.open("details.json", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=self.fd)
                with os.fdopen(fd, "rb") as handle:
                    if not stat.S_ISREG(os.fstat(handle.fileno()).st_mode):
                        return
                    raw = handle.read(MAX_BYTES + 1)
                if len(raw) > MAX_BYTES:
                    return
                data = json.loads(raw)
                if (not isinstance(data, dict) or data.get("version") != 1
                    or not isinstance(data.get("entries"), dict) or len(data["entries"]) > MAX_ENTRIES):
                    return
                self.entries = data["entries"]
                cursor = data.get("cursor")
                self.cursor = cursor if isinstance(cursor, str) and len(cursor) <= 1024 else None
            except (OSError, ValueError, TypeError):
                pass  # Cold, replaced, corrupt or incompatible storage is optional.
        finally:
            if parent is not None:
                os.close(parent)

    def get(self, key):
        entry = self.entries.get(self.key(key))
        now = time.time()
        if (not isinstance(entry, dict) or entry.get("identity") != key
            or type(entry.get("savedAt")) not in (int, float)
            or not 0 <= now - entry["savedAt"] <= MAX_AGE or not valid_jobs(entry.get("jobs"))
            or entry.get("digest") != self.key(entry["jobs"])):
            return None
        return copy.deepcopy(entry["jobs"])

    @staticmethod
    def key(identity):
        return hashlib.sha256(json.dumps(identity, separators=(",", ":"), sort_keys=True).encode()).hexdigest()

    def put(self, key, jobs):
        if not valid_jobs(jobs):
            return
        now = time.time()
        self.entries = {k: v for k, v in self.entries.items() if isinstance(v, dict)
                        and type(v.get("savedAt")) in (int, float) and 0 <= now - v["savedAt"] <= MAX_AGE}
        self.entries[self.key(key)] = {"identity": key, "savedAt": now, "jobs": copy.deepcopy(jobs), "digest": self.key(jobs)}
        while len(self.entries) > MAX_ENTRIES:
            del self.entries[next(iter(self.entries))]
        self.dirty = True

    def close(self):
        if self.fd is None:
            return
        temporary = "details.pending"
        lock = None
        locked = False
        try:
            if self.dirty:
                # One fixed pending slot bounds crash residue as well as normal
                # storage. Never unlink the lock inode; concurrent writers miss.
                lock = os.open("write.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=self.fd)
                if not stat.S_ISREG(os.fstat(lock).st_mode):
                    return
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                locked = True
                try:
                    os.unlink(temporary, dir_fd=self.fd)
                except FileNotFoundError:
                    pass
                data = json.dumps({"version": 1, "entries": self.entries, "cursor": self.cursor}).encode()
                # Oversized detail is not a reason to exceed the finite store bound.
                while len(data) > MAX_BYTES and self.entries:
                    del self.entries[next(iter(self.entries))]
                    data = json.dumps({"version": 1, "entries": self.entries, "cursor": self.cursor}).encode()
                if len(data) > MAX_BYTES:
                    return
                fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=self.fd)
                with os.fdopen(fd, "wb") as handle:
                    handle.write(data)
                os.replace(temporary, "details.json", src_dir_fd=self.fd, dst_dir_fd=self.fd)
        except OSError:
            pass
        finally:
            if locked:
                try:
                    os.unlink(temporary, dir_fd=self.fd)
                except OSError:
                    pass
            if lock is not None:
                os.close(lock)
            os.close(self.fd)
            self.fd = None
