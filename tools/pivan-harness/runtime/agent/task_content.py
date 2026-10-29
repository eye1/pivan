"""Task-local Git durability and explicit local commit; never automatic sync.

The real index lock excludes ordinary concurrent Git writers. Task admission and
fresh snapshots fence cooperating task writers and detect editor races; they do
not make arbitrary external editors/hooks transactional.
"""
from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
import errno
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile

# Direct app dispatch and copied runtime layouts need the same packaged owner.
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import managed_tools
import task_completion
import workspace_effects
from task_scratch import task_workspace


class ContentError(ValueError):
    pass


def git(workspace, *args, index=None):
    env = dict(os.environ, GIT_OPTIONAL_LOCKS="0", GIT_LITERAL_PATHSPECS="1")
    if index is not None:
        env["GIT_INDEX_FILE"] = str(index)
    env = managed_tools.helper_git_environment(env, private_index=index is not None)
    try:
        result = workspace_effects.run(
            ["git", "-C", str(workspace), "-c", "status.renames=true",
             "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", *args],
            env=env, capture_output=True, timeout=120,
            read_only=workspace_effects.read_only_git(["git", *args]),
        )
    except subprocess.TimeoutExpired as error:
        raise ContentError(f"Git {args[0]} timed out; inspect HEAD/index before retrying an uncertain effect.") from error
    if result.returncode:
        # Git/hook diagnostics may contain arbitrary text; escape and bound them.
        detail = (result.stderr or result.stdout).decode("utf-8", "replace")
        raise ContentError(f"Git {args[0]} refused: {json.dumps(detail[:800], ensure_ascii=True)}")
    return result.stdout


def repository(workspace):
    for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR",
                "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"):
        if os.environ.get(key):
            raise ContentError(f"Unset {key}; task content must use the selected workspace repository.")
    if (workspace / ".git").is_symlink():
        raise ContentError("Symlinked workspace Git metadata is unsafe.")
    if Path(os.fsdecode(git(workspace, "rev-parse", "--show-toplevel")).strip()).resolve() != workspace:
        raise ContentError("Selected workspace must be the exact Git repository root.")
    if git(workspace, "symbolic-ref", "--quiet", "HEAD").strip() != b"refs/heads/main":
        raise ContentError("Task-content operations require the workspace on main, not a wrong/detached branch.")
    git(workspace, "rev-parse", "--verify", "HEAD^{commit}")
    directory = Path(os.fsdecode(git(workspace, "rev-parse", "--absolute-git-dir")).strip())
    for name in ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer", "BISECT_LOG"):
        if os.path.lexists(directory / name):
            raise ContentError(f"Active Git operation ({name}); resolve it before task-content commit/close.")
    if git(workspace, "ls-files", "--unmerged", "-z"):
        raise ContentError("Unmerged Git index; resolve conflicts before task-content commit/close.")
    return directory / "index"


@contextmanager
def index_lock(workspace, *, task=None, purpose="unspecified"):
    with workspace_effects.effect(workspace), _index_lock(workspace, task=task, purpose=purpose) as held:
        yield held


@contextmanager
def _index_lock(workspace, *, task=None, purpose="unspecified"):
    index = repository(workspace)
    lock = index.with_name(index.name + ".lock")
    with managed_tools.helper_index_interval(workspace, index, task=task, purpose=purpose) as interval:
        try:
            fd = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        except FileExistsError as error:
            interval.release = "not-acquired"
            raise ContentError("Git index writer is busy; reconcile the current operation, never remove its lock.") from error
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


def read_index(index):
    try:
        fd = os.open(index, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "rb") as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise ContentError("Unsafe nonregular Git index.")
        return stream.read()


