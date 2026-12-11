import os
from pathlib import Path
import stat
import subprocess
import sys

AGENT = Path(__file__).resolve().parent


def consumed_text(path):
    if not stat.S_ISREG(path.lstat().st_mode):
        raise ValueError(f"unsafe consumed file: {path.name}")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        metadata = os.fstat(stream.fileno())
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_size > 1024 * 1024:
            raise ValueError(f"unsafe consumed file: {path.name}")
        raw = stream.read(1024 * 1024 + 1)
        if len(raw) > 1024 * 1024:
            raise ValueError(f"unsafe consumed file: {path.name}")
        return raw.decode("utf-8")


def lock_present(task):
    return os.path.lexists(task / ".lock")


def kanban_present(path):
    return os.path.lexists(path)


def sync_creator_progress(task, workspace, initial_digest):
    subprocess.run([sys.executable, str(AGENT / "rh-sync-progress.py"), task.parent.name, task.name.split("-", 1)[0], "--handoff-digest", initial_digest], cwd=workspace, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, env={**os.environ, "PIVAN_WORKSPACE_ROOT": str(workspace)})
