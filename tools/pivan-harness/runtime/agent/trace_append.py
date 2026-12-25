from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Sequence

import trace_entry_rules as rules
import trace_files as files


def append_trace(
    trace_path: Path,
    *,
    workspace: Path,
    note: str | None = None,
    bullets: Sequence[str] | None = None,
    body_file: Path | None = None,
    body_text: str | None = None,
    now: datetime | None = None,
) -> str:
    target, new_header = files.trace_path(trace_path, workspace)
    validated_note = rules.single_line(note, "note") if note is not None else None
    lines = rules.bullet_mode(bullets, body_file, body_text)
    if lines is None:
        parse_body = rules.review_body_lines if trace_path.name == "review.md" else rules.body_lines
        lines = (parse_body(files.read_body(body_file), "body file") if body_file is not None
                 else parse_body(body_text, "stdin"))
    entry = rules.format_entry(now or datetime.now(), validated_note, lines)
    encoded_entry = entry.encode("utf-8")
    if new_header is not None:
        header = new_header.encode("utf-8")
        files.create_entry_file(target, header + rules.append_payload(header, encoded_entry))
    else:
        files.append_bytes(target, rules.append_payload(target.read_bytes(), encoded_entry))
    return entry
