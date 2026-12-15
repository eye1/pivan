from contextlib import contextmanager
import json
import os
import subprocess
import sys
from pathlib import Path
import stat

from atomic_write import PersistedWriteError as PersistedWriteError, write_atomic
from git_mutation_lock import COMMAND, index_writer, kanban_writer, task_folder
from git_probe import run_git_probe
import task_completion_policy
from task_completion_policy import CAPABILITY as CAPABILITY, KANBAN_CLOSE_REASON as KANBAN_CLOSE_REASON
from task_scratch import ACTIVE_DISPATCHER_STATES

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import managed_tools


def git(workspace, *args, index=None):
    env = dict(os.environ, GIT_OPTIONAL_LOCKS="0", GIT_LITERAL_PATHSPECS="1")
    if index is not None:
        env["GIT_INDEX_FILE"] = str(index)
    env = managed_tools.helper_git_environment(env, private_index=index is not None)
    try:
        result = run_git_probe(
            workspace, "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false",
            *args, env=env, timeout=120,
        )
    except subprocess.TimeoutExpired as error:
        raise ValueError(f"Git {args[0]} timed out; inspect retained state before retrying.") from error
    if result.returncode:
        detail = (result.stderr or result.stdout).decode("utf-8", "replace")
        raise ValueError(f"Git {args[0]} refused: {json.dumps(detail[:800], ensure_ascii=True)}")
    return result.stdout


def repository(workspace):
    for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR",
                "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"):
        if os.environ.get(key):
            raise ValueError(f"Unset {key}; completion must use the selected workspace repository.")
    if (workspace / ".git").is_symlink():
        raise ValueError("Symlinked workspace Git metadata is unsafe.")
    if Path(os.fsdecode(git(workspace, "rev-parse", "--show-toplevel")).strip()).resolve() != workspace:
        raise ValueError("Selected workspace must be the exact Git repository root.")
    if git(workspace, "symbolic-ref", "--quiet", "HEAD").strip() != b"refs/heads/main":
        raise ValueError("Completion requires the workspace on main, not a wrong/detached branch.")
    git(workspace, "rev-parse", "--verify", "HEAD^{commit}")
    directory = Path(os.fsdecode(git(workspace, "rev-parse", "--absolute-git-dir")).strip())
    for name in ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer", "BISECT_LOG"):
        if os.path.lexists(directory / name):
            raise ValueError(f"Active Git operation ({name}); resolve it before completion.")
    if git(workspace, "ls-files", "--unmerged", "-z"):
        raise ValueError("Unmerged Git index; resolve conflicts before completion.")
    return directory / "index"


def read_index(index):
    try:
        fd = os.open(index, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "rb") as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise ValueError("Unsafe nonregular Git index.")
        return stream.read()


@contextmanager
def index_lock(workspace, *, task=None, purpose="unspecified"):
    index = repository(workspace)
    with index_writer(workspace, index, task=task, purpose=purpose) as (lock, fd):
        repository(workspace)
        yield index, lock, fd


def git_snapshot(workspace, index):
    return git(workspace, "rev-parse", "HEAD").strip(), read_index(index)


def recheck_git(workspace, index, expected):
    if repository(workspace) != index or git_snapshot(workspace, index) != expected:
        raise ValueError("HEAD or index changed during completion; reconcile without overwriting it.")


def read_regular(path, *, max_bytes=1024 * 1024):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > max_bytes:
            raise ValueError(f"Unsupported completion input type/size: {path.name}")
        data = stream.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise ValueError(f"Unsupported completion input size: {path.name}")
        return data


@contextmanager
def completion_snapshot(task, workspace, *, wait):
    selected = os.environ.get("PIVAN_WORKSPACE_ROOT")
    if selected and Path(selected).resolve() != workspace:
        raise ValueError("Completion target is outside the selected workspace.")
    with task_folder(task, workspace, wait=wait) as identity:
        before = {name: read_regular(task / name) for name in ("checklist.md", "kanban.json", ".lock")}
        yield before, identity
        unchanged(task, {}, identity=identity)


def settle_kanban_run(metadata):
    task_completion_policy.settle_kanban_run(metadata, ACTIVE_DISPATCHER_STATES)


def close_delta_only(before, current):
    return task_completion_policy.close_delta_only(before, current, ACTIVE_DISPATCHER_STATES)


def unchanged(task, expected, *, identity=None):
    current = task.lstat()
    if not stat.S_ISDIR(current.st_mode) or (identity is not None and identity != (current.st_dev, current.st_ino)):
        raise ValueError("Task directory changed during completion; inspect persisted partial effects.")
    for name, content in expected.items():
        if read_regular(task / name) != content:
            raise ValueError(f"Concurrent task write: {name} changed; reconcile without overwriting it.")


def replace(path: Path, expected: bytes, content: str):
    if path.name == "kanban.json":
        with kanban_writer(path.parent, wait=COMMAND):
            return _replace(path, expected, content)
    return _replace(path, expected, content)


def _replace(path: Path, expected: bytes, content: str):
    data = content.encode("utf-8")

    def recheck():
        if read_regular(path) != expected:
            raise ValueError(f"Concurrent task write: {path.name} changed; not overwritten.")

    recheck()
    if data == expected:
        return False
    write_atomic(path, data, before_publish=recheck)
    return True
