from __future__ import annotations

import os
from pathlib import Path
import stat

from git_probe import run_git_probe
from task_scratch import no_symlink_components, task_scratch_path
from task_worktree_owner import read_owner, registration_paths
from worktree_paths import canonical_root


def changed_since(task: Path, workspace: Path, since_ms: int) -> bool:
    scratch = task_scratch_path(task, workspace)
    named = scratch / "source-worktrees"
    no_symlink_components(named, workspace)
    aliases = [scratch / "source-worktree", *(named.iterdir() if named.is_dir() else ())]
    root = canonical_root()
    seen = set()
    for alias in aliases:
        if not alias.is_symlink():
            continue
        worktree = Path(os.readlink(alias))
        if not worktree.is_relative_to(root) or worktree == root or ".." in worktree.parts:
            raise ValueError("task source alias is outside the worktree root")
        no_symlink_components(worktree, root)
        if worktree in seen or not worktree.exists():
            continue
        admin, _ = registration_paths(worktree)
        receipt = read_owner(worktree, admin)
        if (receipt.get("workspace") != str(workspace)
                or receipt.get("task") != task.relative_to(workspace).as_posix()):
            raise ValueError("task source alias has a different owner")
        seen.add(worktree)
        if _worktree_changed(worktree, admin, since_ms * 1_000_000):
            return True
    return False


def _worktree_changed(worktree: Path, admin: Path, since_ns: int) -> bool:
    if _head_changed(admin, since_ns):
        return True
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env["GIT_OPTIONAL_LOCKS"] = "0"
    result = run_git_probe(worktree, "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z",
                           "--no-renames", "--untracked-files=all", "--ignore-submodules=all",
                           env=env, timeout=1)
    if result.returncode or result.stderr:
        raise ValueError("task source Git status unavailable")
    return any(_path_changed(worktree, Path(os.fsdecode(row[3:])), since_ns)
               for row in result.stdout.split(b"\0") if row)


def _head_changed(admin: Path, since_ns: int) -> bool:
    log = admin / "logs/HEAD"
    no_symlink_components(log, admin)
    try:
        with log.open("rb") as stream:
            info = os.fstat(stream.fileno())
            if info.st_mtime_ns <= since_ns:
                return False
            offset = max(0, info.st_size - 65536)
            stream.seek(offset)
            if offset:
                stream.readline(65536)
            rows = stream.read(65536).splitlines()
    except FileNotFoundError:
        return False
    for index, row in enumerate(rows):
        fields = row.split(b"\t", 1)[0].split()
        if len(fields) < 4 or fields[0] == fields[1] or not fields[0].strip(b"0"):
            continue
        changed_ns = info.st_mtime_ns if index == len(rows) - 1 else int(fields[-2]) * 1_000_000_000
        if changed_ns > since_ns:
            return True
    return False


def _path_changed(root: Path, relative: Path, since_ns: int) -> bool:
    if relative.is_absolute() or not relative.parts or ".." in relative.parts:
        raise ValueError("invalid task source status path")
    path = root
    info = path.lstat()
    for part in relative.parts:
        if not stat.S_ISDIR(info.st_mode):
            return info.st_ctime_ns > since_ns
        path /= part
        try:
            info = path.lstat()
        except FileNotFoundError:
            return min(info.st_mtime_ns, info.st_ctime_ns) > since_ns
    return info.st_ctime_ns > since_ns
