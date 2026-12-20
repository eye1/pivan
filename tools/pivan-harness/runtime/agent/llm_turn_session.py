from __future__ import annotations

import os
import re
import stat

MAX_FILE_BYTES = 64 * 1024 * 1024
HEAD_BYTES = 512
UNAVAILABLE = "LLM turns: unavailable"
_ASSISTANT = re.compile(rb'^\{\s*"type"\s*:\s*"message".*?"message"\s*:\s*\{\s*"role"\s*:\s*"assistant"')


def count_assistant_turns(path: object) -> int | None:
    if not isinstance(path, str) or not path.endswith(".jsonl") or not os.path.isabs(path):
        return None
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError:
        return None
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_FILE_BYTES:
            return None
        with os.fdopen(fd, "rb", closefd=False) as stream:
            return sum(1 for line in stream if line.endswith(b"\n") and _ASSISTANT.search(line[:HEAD_BYTES]))
    except OSError:
        return None
    finally:
        os.close(fd)


def render(turns: int | None) -> str:
    return UNAVAILABLE if turns is None else f"LLM turns: {turns}"
