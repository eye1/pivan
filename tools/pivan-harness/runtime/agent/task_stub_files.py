from __future__ import annotations

from contextlib import ExitStack, contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import sys
import tempfile
import time
from typing import Any
import uuid

from atomic_write import write_atomic
from git_mutation_lock import COMMAND, RESERVATION, SEQUENCE, UnsafeLock, WriterBusy, file_writer, lease_probe
from task_ids import TASK_DIR_RE
from task_scratch import WORKSPACE_SCRATCH_DIR, no_symlink_components
from task_stub_rules import ReservationError, StubError, index_rows_by_id


def workspace_root() -> Path:
    return Path(os.environ.get("PIVAN_WORKSPACE_ROOT", Path.cwd())).resolve()


def runtime_root() -> Path:
    return Path(os.environ.get("PIVAN_HARNESS_RUNTIME_ROOT", Path(__file__).resolve().parents[1])).resolve()


def environment_value(key: str) -> str:
    return os.environ.get(key, "")


def emit_warning(message: str) -> None:
    print(message, file=sys.stderr)


def new_attempt_id() -> str:
    return uuid.uuid4().hex


@contextmanager
def publication_channel(channel):
    previous = os.environ.get("PIVAN_TASK_CREATED_CHANNEL")
    try:
        if channel is None:
            os.environ.pop("PIVAN_TASK_CREATED_CHANNEL", None)
        else:
            os.environ["PIVAN_TASK_CREATED_CHANNEL"] = str(channel)
        yield
    finally:
        if previous is None:
            os.environ.pop("PIVAN_TASK_CREATED_CHANNEL", None)
        else:
            os.environ["PIVAN_TASK_CREATED_CHANNEL"] = previous


@contextmanager
def reservation_lock(epic: Path, workspace: Path):
    unsafe = "Task ID reservation target unavailable or unsafe; inspect the epic and any retained attempt before retrying."
    with ExitStack() as stack:
        try:
            original = directory_identity(epic)
            lock_path = lock_path_for(epic, workspace)
            verify = stack.enter_context(file_writer(lock_path, RESERVATION, wait=COMMAND))
        except WriterBusy as error:
            raise ReservationError(str(error)) from error
        except (OSError, ValueError) as error:
            raise ReservationError(unsafe) from error

        def check():
            try:
                verify()
                if canonical_path(epic) != epic or directory_identity(epic) != original:
                    raise UnsafeLock("Epic directory replaced")
            except (OSError, UnsafeLock) as error:
                raise ReservationError(unsafe) from error

        check()
        yield check


def lock_path_for(epic_dir: Path, workspace: Path) -> Path:
    lock_root = workspace / WORKSPACE_SCRATCH_DIR / "task-id-reservation-locks"
    no_symlink_components(lock_root, workspace)
    lock_root.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(str(epic_dir).encode("utf-8")).hexdigest()[:24]
    return lock_root / f"{epic_dir.name}-{digest}.lock"


def task_dirs_by_id(epic_dir: Path) -> dict[str, list[Path]]:
    ids: dict[str, list[Path]] = {}
    for path in sorted(epic_dir.iterdir()):
        if not path.is_dir():
            continue
        match = TASK_DIR_RE.match(path.name)
        if match:
            ids.setdefault(match.group(1), []).append(path)
    return ids


def read_index_rows(index: Path) -> dict[str, list[int]]:
    return index_rows_by_id(index.read_text()) if index.is_file() else {}


def write_stub_files(task_state_dir: Path, contents: dict[str, str]) -> None:
    for name, text in contents.items():
        write_atomic(task_state_dir / name, text)


def relative_index_link(epic: Path, task_state_dir: Path) -> str:
    return os.path.relpath(epic / "INDEX.md", task_state_dir).replace(os.sep, "/")


def lock_exists(path: Path) -> bool:
    return os.path.lexists(path)


def discard_task_directory(path: Path) -> None:
    shutil.rmtree(path)


def canonical_path(path: Path) -> Path:
    return path.resolve()


def is_directory(path: Path) -> bool:
    return path.is_dir()


def create_task_directory(path: Path) -> None:
    path.mkdir()


def ensure_record_directory(path: Path) -> None:
    path.mkdir(mode=0o700, exist_ok=True)


def redirected(path: Path) -> bool:
    return path.is_symlink()


def record_exists(path: Path) -> bool:
    return path.exists()


def matching_records(directory: Path, pattern: str):
    return directory.glob(pattern)


def directory_identity(path: Path) -> tuple[int, int]:
    info = path.stat()
    return info.st_dev, info.st_ino


