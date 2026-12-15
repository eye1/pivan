from contextlib import contextmanager
import errno
import fcntl
import os
from pathlib import Path
import stat
import threading
import time

COMMAND = 5.0
BACKGROUND = 0.0
KANBAN = "Kanban"
TASK = "Task folder"
CHECKLIST = "Checklist"
_local = threading.local()

LOCK_NAME = "pivan-creation-mutation.lock"
MUTATION = "git-mutation"
INDEX = "git-index"
POLL_SECONDS = 0.02
BUSY = {
    MUTATION: "managed creation mutation owner busy; no effects admitted",
    INDEX: "Git index writer is busy; reconcile the current operation, never remove its lock.",
}
UNSAFE = "managed creation mutation workspace/lock identity changed or unsafe"


class WriterBusy(ValueError):
    def __init__(self, resource, wait):
        self.resource = resource
        self.wait = wait
        advice = {KANBAN: "Inspect the card and retry.", TASK: "Recheck the task and retry.",
                  CHECKLIST: "Inspect the checklist with list and retry."}
        super().__init__(BUSY.get(resource) or (
            f"{resource} is busy (another writer holds it); no change was made. {advice[resource]}"))


class GitMutationBusy(WriterBusy):
    pass


class GitMutationUnsafe(ValueError):
    def __init__(self, kind):
        self.kind = kind
        super().__init__(UNSAFE)


def _safe(info):
    return (stat.S_ISREG(info.st_mode) and info.st_nlink == 1
            and info.st_uid == os.geteuid() and not info.st_mode & 0o022)


def _identity(info):
    return info.st_dev, info.st_ino


def _open_lock(parent):
    try:
        return os.open(LOCK_NAME, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=parent)
    except OSError as error:
        if error.errno in (errno.ELOOP, errno.ENXIO, errno.EISDIR, errno.EMLINK):
            raise GitMutationUnsafe("unsafe-lock") from error
        raise


def _flock(fd, resource, wait, deadline):
    while True:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return
        except BlockingIOError:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                error = GitMutationBusy if resource == MUTATION else WriterBusy
                raise error(resource, wait) from None
            time.sleep(min(POLL_SECONDS, remaining))


def _check_target(path, fd, before):
    current = path.lstat()
    if (path.resolve(strict=True) != path or _identity(current) != before
            or _identity(os.fstat(fd)) != before):
        raise ValueError(f"Writer target identity changed (replaced or noncanonical): {path}")


@contextmanager
def _task_lock(path, fd, before, resource, wait):
    if wait not in (COMMAND, BACKGROUND):
        raise ValueError("Unknown task writer wait policy")
    if getattr(_local, "git", False):
        wait = BACKGROUND
    outer = getattr(_local, "deadline", None)
    deadline = time.monotonic() + wait
    if outer is not None:
        deadline = min(deadline, outer)
    _check_target(path, fd, before)
    try:
        _flock(fd, resource, wait, deadline)
    finally:
        _check_target(path, fd, before)
    _local.deadline = deadline
    try:
        yield before
    finally:
        _local.deadline = outer


@contextmanager
def checklist_writer(path, fd, *, wait):
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise ValueError("Unsafe checklist writer target")
    with _task_lock(Path(path).absolute(), fd, _identity(info), CHECKLIST, wait):
        yield


@contextmanager
def directory_writer(path, resource, *, wait):
    path = Path(path).absolute()
    before = _identity(path.lstat())
    held = getattr(_local, "kanban", {})
    if resource == KANBAN and path in held:
        fd, original = held[path]
        _check_target(path, fd, original)
        yield original
        return
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        with _task_lock(path, fd, before, resource, wait):
            if resource == KANBAN:
                _local.kanban = {**held, path: (fd, before)}
            try:
                yield before
            finally:
                if resource == KANBAN:
                    _local.kanban = held
    finally:
        os.close(fd)


@contextmanager
def task_folder(task, workspace, *, wait):
    from task_resource_fence import admission, verify_admission
    from task_scratch import task_workspace
    task = Path(task).absolute()
    task_workspace(task, workspace)
    with admission(workspace) as root_fd, directory_writer(task, TASK, wait=wait) as identity:
        verify_admission(workspace, root_fd)
        yield identity


@contextmanager
def kanban_writer(task, *, wait):
    from task_resource_fence import admission, verify_admission
    from task_scratch import EPIC_ID, TASK_ID, WORKSPACE_SCRATCH_DIR, no_symlink_components
    task = Path(task).absolute()
    workspace = task.parents[2]
    if (not TASK_ID.fullmatch(task.name) or not EPIC_ID.fullmatch(task.parent.name)
            or task.parent.parent != workspace / "epics"):
        raise ValueError(f"expected canonical Kanban task identity: {task}")
    no_symlink_components(task, workspace)
    with admission(workspace) as root_fd:
        canonical = workspace.resolve(strict=True)
        scratch = canonical / WORKSPACE_SCRATCH_DIR / task.parent.name[:5] / task.name[:5]
        no_symlink_components(scratch, canonical)
        if scratch not in getattr(_local, "kanban", {}):
            scratch.mkdir(mode=0o700, parents=True, exist_ok=True)
        no_symlink_components(scratch, canonical)
        with directory_writer(scratch, KANBAN, wait=wait):
            verify_admission(workspace, root_fd)
            verify_admission(canonical, root_fd)
            yield


@contextmanager
def git_mutation(common, *, anchor, wait=0.0):
    common = Path(common)
    before = os.stat(anchor)
    parent = os.open(common, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fd = _open_lock(parent)
        try:
            if not _safe(os.fstat(fd)):
                raise GitMutationUnsafe("unsafe-lock")
            _flock(fd, MUTATION, wait, time.monotonic() + wait)
            try:
                named = os.stat(LOCK_NAME, dir_fd=parent, follow_symlinks=False)
            except FileNotFoundError as error:
                raise GitMutationUnsafe("replaced") from error
            current = os.fstat(fd)
            if (not _safe(current) or _identity(current) != _identity(named)
                    or _identity(before) != _identity(os.stat(anchor))
                    or _identity(os.stat(common)) != _identity(os.fstat(parent))):
                raise GitMutationUnsafe("replaced")
            outer = getattr(_local, "git", False)
            _local.git = True
            try:
                yield fd
            finally:
                _local.git = outer
        finally:
            os.close(fd)
    finally:
        os.close(parent)


@contextmanager
def index_writer(workspace, index, *, task=None, purpose="unspecified"):
    import managed_tools
    index = Path(index)
    lock = index.with_name(index.name + ".lock")
    with managed_tools.helper_index_interval(workspace, index, task=task, purpose=purpose) as interval:
        try:
            fd = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        except FileExistsError as error:
            interval.release = "not-acquired"
            raise GitMutationBusy(INDEX, 0.0) from error
        except OSError:
            interval.release = "not-acquired"
            raise
        identity = os.fstat(fd)
        interval.acquired(identity)
        try:
            yield lock, fd
        finally:
            os.close(fd)
            try:
                current = lock.lstat()
                if _identity(current) == _identity(identity):
                    lock.unlink()
                    interval.release = "unlinked"
                else:
                    interval.release = "replaced"
            except FileNotFoundError:
                interval.release = "missing"