def file_identity(info):
    return (info.st_dev, info.st_ino, info.st_mode, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def content_snapshot(task):
    """Descriptor-relative no-follow inventory, including ignored/empty entries."""
    rows = []

    def visit(parent, name, relative):
        info = os.stat(name, dir_fd=parent, follow_symlinks=False)
        identity = file_identity(info)
        if name == ".git":
            raise ContentError("Nested Git metadata is unsafe inside task content.")
        if relative == "content" and not stat.S_ISDIR(info.st_mode):
            raise ContentError("Task content root must be a regular directory, not a file/symlink.")
        if stat.S_ISDIR(info.st_mode):
            fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
            try:
                if file_identity(os.fstat(fd)) != identity:
                    raise ContentError("Task content changed while inspecting.")
                rows.append((relative, identity, None))
                for child in sorted(os.listdir(fd)):
                    visit(fd, child, relative + "/" + child)
                if file_identity(os.fstat(fd)) != identity:
                    raise ContentError("Task content changed while inspecting.")
            finally:
                os.close(fd)
        elif stat.S_ISREG(info.st_mode):
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
            with os.fdopen(fd, "rb") as stream:
                if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode) or file_identity(os.fstat(stream.fileno())) != identity:
                    raise ContentError("Task content changed while inspecting.")
                digest = hashlib.sha256()
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(chunk)
                if file_identity(os.fstat(stream.fileno())) != identity:
                    raise ContentError("Task content changed while inspecting.")
            rows.append((relative, identity, digest.hexdigest()))
        else:
            raise ContentError(f"Unsafe symlink/nonregular task content: {json.dumps(relative, ensure_ascii=True)}")

    fd = os.open(task, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        try:
            os.stat("content", dir_fd=fd, follow_symlinks=False)
        except FileNotFoundError:
            return ()
        visit(fd, "content", "content")
    finally:
        os.close(fd)
    return tuple(rows)


def entries(raw):
    values = raw.split(b"\0")
    offset = 0
    while offset < len(values) and values[offset]:
        record = values[offset]
        offset += 1
        code, path = record[:2], os.fsdecode(record[3:])
        previous = None
        if b"R" in code or b"C" in code:
            previous = os.fsdecode(values[offset])
            offset += 1
        yield code, path, previous


@dataclass(frozen=True)
class Inspection:
    head: bytes
    index: bytes | None
    content: tuple
    dirty: tuple[str, ...]
    excluded: tuple[str, ...]


def file_blob(workspace, relative):
    """Hash a Git path through ordinary clean filters, without following aliases."""
    descriptors = [os.open(workspace, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)]
    try:
        parts = Path(relative).parts
        for part in parts[:-1]:
            descriptors.append(os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=descriptors[-1]))
        fd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=descriptors[-1])
        with os.fdopen(fd, "rb") as stream:
            if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
                return None
            try:
                result = workspace_effects.run(
                    ["git", "-C", str(workspace), "hash-object", "--path=" + relative, "--stdin"],
                    stdin=stream, capture_output=True, timeout=120, read_only=True,
                )
            except subprocess.TimeoutExpired as error:
                raise ContentError("Task-content byte inspection timed out; no durability claim is possible.") from error
            if result.returncode:
                raise ContentError("Could not hash task-content bytes or a cross-boundary move candidate.")
            return result.stdout.strip()
    finally:
        for fd in reversed(descriptors):
            os.close(fd)


def reject_unstaged_moves(workspace, records, owns):
    # Git status does not pair untracked destinations with unstaged deletions.
    # An exact blob match across the boundary is conservatively treated as a
    # move (copy+delete is indistinguishable); unrelated ordinary dirt stays free.
    candidates = [path for code, path, _ in records if code == b"??"]
    deleted = []
    for code, path, _ in records:
        if b"D" not in code or not any(owns(path) != owns(candidate) for candidate in candidates):
            continue
        entry = git(workspace, "ls-tree", "-z", "HEAD", "--", path)
        if entry:
            deleted.append((path, entry.split(b"\t", 1)[0].split()[2]))
    for candidate in candidates:
        opposite = [(path, blob) for path, blob in deleted if owns(path) != owns(candidate)]
        if not opposite:
            continue
        try:
            blob = file_blob(workspace, candidate)
        except OSError as error:
            # Git-listed unrelated symlinks are not regular move candidates.
            # Missing/unreadable changed inputs remain a real inspection error.
            if error.errno in (errno.ELOOP, errno.ENOTDIR):
                continue
            raise
        for source, previous in opposite:
            if blob == previous:
                raise ContentError("Rename crosses task-content ownership: " + describe((source, candidate))
                                   + "; reconcile the unstaged move explicitly outside this action.")


