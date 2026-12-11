from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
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
from task_ids import TASK_DIR_RE
from task_scratch import WORKSPACE_SCRATCH_DIR
from task_stub_rules import StubError, index_rows_by_id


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
def publication_lock(path: Path | None, *, best_effort: bool = False):
    lock = None
    if path is not None:
        try:
            lock = path.open("a")
            fcntl.flock(lock, fcntl.LOCK_EX)
        except OSError:
            if lock:
                lock.close()
            if not best_effort:
                raise
            lock = None
    try:
        yield
    finally:
        if lock:
            lock.close()


@contextmanager
def reservation_lock(epic: Path, workspace: Path):
    lock_path = lock_path_for(epic, workspace)
    with lock_path.open("a") as lock_file:
        fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)


def lock_path_for(epic_dir: Path, workspace: Path) -> Path:
    lock_root = workspace / WORKSPACE_SCRATCH_DIR / "task-id-reservation-locks"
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


def require_active_origin(directory: Path) -> None:
    descriptor = os.open(directory / "owner.lock", os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    with os.fdopen(descriptor, "rb") as owner:
        if not stat.S_ISREG(os.fstat(owner.fileno()).st_mode):
            raise ValueError("invalid origin lock")
        try:
            fcntl.flock(owner, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except BlockingIOError:
            pass
        else:
            raise ValueError("inactive origin")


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
        context = json.loads((outbox / "context.json").read_text())
        if context["schemaVersion"] != 1 or Path(context["workspaceRoot"]).resolve() != workspace:
            raise ValueError("invalid channel workspace/version")
        task = Path(result["task_dir"])
        task = (workspace / task).resolve()
        relative = task.relative_to(workspace).as_posix()
        counter = outbox / "sequence"
        with (outbox / "sequence.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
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
            write_atomic(counter, str(sequence))
            write_atomic(outbox / f"receipt-{sequence:020d}.json", json.dumps(receipt, sort_keys=True))
        report(f"task-created: retained {result['task_id']} {result['commit']}")
    except Exception as exc:
        report(f"task-created: notification failed after successful push ({type(exc).__name__}); "
              f"task={result['task_id']} commit={result['commit']}")