def prepared_artifact_available(path: Path) -> bool:
    return not path.is_symlink() and path.is_file() and path.stat().st_size <= 1024 * 1024


def read_prepared_checklist(task: Path) -> str:
    return (task / "checklist.md").read_text()


def initial_artifact_digests(task: Path) -> dict[str, str]:
    return {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(task.iterdir()) if p.is_file()}


def read_active_planner_history(session: Path) -> bytes:
    descriptor = os.open(session, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    with os.fdopen(descriptor, "rb") as history:
        info = os.fstat(history.fileno())
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= 32 * 1024 * 1024:
            raise ValueError("unavailable history")
        raw = history.read(info.st_size)
    if len(raw) != info.st_size or not raw.endswith(b"\n"):
        raise ValueError("incomplete history")
    return raw


@contextmanager
def require_active_origin(directory: Path, context: dict[str, Any]):
    with lease_probe(directory / "owner.lock") as (_, active):
        def check_binding():
            if (read_publication_json(directory / "planner-history.json") != context
                    or read_publication_json(directory / "context.json") != context or not active()):
                raise ValueError("inactive or changed history binding")

        check_binding()
        yield
        check_binding()


def created_at_timestamp() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def harness_python() -> str:
    return os.environ.get("PIVAN_HARNESS_PYTHON") or sys.executable


def read_publication_json(path: Path) -> dict[str, Any]:
    if not path.is_absolute() or path.is_symlink() or not path.is_file() or path.stat().st_size > 16384:
        raise StubError("invalid publication record path/type/size")
    with path.open() as handle:
        value = json.load(handle)
    if not isinstance(value, dict):
        raise StubError("invalid publication record")
    return value


def retain_publication_json(path: Path, value: dict[str, Any]) -> None:
    raw = json.dumps(value, sort_keys=True).encode()
    if len(raw) > 16384:
        raise StubError("publication record capacity exceeded")
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temporary:
        temporary.write(raw)
        temporary.flush()
        os.fsync(temporary.fileno())
        name = Path(temporary.name)
    try:
        os.link(name, path)
        descriptor = os.open(path.parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)
    finally:
        name.unlink()


def notify_task_created(workspace: Path, result: dict[str, Any], report) -> None:
    channel = os.environ.get("PIVAN_TASK_CREATED_CHANNEL")
    if not channel:
        return
    try:
        outbox = Path(channel)
        original = directory_identity(outbox)
        context = read_publication_json(outbox / "context.json")
        if context["schemaVersion"] != 1 or Path(context["workspaceRoot"]).resolve() != workspace:
            raise ValueError("invalid channel workspace/version")
        task = Path(result["task_dir"])
        task = (workspace / task).resolve()
        relative = task.relative_to(workspace).as_posix()
        counter = outbox / "sequence"
        with file_writer(outbox / "sequence.lock", SEQUENCE, wait=COMMAND, wait_under_git=True) as verify:
            def check():
                verify()
                if directory_identity(outbox) != original or read_publication_json(outbox / "context.json") != context:
                    raise UnsafeLock("Publication origin changed")
            check()
            if counter.is_symlink():
                raise ValueError("symlink receipt sequence")
            try:
                previous = counter.read_text()
            except FileNotFoundError:
                previous = ""
            sequence = int(previous or "0") + 1
            retained = list(outbox.glob("receipt-*.json"))
            for path in retained[:64]:
                try:
                    existing = json.loads(path.read_text())
                except FileNotFoundError:
                    continue
                if existing.get("eventId") == result["commit"]:
                    return
            if len(retained) >= 64:
                raise ValueError("receipt retention limit reached")
            receipt = {
                "schemaVersion": 1, "type": "task-created",
                "eventId": result["commit"], "origin": context["origin"],
                "workspaceRoot": str(workspace), "taskPath": relative,
                "taskId": result["task_id"], "commit": result["commit"],
                "sequence": sequence, "publishedAt": int(time.time()),
            }
            destination = outbox / f"receipt-{sequence:020d}.json"
            if os.path.lexists(destination):
                raise ValueError("Receipt sequence already occupied")
            write_atomic(counter, str(sequence), before_publish=check)
            write_atomic(destination, json.dumps(receipt, sort_keys=True), before_publish=check)
        report(f"task-created: retained {result['task_id']} {result['commit']}")
    except Exception as exc:
        reason = str(exc) if isinstance(exc, WriterBusy) else "Receipt unavailable or unsafe."
        report(f"task-created: notification failed after successful push ({type(exc).__name__}); "
               f"task={result['task_id']} commit={result['commit']}. {reason} Already published; "
               "inspect the originating session and Kanban. Do not reserve or publish again.")