def inspect(task, workspace, index):
    task_workspace(task, workspace)
    selected = os.environ.get("PIVAN_WORKSPACE_ROOT")
    if selected and Path(selected).resolve() != workspace:
        raise ContentError("Task is outside the selected workspace.")
    repository(workspace)
    prefix = (task / "content").relative_to(workspace).as_posix()
    owns = lambda value: value == prefix or value.startswith(prefix + "/")
    head, original_index = git(workspace, "rev-parse", "HEAD").strip(), read_index(index)
    before = content_snapshot(task)
    dirty, excluded = set(), set()
    # Global rename evidence must include both sides of the ownership boundary,
    # but recursively enumerating unrelated ignored scratch is unnecessary. Keep
    # global tracked/untracked candidates and scope ignored inventory to content.
    # Do not replace the global query with a pathspec: that can hide move peers.
    status = git(workspace, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=no")
    # No working content files means no ignored files to inventory. Global
    # tracked evidence still includes deletions when the content root is gone.
    owned = (git(workspace, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored", "--", prefix)
             if any(digest is not None for _, _, digest in before) else b"")
    records = list(dict.fromkeys((*entries(status), *entries(owned))))
    reject_unstaged_moves(workspace, records, owns)
    for code, path, previous in records:
        if previous and owns(path) != owns(previous):
            raise ContentError("Rename crosses task-content ownership: " + describe((previous, path))
                               + "; reconcile the move explicitly outside this action.")
        if owns(path):
            relative = "content" + path[len(prefix):]
            (excluded if code == b"!!" else dirty).add(relative)
    # Hidden working-tree changes must never look durable. Do not mutate these
    # index flags automatically, even if set by an external Git client.
    flags = git(workspace, "ls-files", "-v", "-z", "--", prefix)
    if any(row and (row[:1].islower() or row[:1] == b"S") for row in flags.split(b"\0")):
        raise ContentError("Task content has assume-unchanged/skip-worktree index flags; reconcile them explicitly before commit/close.")
    # Gitlinks and tracked symlinks cannot stand in for durable regular content.
    tracked = git(workspace, "ls-files", "--stage", "-z", "--", prefix)
    for record in tracked.split(b"\0"):
        if not record:
            continue
        fields, raw_path = record.split(b"\t", 1)
        mode, blob, _ = fields.split()
        if mode in (b"120000", b"160000"):
            raise ContentError("Tracked symlink/submodule is unsafe inside task content.")
        relative = os.fsdecode(raw_path)
        try:
            actual = file_blob(workspace, relative)
        except FileNotFoundError:
            actual = None
        # Do not trust stat-cache equality as byte durability (an editor can
        # preserve size/mtime). Hash through ordinary Git clean filters.
        if actual != blob:
            dirty.add("content" + relative[len(prefix):])
    if before != content_snapshot(task) or head != git(workspace, "rev-parse", "HEAD").strip() or original_index != read_index(index):
        raise ContentError("Task content, HEAD or index changed during inspection; retry after writers settle.")
    return Inspection(head, original_index, before,
                      tuple(sorted(dirty)), tuple(sorted(excluded)))


def describe(paths):
    return ", ".join(json.dumps(path[:180], ensure_ascii=True) for path in paths[:10]) + (" ..." if len(paths) > 10 else "")


def require_clean(view, task):
    if view.dirty or view.excluded:
        details = []
        if view.dirty:
            details.append("uncommitted: " + describe(view.dirty))
        if view.excluded:
            details.append("ignored/untracked (not durable): " + describe(view.excluded)
                           + "; explicitly correct the exclusion or relocate retained outputs to artifacts/ with tracked provenance")
        raise ContentError("Task content prevents close; " + "; ".join(details)
                           + ". Run pivan-harness task-content commit " + json.dumps(str(task)) + "; close never commits or pushes.")


def recheck(task, workspace, index, expected):
    if read_index(index) != expected.index or inspect(task, workspace, index) != expected:
        raise ContentError("Content, HEAD or index changed during the operation; reconcile before another explicit attempt.")


def commit(task, workspace):
    with task_completion.task_writer(task, workspace) as (before, identity), index_lock(workspace, task=task, purpose="content-commit") as (index, lock, fd):
        if before[".lock"] is not None:
            owner = json.loads(before[".lock"]).get("owner")
            actor = os.fsdecode(git(workspace, "config", "user.name")).strip()
            if not owner or owner != actor:
                raise ContentError("Task lock has a foreign/invalid owner; reconcile ownership before committing content.")
        view = inspect(task, workspace, index)
        if view.excluded:
            raise ContentError("Ignored/untracked content cannot be committed: " + describe(view.excluded)
                               + "; correct the exclusion explicitly or relocate it to artifacts/ with tracked provenance; no force-add.")
        if not view.dirty:
            return None
        prefix = (task / "content").relative_to(workspace).as_posix()
        # Keep both temporary indexes on the Git filesystem. The real index stays
        # untouched through hooks/failure. No reset/stash of working bytes occurs.
        with tempfile.TemporaryDirectory(prefix="task-content-", dir=index.parent) as temporary:
            private = Path(temporary) / "commit-index"
            reconciled = Path(temporary) / "reconciled-index"
            git(workspace, "read-tree", view.head.decode(), index=private)
            git(workspace, "add", "-A", "--", prefix, index=private)
            recheck(task, workspace, index, view)
            tree = git(workspace, "write-tree", index=private).strip()
            no_commit = tree == git(workspace, "rev-parse", "HEAD^{tree}").strip()
            if view.index is not None:
                reconciled.write_bytes(view.index)
            else:
                git(workspace, "read-tree", view.head.decode(), index=reconciled)
            task_completion.unchanged(task, before, identity=identity)
            recheck(task, workspace, index, view)
            try:
                if not no_commit:
                    git(workspace, "commit", "-m", f"Retain {task.parent.name[:5]}/{task.name[:5]} task content", index=private)
            except (OSError, ValueError) as error:
                actual = git(workspace, "rev-parse", "HEAD").strip()
                if actual != view.head:
                    raise ContentError(f"Local HEAD changed to {actual.decode()} during refused/uncertain commit; original index retained. Inspect before retrying: {error}") from error
                raise
            head = git(workspace, "rev-parse", "HEAD").strip()
            # The commit may already exist when a later check fails: report the
            # actual SHA, never roll back HEAD or blindly replay the commit.
            try:
                expected_parent = head if no_commit else git(workspace, "rev-parse", "HEAD^").strip()
                if expected_parent != view.head:
                    raise ContentError("HEAD parent changed")
                changed = git(workspace, "diff", "--name-only", "-z", view.head.decode(), head.decode()).split(b"\0")
                if any(not os.fsdecode(p).startswith(prefix + "/") for p in changed if p):
                    raise ContentError("A Git hook included paths outside task content")
                if read_index(index) != view.index or content_snapshot(task) != view.content:
                    raise ContentError("Content or original index changed through commit/hooks")
                git(workspace, "reset", "--quiet", "HEAD", "--", prefix, index=reconciled)
                data = reconciled.read_bytes()
                if index.exists():
                    os.fchmod(fd, stat.S_IMODE(index.stat().st_mode))
                with os.fdopen(os.dup(fd), "wb") as stream:
                    stream.write(data)
                    stream.flush()
                    os.fsync(stream.fileno())
                current, held = lock.lstat(), os.fstat(fd)
                if (current.st_dev, current.st_ino) != (held.st_dev, held.st_ino) or read_index(index) != view.index:
                    raise ContentError("Index lock/bytes changed before reconciliation")
                os.replace(lock, index)
                managed_tools.helper_index_replaced()
                directory = os.open(index.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
                try:
                    os.fsync(directory)
                finally:
                    os.close(directory)
            except (OSError, ValueError) as error:
                raise ContentError(f"Local HEAD {head.decode()} ({'no new commit' if no_commit else 'commit persisted'}); original index reconciliation incomplete: {error}. Inspect HEAD/index before another action; no rollback or push occurred.") from error
            return None if no_commit else head.decode()
