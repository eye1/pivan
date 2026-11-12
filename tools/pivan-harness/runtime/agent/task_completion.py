"""Mechanical persistence for an explicitly attributed task lifecycle operation.

No evidence, policy, provider or worker-success adjudication belongs here. The
caller supplies the lifecycle judgment. Files are independently atomic: callers
must report a partial effect if a later write/tail refuses.
"""
from contextlib import contextmanager
import fcntl
import json
import os
import subprocess
import sys
from pathlib import Path
import stat
import tempfile
import threading

from task_resource_fence import admission
from task_scratch import task_workspace, no_symlink_components, TASK_ID, EPIC_ID

# Direct app dispatch and copied runtime layouts use the packaged tools owner.
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import managed_tools


def git(workspace, *args, index=None):
    env = dict(os.environ, GIT_OPTIONAL_LOCKS="0", GIT_LITERAL_PATHSPECS="1")
    if index is not None:
        env["GIT_INDEX_FILE"] = str(index)
    env = managed_tools.helper_git_environment(env, private_index=index is not None)
    try:
        result = subprocess.run(
            ["git", "-C", str(workspace), "-c", "core.fsmonitor=false",
             "-c", "core.untrackedCache=false", *args],
            env=env, capture_output=True, timeout=120,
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
    """Exclude cooperating Git writers; no attachment inspection or Git mutation."""
    index = repository(workspace)
    lock = index.with_name(index.name + ".lock")
    with managed_tools.helper_index_interval(workspace, index, task=task, purpose=purpose) as interval:
        try:
            fd = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        except FileExistsError as error:
            interval.release = "not-acquired"
            raise ValueError("Git index writer is busy; reconcile the current operation, never remove its lock.") from error
        except OSError:
            interval.release = "not-acquired"
            raise
        identity = os.fstat(fd)
        interval.acquired(identity)
        try:
            repository(workspace)
            yield index, lock, fd
        finally:
            os.close(fd)
            try:
                current = lock.lstat()
                if (current.st_dev, current.st_ino) == (identity.st_dev, identity.st_ino):
                    lock.unlink()
                    interval.release = "unlinked"
                else:
                    interval.release = "replaced"
            except FileNotFoundError:
                interval.release = "index-replaced" if interval.replaced else "missing"


def git_snapshot(workspace, index):
    return git(workspace, "rev-parse", "HEAD").strip(), read_index(index)


def recheck_git(workspace, index, expected):
    if repository(workspace) != index or git_snapshot(workspace, index) != expected:
        raise ValueError("HEAD or index changed during completion; reconcile without overwriting it.")


CAPABILITY = {
    "protocol": "pivan-task-completion",
    "version": 1,
    "judgment": "caller-attributed",
    "evidenceAdmission": False,
    "workerOutcomeMutation": False,
}


class PersistedWriteError(OSError):
    """Replacement happened, but its directory durability confirmation failed."""

    def __init__(self, path, error):
        self.path = path
        super().__init__(f"{path.name} replacement persisted; directory durability confirmation failed: {error}")


def read_regular(path):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > 1024 * 1024:
            raise ValueError(f"Unsupported completion input type/size: {path.name}")
        data = stream.read(1024 * 1024 + 1)
        if len(data) > 1024 * 1024:
            raise ValueError(f"Unsupported completion input size: {path.name}")
        return data


@contextmanager
def task_writer(task, workspace):
    task_workspace(task, workspace)
    selected = os.environ.get("PIVAN_WORKSPACE_ROOT")
    if selected and Path(selected).resolve() != workspace:
        raise ValueError("Completion target is outside the selected workspace.")
    with admission(workspace):
        fd = os.open(task, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as error:
                raise ValueError("Task completion writer is busy; reconcile after the current writer finishes.") from error
            identity = os.fstat(fd)
            before = {name: read_regular(task / name) for name in ("checklist.md", "kanban.json", ".lock")}
            yield before, (identity.st_dev, identity.st_ino)
            unchanged(task, {}, identity=(identity.st_dev, identity.st_ino))
        finally:
            os.close(fd)


_kanban_writers = threading.local()


@contextmanager
def kanban_writer(task):
    """Short shared commit boundary; never hold across provider or close tails.

    Finalizer: commit lock -> directory/index (nonblocking); remote writers:
    operation/control -> commit lock. The finalizer releases the commit lock
    before remote enrollment. No provider I/O belongs inside this boundary.
    Nested local replacements reuse it; independent threads/processes serialize.
    """
    # Observation is supported for records without an optional checklist; do
    # not import lifecycle admission requirements into this mechanical writer.
    task = Path(task)
    workspace = task.parents[2]
    if (not TASK_ID.fullmatch(task.name) or not EPIC_ID.fullmatch(task.parent.name)
            or task.parent.parent != workspace / "epics"):
        raise ValueError(f"expected canonical Kanban task identity: {task}")
    no_symlink_components(task, workspace)
    held = getattr(_kanban_writers, "held", set())
    if task in held:
        yield
        return
    with admission(workspace):
        scratch = workspace / "tmp" / task.parent.name[:5] / task.name[:5]
        no_symlink_components(scratch, workspace)
        scratch.mkdir(parents=True, exist_ok=True)
        no_symlink_components(scratch, workspace)
        # The existing canonical scratch-directory inode is stable across
        # atomic file replacement. No lock file/content effect on refused close.
        fd = os.open(scratch, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            _kanban_writers.held = held | {task}
            try:
                yield
            finally:
                _kanban_writers.held = held
        finally:
            os.close(fd)


def close_delta_only(before, current):
    """Recognize only the canonical close projection, not arbitrary Done edits.

    Used by an observation computed before close. All independent domains,
    including nested merge authority and opaque extensions, must be identical.
    """
    if current.get("currentLane") != "Done" or current.get("substate") != "Complete":
        return False
    expected = dict(before, currentLane="Done", substate="Complete")
    old_events, events = before.get("transitions"), current.get("transitions")
    if not isinstance(old_events, list) or not isinstance(events, list):
        return False
    if events != old_events:
        if len(events) != len(old_events) + 1 or events[:-1] != old_events:
            return False
        event = events[-1]
        if (not isinstance(event, dict) or set(event) != {"at", "fromLane", "toLane", "reason", "evidence"}
                or event["fromLane"] != before.get("currentLane") or event["toLane"] != "Done"
                or event["reason"] != "finalize helper — task closed"
                or not isinstance(event["evidence"], str)
                or not event["evidence"].startswith("Task completion accepted by ")):
            return False
        expected["transitions"] = events
        expected["lastUpdated"] = event["at"]
        evidence = " ".join((before.get("handoffEvidence") or "").split())
        note = event["evidence"]
        expected["handoffEvidence"] = note if not evidence or evidence == "pending" else (
            evidence if note in evidence else f"{evidence}; {note}")
    return current == expected


def unchanged(task, expected, *, identity=None):
    current = task.lstat()
    if not stat.S_ISDIR(current.st_mode) or (identity is not None and identity != (current.st_dev, current.st_ino)):
        raise ValueError("Task directory changed during completion; inspect persisted partial effects.")
    for name, content in expected.items():
        if read_regular(task / name) != content:
            raise ValueError(f"Concurrent task write: {name} changed; reconcile without overwriting it.")


def replace(path: Path, expected: bytes, content: str):
    """Every shared Kanban replacement uses the same short commit boundary."""
    if path.name == "kanban.json":
        with kanban_writer(path.parent):
            return _replace(path, expected, content)
    return _replace(path, expected, content)


def _replace(path: Path, expected: bytes, content: str):
    data = content.encode("utf-8")
    if read_regular(path) != expected:
        raise ValueError(f"Concurrent task write: {path.name} changed; not overwritten.")
    if data == expected:
        return False
    mode = stat.S_IMODE(path.stat().st_mode)
    fd, temporary = tempfile.mkstemp(prefix=".completion-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            os.fchmod(stream.fileno(), mode)
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        if read_regular(path) != expected:
            raise ValueError(f"Concurrent task write: {path.name} changed; not overwritten.")
        os.replace(temporary, path)
        try:
            directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
        except OSError as error:
            raise PersistedWriteError(path, error) from error
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    return True
