"""Finite, positively allocated scratch categories; never classify existing data.

Registration is outside expiring roots. Like worktree ownership receipts this is
same-user filesystem provenance, not authentication against a malicious owner.
"""
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import stat
import time
import uuid

from task_resource_fence import DIRECTORY_FLAGS, admission, state_directory, verify_admission
from task_scratch import no_symlink_components, task_scratch_path, task_workspace
import task_retention_identity as identities

CATEGORIES = ("evidence", "disposable")
FIELDS = ("workspace", "task", "root", "target", "tmp", "epic")
CONTENTION_SECONDS = 5.0
CONTENTION_INTERVAL = 0.05


@contextmanager
def scratch_lease(task, workspace, *, operation, wait=True):
    """Short task-root transaction, not a runtime-use or retention-age veto.

    Lock order is shared workspace then exclusive task inode. Cleanup may already
    own maintenance single-flight; allocators never acquire it. Both categories
    share this domain because cleanup can remove their whole canonical root.
    """
    task = Path(task)
    task_workspace(task, workspace)
    resource = task_scratch_path(task, workspace)
    with admission(workspace):
        fd = os.open(task, DIRECTORY_FLAGS)
        started = time.monotonic()
        budget = CONTENTION_SECONDS if wait else 0.0
        try:
            while True:
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError as exc:
                    elapsed = time.monotonic() - started
                    if elapsed >= budget:
                        raise ValueError(f"scratch {operation} busy: resource {str(resource)[:512]}; "
                                         f"elapsed {elapsed:.3f}s / budget {budget:.3f}s; holder unknown") from exc
                    time.sleep(min(CONTENTION_INTERVAL, budget - elapsed))
            no_symlink_components(task, workspace)
            verify_admission(task, fd)
            yield
        finally:
            os.close(fd)


def paths(task, category, workspace=None):
    if category not in CATEGORIES:
        raise ValueError("unknown scratch category; expected evidence or disposable")
    task = Path(os.path.abspath(task))
    workspace = task_workspace(task, workspace)
    root = task_scratch_path(task, workspace)
    return dict(workspace=workspace, task=task, root=root, target=root / category,
                tmp=workspace / "tmp", epic=root.parent)


def private_directory(path, *, container=False):
    info = path.lstat()
    if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid()
            or info.st_mode & (0o022 if container else 0o077)):
        raise ValueError("scratch category requires an owner-private physical directory")
    return info


def receipt_name(task, category):
    return f"scratch-category-{task.parent.name[:5]}-{task.name[:5]}-{category}.json"


def read_receipt(fd, name):
    handle = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
    with os.fdopen(handle, "rb") as stream:
        info = os.fstat(stream.fileno())
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or info.st_mode & 0o077 or info.st_nlink != 1 or info.st_size > 16384):
            raise ValueError("unsafe category registration; preserve")
        raw = stream.read(16385)
        if len(raw) > 16384:
            raise ValueError("oversized category registration; preserve")
        return json.loads(raw)


def check_receipt(data, selected, category, *, target=True):
    if (not isinstance(data, dict) or set(data) != {"version", "category", "exclusive", "paths", "identities", "marker"}
            or type(data["version"]) is not int or data["version"] != 1
            or data["category"] != category or data["exclusive"] is not True
            or data["paths"] != {key: str(value) for key, value in selected.items()}
            or not isinstance(data["identities"], dict) or set(data["identities"]) != set(FIELDS)
            or not isinstance(data["marker"], dict) or set(data["marker"]) != {"name", "identity"}
            or not isinstance(data["marker"]["name"], str)
            or len(data["marker"]["name"]) != 64
            or any(char not in "0123456789abcdef" for char in data["marker"]["name"])):
        raise ValueError("invalid/foreign category registration; preserve unclassified data")
    for key, path in selected.items():
        identities.normalized(data["identities"][key])
        if (target or key in ("workspace", "task")) and not identities.matches(data["identities"][key], path):
            raise ValueError("category registration identity changed; preserve")
    identities.normalized(data["marker"]["identity"])


def check_marker_content(category, content):
    # Only genuine disposable allocations ever supported this historical token.
    # Content is metadata, not allocation proof or a retention override.
    if content != b"" and not (category == "disposable" and content == b"preserve-recovery-v1\n"):
        raise ValueError("category marker content changed; preserve unclassified data")


