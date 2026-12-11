from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path
import re
import stat
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import repository_paths
import worktree_paths
from task_scratch import WORKSPACE_SCRATCH_DIR

CATEGORY_ORDER = ("mainRepos", "worktrees", "artifacts", "disposableScratch", "otherScratch")
CATEGORY_LABELS = {
    "mainRepos": "Main repos",
    "worktrees": "Worktrees",
    "artifacts": "Artifacts",
    "disposableScratch": "Disposable scratches",
    "otherScratch": "Other scratches",
}
WORKSPACE_TOOLS_DIR = ".tools"
EPIC_CONTAINER = re.compile(r"E[0-9]{4}")
TASK_SCRATCH = re.compile(r"T[0-9]{4}")


@dataclass(frozen=True)
class Roots:
    workspace: Path
    repositories: Path
    worktrees: Path

    def as_dict(self):
        return {"workspace": str(self.workspace), "repositories": str(self.repositories),
                "worktrees": str(self.worktrees)}

    def category_roots(self):
        return (("mainRepos", self.repositories), ("worktrees", self.worktrees),
                ("taskFiles", self.workspace / "epics"), ("artifacts", self.workspace / "artifacts"),
                ("sharedTools", self.workspace / WORKSPACE_TOOLS_DIR),
                ("otherScratch", self.workspace / WORKSPACE_SCRATCH_DIR))


@dataclass(frozen=True)
class Location:
    category: str
    category_root: Path
    relative: tuple
    measured_root: Path | None
    container: Path

    @property
    def native_category(self):
        relative = self.relative
        if (self.category == "otherScratch" and len(relative) >= 3
                and EPIC_CONTAINER.fullmatch(relative[0]) and TASK_SCRATCH.fullmatch(relative[1])
                and relative[2] == "disposable"):
            return "disposableScratch"
        if self.category == "sharedTools":
            return "artifacts"
        return self.category


def resolve_roots(workspace):
    return Roots(Path(os.path.abspath(workspace)), repository_paths.canonical_root(),
                 worktree_paths.canonical_root())


def physical_directory(path):
    try:
        return stat.S_ISDIR(os.lstat(path).st_mode)
    except OSError:
        return False


def checkout_marker(path):
    try:
        mode = os.lstat(Path(path) / ".git").st_mode
    except OSError:
        return False
    return stat.S_ISDIR(mode) or stat.S_ISREG(mode)


def locate(roots, path):
    path = Path(path)
    for category, root in roots.category_roots():
        try:
            relative = path.relative_to(root).parts
        except ValueError:
            continue
        measured, container = measured_root(category, root, relative)
        return Location(category, root, relative, measured, container)
    return None


def measured_root(category, root, relative):
    if not relative:
        return None, root
    first = root / relative[0]
    if category == "mainRepos":
        return (first if physical_directory(first) and checkout_marker(first) else None), root
    if category in ("worktrees", "taskFiles"):
        if not physical_directory(first):
            return None, root
        if len(relative) == 1:
            return None, root
        second = first / relative[1]
        admitted = physical_directory(second) and (category == "taskFiles" or checkout_marker(second))
        return (second if admitted else None), first
    if category in ("artifacts", "sharedTools"):
        return (first if physical_directory(first) else None), root
    if EPIC_CONTAINER.fullmatch(relative[0]) and physical_directory(first):
        if len(relative) == 1:
            return None, root
        second = first / relative[1]
        return (second if physical_directory(second) else None), first
    return (first if physical_directory(first) else None), root
