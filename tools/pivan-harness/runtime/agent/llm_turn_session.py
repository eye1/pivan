from __future__ import annotations

from collections.abc import Iterator
import json
import os
from pathlib import Path
import re
import stat

MAX_FILE_BYTES = 64 * 1024 * 1024
MAX_LINE_BYTES = 4 * 1024 * 1024
HEAD_BYTES = 512
_ASSISTANT = re.compile(rb'"role"\s*:\s*"assistant"')


class SessionUnavailable(Exception):
    pass


def _open(path: str | None):
    if not isinstance(path, str) or not path.endswith(".jsonl") or not os.path.isabs(path):
        raise SessionUnavailable("session path is not an absolute .jsonl file")
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError as error:
        raise SessionUnavailable(str(error)) from error
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_FILE_BYTES:
        os.close(fd)
        raise SessionUnavailable("session file is not a regular file within the size bound")
    return os.fdopen(fd, "rb")


def assistant_rows(path: str | None) -> Iterator[dict]:
    with _open(path) as stream:
        while True:
            line = stream.readline(MAX_LINE_BYTES + 1)
            if not line:
                return
            complete = line.endswith(b"\n")
            if len(line) > MAX_LINE_BYTES:
                if _ASSISTANT.search(line[:HEAD_BYTES]):
                    raise SessionUnavailable("assistant record exceeds the line bound")
                while not complete:
                    chunk = stream.readline(MAX_LINE_BYTES)
                    complete = not chunk or chunk.endswith(b"\n")
                continue
            if not _ASSISTANT.search(line):
                continue
            try:
                row = json.loads(line)
            except ValueError:
                if complete:
                    raise SessionUnavailable("malformed session record") from None
                return
            if isinstance(row, dict):
                yield row