def verify(task, category, workspace=None, *, allow_preserved=False):
    """Read-only proof; allow_preserved is an inert legacy keyword.

    A name, mtime or historical marker alone never shortens retention.
    """
    selected = paths(task, category, workspace)
    root, target = selected["root"], selected["target"]
    no_symlink_components(target, selected["workspace"])
    root_info, info = private_directory(root, container=True), private_directory(target)
    if info.st_dev != root_info.st_dev:
        raise ValueError("category mount/device boundary; preserve")
    with state_directory(selected["workspace"]) as fd:
        data = read_receipt(fd, receipt_name(selected["task"], category))
    check_receipt(data, selected, category)
    marker = target / (".pivan-category-" + data["marker"]["name"])
    handle = os.open(marker, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(handle)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or info.st_nlink != 1 or info.st_mode & 0o077 or info.st_size > 64
                or not identities.descriptor_matches(data["marker"]["identity"], handle)):
            raise ValueError("category exclusive allocation marker changed; preserve")
        content = os.read(handle, 65)
        check_marker_content(category, content)
    finally:
        os.close(handle)
    return data


def resolve(task, category, workspace=None, *, create=False):
    selected = paths(task, category, workspace)
    target, root = selected["target"], selected["root"]
    if not create:
        if os.path.lexists(target):
            verify(task, category, selected["workspace"])
        return target
    # Never upgrade an old named directory, including crashed partial publication.
    # Acquire before root creation/proof so cleanup cannot remove a transaction's
    # ancestors. No maintenance lock is needed for independent receipt names.
    with scratch_lease(selected["task"], selected["workspace"], operation="allocation/reuse"):
        task_scratch_path(selected["task"], selected["workspace"], create=True)
        private_directory(root, container=True)
        return _allocate(selected, category)


def _allocate(selected, category):
    """Allocate or verify under the caller's task lease, after root validation."""
    task, target = selected["task"], selected["target"]
    with state_directory(selected["workspace"], create=True) as fd:
        no_symlink_components(target, selected["workspace"])
        if os.path.lexists(target):
            verify(task, category, selected["workspace"])
            return target
        name = receipt_name(selected["task"], category)
        try:
            old = read_receipt(fd, name)
        except FileNotFoundError:
            old = None
        if old is not None:
            # Reallocation after disposal needs a genuine new exclusive mkdir;
            # stale/foreign scope cannot be silently overwritten.
            check_receipt(old, selected, category, target=False)
        with pinned_root(selected) as root_fd:
            os.mkdir(category, 0o700, dir_fd=root_fd)
            # Any later failure leaves unclassified data: never rollback-delete
            # or acquire shorter permission for a race-winning replacement.
            category_fd = os.open(category, DIRECTORY_FLAGS, dir_fd=root_fd)
            try:
                marker = uuid.uuid4().hex + uuid.uuid4().hex
                marker_fd = os.open(".pivan-category-" + marker, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=category_fd)
                try:
                    marker_identity = identities.descriptor(marker_fd)
                finally:
                    os.close(marker_fd)
                data = {"version": 1, "category": category, "exclusive": True,
                        "paths": {key: str(value) for key, value in selected.items()},
                        "identities": {key: identities.current(value) for key, value in selected.items()},
                        "marker": {"name": marker, "identity": marker_identity}}
                if not identities.descriptor_matches(data["identities"]["target"], category_fd):
                    raise ValueError("category replaced during allocation; preserve")
                temporary = ".scratch-category-" + uuid.uuid4().hex
                handle = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=fd)
                with os.fdopen(handle, "w") as stream:
                    json.dump(data, stream, sort_keys=True)
                    stream.flush()
                    os.fsync(stream.fileno())
                os.replace(temporary, name, src_dir_fd=fd, dst_dir_fd=fd)
                os.fsync(fd)
            finally:
                os.close(category_fd)
        verify(task, category, selected["workspace"])
        return target


def preserve(task, workspace=None):
    """Retired compatibility entry point: refusal has no filesystem effects."""
    raise ValueError("whole-allocation recovery holds are retired; explicitly preserve necessary "
                     "failure/reproduction data in evidence with its purpose before closure; "
                     "no data was preserved by this call")


@contextmanager
def pinned_root(selected):
    descriptors = []
    try:
        fd = os.open(selected["workspace"], DIRECTORY_FLAGS)
        descriptors.append(fd)
        device = os.fstat(fd).st_dev
        for name in selected["root"].relative_to(selected["workspace"]).parts:
            fd = os.open(name, DIRECTORY_FLAGS, dir_fd=fd)
            descriptors.append(fd)
            if os.fstat(fd).st_dev != device:
                raise ValueError("scratch ancestor mount/device boundary")
        if not identities.descriptor_matches(identities.current(selected["root"]), fd):
            raise ValueError("scratch root changed during category allocation")
        yield fd
    finally:
        for fd in reversed(descriptors):
            os.close(fd)
