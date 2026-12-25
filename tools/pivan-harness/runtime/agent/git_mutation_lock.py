from contextlib import contextmanager, nullcontext
import errno
import fcntl
import os
from pathlib import Path
import stat
import threading
import time

COMMAND = 5.0
BACKGROUND = 0.0
GIT_MUTATION_WAIT = 10.0
KANBAN = "Kanban"
TASK = "Task folder"
CHECKLIST = "Checklist"
CREATOR_NAME = "Creator name"
RESERVATION = "Task ID reservation"
SEQUENCE = "Publication receipt sequence"
READY = "Ready request"
MODEL_CLIENT = "Model discovery client"
_local = threading.local()

LOCK_NAME = "pivan-creation-mutation.lock"
MUTATION = "git-mutation"
INDEX = "git-index"
POLL_SECONDS = 0.02
GIT_MUTATION_RETRY = "Run the same command again shortly."
BUSY = {
    CREATOR_NAME: "Creator name is being updated; retry if the new slug is still needed.",
    RESERVATION: "Task ID reservation is busy; no ID reserved. Recheck the epic before retrying.",
    SEQUENCE: "Publication receipt sequence is busy.",
    READY: "Ready request writer is busy; inspect the originating session before recovery.",
    MODEL_CLIENT: "Model discovery is already in progress in this session.",
    MUTATION: "Another Pivan Git operation is running. Nothing was changed. " + GIT_MUTATION_RETRY,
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


def _create_lock_file(directory, name, flags, mode):
    return os.open(name, flags | os.O_CREAT | os.O_EXCL, mode, dir_fd=directory)


def open_lock_file(directory, name, access, mode=0o600):
    flags = access | os.O_NOFOLLOW | os.O_NONBLOCK
    try:
        return _create_lock_file(directory, name, flags, mode)
    except FileExistsError:
        return os.open(name, flags, dir_fd=directory)


def _open_lock(parent):
    try:
        return open_lock_file(parent, LOCK_NAME, os.O_WRONLY)
    except OSError as error:
        if error.errno in (errno.ELOOP, errno.ENXIO, errno.EISDIR, errno.EMLINK):
            raise GitMutationUnsafe("unsafe-lock") from error
        raise


def _poll(fd, operation, deadline, busy):
    while True:
        try:
            fcntl.flock(fd, operation | fcntl.LOCK_NB)
            return
        except BlockingIOError as exc:
            if exc.errno not in (errno.EAGAIN, errno.EWOULDBLOCK):
                raise
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise busy() from None
            time.sleep(min(POLL_SECONDS, remaining))


def _flock(fd, resource, wait, deadline):
    error = GitMutationBusy if resource == MUTATION else WriterBusy
    _poll(fd, fcntl.LOCK_EX, deadline, lambda: error(resource, wait))


def hold(fd, *, busy, shared=False):
    _poll(fd, fcntl.LOCK_SH if shared else fcntl.LOCK_EX, time.monotonic(), busy)


@contextmanager
def exclusive_lease(path, *, busy):
    with _verified_file(Path(path), os.O_WRONLY | os.O_CREAT) as (fd, verify):
        try:
            hold(fd, busy=busy)
        finally:
            verify()
        yield verify


def _check_target(path, fd, before):
    current = path.lstat()
    if (path.resolve(strict=True) != path or _identity(current) != before
            or _identity(os.fstat(fd)) != before):
        raise ValueError(f"Writer target identity changed (replaced or noncanonical): {path}")


@contextmanager
def _writer(fd, resource, wait, verify, *, wait_under_git=False):
    if wait not in (COMMAND, BACKGROUND):
        raise ValueError("Unknown task writer wait policy")
    if getattr(_local, "git", False) and not wait_under_git:
        wait = BACKGROUND
    outer = getattr(_local, "deadline", None)
    deadline = time.monotonic() + wait
    if outer is not None:
        deadline = min(deadline, outer)
    verify()
    try:
        _flock(fd, resource, wait, deadline)
    finally:
        verify()
    _local.deadline = deadline
    try:
        yield verify
    finally:
        _local.deadline = outer


@contextmanager
def _task_lock(path, fd, before, resource, wait):
    with _writer(fd, resource, wait, lambda: _check_target(path, fd, before)):
        yield before


class UnsafeLock(ValueError):
    pass


def _open_verified_target(directory, name, flags, mode):
    flags |= os.O_NOFOLLOW | os.O_NONBLOCK
    try:
        initial = os.stat(name, dir_fd=directory, follow_symlinks=False)
    except FileNotFoundError:
        if not flags & os.O_CREAT:
            raise
        try:
            fd = _create_lock_file(directory, name, flags, mode)
        except (FileExistsError, FileNotFoundError):
            initial = os.stat(name, dir_fd=directory, follow_symlinks=False)
        else:
            return fd, None
    if not stat.S_ISREG(initial.st_mode) or initial.st_nlink != 1:
        raise UnsafeLock("Unsafe lock target")
    return os.open(name, flags & ~os.O_CREAT, dir_fd=directory), initial


@contextmanager
def _verified_file(path, flags, mode=0o600):
    parent = path.parent
    directory_id = _identity(parent.lstat())
    if parent.resolve(strict=True) != parent:
        raise UnsafeLock("Noncanonical lock directory")
    directory = os.open(parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        if _identity(os.fstat(directory)) != directory_id:
            raise UnsafeLock("Lock directory replaced")
        fd, initial = _open_verified_target(directory, path.name, flags, mode)
        try:
            original = _identity(initial or os.fstat(fd))

            def verify():
                current = os.fstat(fd)
                if (not stat.S_ISREG(current.st_mode) or current.st_nlink != 1
                        or _identity(current) != original or _identity(path.lstat()) != original
                        or parent.resolve(strict=True) != parent or _identity(parent.lstat()) != directory_id):
                    raise UnsafeLock("Lock target replaced or unsafe")

            verify()
            yield fd, verify
        finally:
            os.close(fd)
    finally:
        os.close(directory)


@contextmanager
def file_writer(path, resource, *, wait, mode=0o666, wait_under_git=False):
    with _verified_file(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, mode) as (fd, verify):
        with _writer(fd, resource, wait, verify, wait_under_git=wait_under_git):
            yield verify


@contextmanager
def immediate_lease(path, resource):
    with _verified_file(path, os.O_RDONLY) as (fd, verify):
        try:
            _flock(fd, resource, BACKGROUND, time.monotonic())
        except WriterBusy:
            acquired = False
        else:
            acquired = True
        verify()
        yield acquired


@contextmanager
def lease_probe(path):
    with _verified_file(path, os.O_RDONLY) as (fd, verify):
        def exclusive_owner():
            verify()
            try:
                fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                if exc.errno not in (errno.EAGAIN, errno.EWOULDBLOCK):
                    raise
                return True
            else:
                fcntl.flock(fd, fcntl.LOCK_UN)
                return False
            finally:
                verify()

        yield fd, exclusive_owner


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
def _created_folder(folder, *, keep):
    try:
        folder.mkdir(mode=0o700, parents=True)
    except FileExistsError:
        created = False
    else:
        created = True

    def remove():
        if created and not keep:
            try:
                folder.rmdir()
            except OSError:
                pass

    yield remove


@contextmanager
def kanban_writer(task, *, wait, keep_folder=True):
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
        held = scratch in getattr(_local, "kanban", {})
        with nullcontext(lambda: None) if held else _created_folder(scratch, keep=keep_folder) as remove:
            no_symlink_components(scratch, canonical)
            with directory_writer(scratch, KANBAN, wait=wait):
                verify_admission(workspace, root_fd)
                verify_admission(canonical, root_fd)
                try:
                    yield
                finally:
                    remove()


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
