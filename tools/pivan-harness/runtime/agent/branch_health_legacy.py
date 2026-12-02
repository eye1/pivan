from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import stat
import time

from branch_health_store import require, same_directory


@contextmanager
def legacy_directory(path, parent=None):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
    try:
        yield fd
    finally:
        os.close(fd)


def legacy_directories(directory, prefix=""):
    with os.scandir(directory) as entries:
        names = [entry.name for entry in entries if entry.name.startswith(prefix)
                 and (entry.is_symlink() or entry.is_dir(follow_symlinks=False))]
    require(len(names) <= 10000, "legacy enrollment seed exceeds finite directory bound")
    return sorted(names)


def legacy_packets(workspace, identity, diagnostic, *, progress=None, deadline=None):
    count, position = 0, 0
    progress = progress if progress is not None else {"cursor": 0}
    start = progress["cursor"]
    with legacy_directory(workspace) as root:
        info = os.fstat(root)
        require(same_directory(identity, [info.st_dev, info.st_ino]), "legacy enrollment workspace directory replaced")
        try:
            with legacy_directory("epics", root) as epics:
                for epic in legacy_directories(epics):
                    relative = Path("epics") / epic
                    try:
                        with legacy_directory(epic, epics) as directory:
                            tasks = legacy_directories(directory, "T")
                            count += len(tasks)
                            require(count <= 10000, "legacy enrollment seed exceeds finite task bound")
                            for task in tasks:
                                position += 1
                                if position <= start:
                                    continue
                                if deadline is not None and time.monotonic() >= deadline:
                                    return
                                if position > start + 256:
                                    return
                                progress["cursor"] = position
                                path = relative / task / "kanban.json"
                                try:
                                    with legacy_directory(task, directory) as target:
                                        yield path, read_legacy("kanban.json", target)
                                except FileNotFoundError:
                                    pass
                                except (OSError, ValueError) as error:
                                    diagnostic(path, error)
                    except OSError as error:
                        diagnostic(relative, error)
        except FileNotFoundError:
            pass
    progress["complete"] = True


def read_legacy(path, directory=None):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_size <= 2 * 1024 * 1024,
                "legacy enrollment exceeds regular-file bounds")
        raw = stream.read(2 * 1024 * 1024 + 1)
        require(len(raw) <= 2 * 1024 * 1024, "legacy enrollment exceeds regular-file bounds")
        return json.loads(raw)


def seed(workspace, value, enroll, *, deadline=None):
    if value.get("seeded"):
        return
    diagnostics = []
    def diagnostic(path, error):
        if len(diagnostics) < 20:
            diagnostics.append({"path": str(path), "reason": str(error)[:300]})
    progress = {"cursor": value.get("seedCursor", 0), "complete": False}
    for path, metadata in legacy_packets(workspace, value["workspaceIdentity"], diagnostic, progress=progress, deadline=deadline):
        try:
            require(isinstance(metadata, dict), "legacy enrollment metadata is not an object")
            remote = metadata.get("remoteCi") or {}
            require(isinstance(remote, dict), "legacy remote CI metadata is not an object")
            for request in remote.get("activeRequests", []) + remote.get("runHistory", []):
                repo = request.get("repository") or {}
                require(isinstance(repo, dict) and isinstance(repo.get("owner"), str)
                        and isinstance(repo.get("name"), str), "legacy repository identity unavailable")
                enroll(value, f"{repo['owner']}/{repo['name']}")
            for repo in metadata.get("repositories", []):
                for pr in repo.get("pullRequests", []):
                    match = re.fullmatch(r"https://github\.com/([^/]+/[^/]+)/pull/(\d+)", pr.get("url") or "")
                    if match:
                        enroll(value, match[1])
        except (OSError, ValueError, TypeError, KeyError, AttributeError) as error:
            diagnostic(path, error)
    value["seedCursor"] = progress["cursor"]
    value["seeded"] = progress["complete"]
    value["seedDiagnostics"] = diagnostics
