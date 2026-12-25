import re
from datetime import datetime
from typing import Sequence


class TraceError(ValueError):
    pass



def single_line(value: str, label: str) -> str:
    if not value.strip():
        raise TraceError(f"{label} must be nonempty")
    if "\n" in value or "\r" in value:
        raise TraceError(f"{label} must be a single line")
    return value



def bullet_mode(bullets: Sequence[str] | None, body_file: object, body_text: str | None) -> list[str] | None:
    if sum(value is not None for value in (bullets, body_file, body_text)) != 1:
        raise TraceError("exactly one of --bullet, --body-file or --stdin is required")
    if bullets is not None:
        if not bullets:
            raise TraceError("at least one --bullet is required")
        return [f"- {single_line(value, 'bullet')}" for value in bullets]
    return None


def body_lines(body_text: str, source: str) -> list[str]:
    lines: list[str] = []
    for line_number, line in enumerate(body_text.splitlines(), start=1):
        if not line.strip():
            continue
        if not line.startswith("- ") or not line[2:].strip():
            raise TraceError(
                f"{source} line {line_number} must be a nonempty canonical '- ' bullet"
            )
        lines.append(line)
    if not lines:
        raise TraceError(f"{source} must contain at least one nonempty canonical '- ' bullet")
    return lines



def review_body_lines(body_text: str, source: str) -> list[str]:
    if not body_text.strip():
        raise TraceError(f"{source} must contain nonblank Markdown")
    lines = body_text.replace("\r\n", "\n").replace("\r", "\n").removesuffix("\n").split("\n")
    for number, line in enumerate(lines, start=1):
        if re.match(r"^\s*#{1,6}(?:[ \t]|$)", line):
            raise TraceError(f"{source} line {number}: use bold titles, not '#' headings")
    return lines


def format_entry(now: datetime, note: str | None, lines: Sequence[str]) -> str:
    heading = f"### {now:%Y-%m-%d %H:%M}"
    if note is not None:
        heading += f" — {note}"
    return f"{heading}\n\n" + "\n".join(lines) + "\n"


def append_payload(existing: bytes, entry: bytes) -> bytes:
    if not existing or existing.endswith(b"\n\n"):
        separator = b""
    elif existing.endswith(b"\n"):
        separator = b"\n"
    else:
        separator = b"\n\n"
    return separator + entry
