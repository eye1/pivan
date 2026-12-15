import json
import os
import stat
from contextlib import ExitStack
from pathlib import Path

from task_channel_io import canonical_channel, channel_value
from task_channel_records import read_record

MAX_ENTRIES = 4096
MAX_BYTES = 64 * 1024 * 1024
HEADER_BYTES = 8192
TAIL_BYTES = 2 * 1024 * 1024
READ_ERRORS = (OSError, ValueError, RecursionError, RuntimeError)
DIRECTORY_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
FILE_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK


def originating_workspace():
    origin = channel_value("PIVAN_TASK_START_CHANNEL")
    if not origin or not canonical_channel(Path(origin)):
        raise ValueError()
    record = read_record(Path(origin) / "create-context.json")
    workspace = record.get("workspaceRoot") if isinstance(record, dict) and record.get("taskCreateSession") == 1 else None
    if not isinstance(workspace, str) or not Path(workspace).is_absolute():
        raise ValueError()
    return Path(workspace).resolve(strict=True)


def workspace_model_uses():
    try:
        workspace = originating_workspace()
        encoded = str(workspace).lstrip("/").replace("/", "-").replace("\\", "-").replace(":", "-")
        with ExitStack() as stack:
            directory = os.open(Path.home(), os.O_RDONLY | os.O_DIRECTORY)
            stack.callback(os.close, directory)
            for component in (".pi", "agent", "sessions", f"--{encoded}--"):
                directory = os.open(component, DIRECTORY_FLAGS, dir_fd=directory)
                stack.callback(os.close, directory)
            return scan_directory(directory, str(workspace))
    except READ_ERRORS:
        return [], False


def scan_directory(directory, workspace):
    candidates = []
    complete = True
    with os.scandir(directory) as entries:
        for index, entry in enumerate(entries):
            if index == MAX_ENTRIES:
                complete = False
                break
            if not entry.name.endswith(".jsonl"):
                continue
            try:
                metadata = entry.stat(follow_symlinks=False)
                if not stat.S_ISREG(metadata.st_mode) or metadata.st_nlink != 1:
                    complete = False
                    continue
                candidates.append((metadata.st_mtime_ns, entry.name))
            except OSError:
                complete = False

    uses = []
    remaining = MAX_BYTES
    for _, name in sorted(candidates, reverse=True):
        try:
            fd = os.open(name, FILE_FLAGS, dir_fd=directory)
            try:
                snapshot = os.fstat(fd)
                if not stat.S_ISREG(snapshot.st_mode) or snapshot.st_nlink != 1:
                    raise ValueError()
                cost = min(snapshot.st_size, HEADER_BYTES) + min(snapshot.st_size, TAIL_BYTES + 1)
                if cost > remaining:
                    return uses, False
                remaining -= cost
                found, complete_file = read_session(fd, snapshot, workspace)
                uses.extend(found)
                complete = complete and complete_file
            finally:
                os.close(fd)
        except READ_ERRORS:
            complete = False
    return uses, complete


def read_session(fd, snapshot, workspace):
    first, separator, _ = os.pread(fd, HEADER_BYTES, 0).partition(b"\n")
    header = json.loads(first.decode("utf-8")) if separator else None
    if not isinstance(header, dict) or header.get("type") != "session" or not isinstance(header.get("cwd"), str):
        return [], False
    if header["cwd"] != workspace:
        return [], True

    body_start = len(first) + 1
    start = max(body_start, snapshot.st_size - TAIL_BYTES)
    offset = start - 1 if start > body_start else start
    size = snapshot.st_size - offset
    raw = os.pread(fd, size, offset)
    current = os.fstat(fd)
    if len(raw) != size or (current.st_size, current.st_mtime_ns) != (snapshot.st_size, snapshot.st_mtime_ns):
        return [], False
    if start > body_start:
        raw = raw.partition(b"\n")[2]
    lines = raw.split(b"\n")
    complete = start == body_start and not lines[-1]
    uses = []
    for line in lines[:-1]:
        try:
            entry = json.loads(line.decode("utf-8"))
            if not isinstance(entry, dict):
                complete = False
                continue
            message = entry.get("message") if entry.get("type") == "message" else None
            if not isinstance(message, dict) or message.get("role") != "assistant":
                continue
            if message.get("stopReason") in ("error", "aborted"):
                continue
            provider, model, stamp = (message.get(key) for key in ("provider", "model", "timestamp"))
            if isinstance(provider, str) and provider and isinstance(model, str) and model and type(stamp) is int:
                uses.append((provider, model, stamp))
        except (ValueError, RecursionError):
            complete = False
    return uses, complete
