from __future__ import annotations

from dataclasses import dataclass, field
import os
from pathlib import Path
import stat
import time

SHARED_LIMIT = 200000
CHECK_EVERY = 256
SKIP = "skip"


class Budget:
    def __init__(self, seconds, entries):
        self.deadline = time.monotonic() + seconds
        self.entries = entries

    def child(self, seconds, entries):
        budget = Budget(seconds, entries)
        budget.deadline = min(self.deadline, budget.deadline)
        budget.entries = max(0, min(self.entries, entries))
        return budget


@dataclass
class Measurement:
    allocated: int = 0
    complete: bool = True
    reasons: list = field(default_factory=list)
    shared: dict = field(default_factory=dict)
    entries: int = 0
    repositories: int = 0
    worktree_links: int = 0

    def incomplete(self, reason):
        self.complete = False
        if reason not in self.reasons:
            self.reasons.append(reason)

    def add(self, info):
        blocks = info.st_blocks * 512
        if not stat.S_ISDIR(info.st_mode) and info.st_nlink > 1:
            key = (info.st_dev, info.st_ino)
            if key in self.shared:
                return
            if len(self.shared) >= SHARED_LIMIT:
                self.incomplete("hard-link identity bound reached; deduplication is a lower bound")
            else:
                self.shared[key] = blocks
        self.allocated += blocks


def measure(path, budget, *, split=None):
    path = Path(path)
    result = Measurement()
    nested = []
    try:
        info = os.lstat(path)
    except FileNotFoundError:
        result.incomplete("absent")
        return result, nested
    except OSError as exc:
        result.incomplete(f"unreadable: {exc.strerror or exc}")
        return result, nested
    device = info.st_dev
    result.add(info)
    result.entries = 1
    stack = [path] if stat.S_ISDIR(info.st_mode) else []
    while stack:
        directory = stack.pop()
        try:
            iterator = os.scandir(directory)
        except OSError as exc:
            result.incomplete(f"unreadable directory {directory}: {exc.strerror or exc}")
            continue
        with iterator:
            for entry in iterator:
                result.entries += 1
                if result.entries % CHECK_EVERY == 0 and (
                        result.entries >= budget.entries or time.monotonic() >= budget.deadline):
                    result.incomplete("measurement time or entry bound reached; size is a lower bound")
                    return result, nested
                try:
                    child = entry.stat(follow_symlinks=False)
                except OSError:
                    result.incomplete("an entry disappeared or became unreadable during measurement")
                    continue
                if entry.name == ".git":
                    if stat.S_ISDIR(child.st_mode):
                        result.repositories += 1
                    else:
                        result.worktree_links += 1
                if child.st_dev != device:
                    result.incomplete(f"mount boundary not crossed: {entry.path}")
                    continue
                if stat.S_ISDIR(child.st_mode) and split is not None:
                    kind = split(Path(entry.path))
                    if kind == SKIP:
                        continue
                    if kind:
                        nested.append((Path(entry.path), kind))
                        continue
                if stat.S_ISDIR(child.st_mode):
                    stack.append(entry.path)
                result.add(child)
    return result, nested
