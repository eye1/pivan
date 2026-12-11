#!/usr/bin/env python3
"""Append canonical entries to a Pivan task trace or an epic trace."""

from __future__ import annotations

import argparse
import os
import re
import sys
from datetime import datetime
from pathlib import Path
from typing import Sequence


EPIC_DIRECTORY = re.compile(r"E\d{4}-.+")


class TraceError(ValueError):
    pass


def _workspace_root() -> Path:
    raw = os.environ.get("PIVAN_WORKSPACE_ROOT")
    if not raw:
        raise TraceError("selected Pivan workspace is unavailable")
    try:
        workspace = Path(raw).expanduser().resolve(strict=True)
    except OSError as exc:
        raise TraceError(f"selected Pivan workspace is invalid: {raw}") from exc
    if not workspace.is_dir():
        raise TraceError(f"selected Pivan workspace is not a directory: {workspace}")
    return workspace


def _epic_trace_header(epic_directory: Path) -> str:
    epic_id = epic_directory.name.split("-", 1)[0]
    return f"\u2190 [epic](epic.md)\n\n# Trace \u2014 {epic_id} epic\n\n"


def _creatable_epic_directory(requested: Path, workspace: Path) -> Path | None:
    epic_directory = requested.parent
    if not EPIC_DIRECTORY.fullmatch(epic_directory.name) or epic_directory.is_symlink():
        return None
    try:
        resolved = epic_directory.resolve(strict=True)
    except OSError:
        return None
    if resolved.parent != workspace / "epics" or not (resolved / "epic.md").is_file():
        return None
    return resolved


def _trace_path(raw_path: Path, workspace: Path) -> tuple[Path, str | None]:
    requested = raw_path.expanduser()
    if requested.name != "trace.md":
        raise TraceError("target must be a file named trace.md")
    if not requested.is_absolute():
        requested = Path.cwd() / requested
    root = workspace.resolve(strict=True)
    if not requested.exists() and not requested.is_symlink():
        lexical = Path(os.path.normpath(requested))
        epic_directory = _creatable_epic_directory(lexical, root)
        if epic_directory is not None:
            return epic_directory / "trace.md", _epic_trace_header(epic_directory)
        raise TraceError(
            f"trace target does not exist: {raw_path} "
            "(only an epic-root trace.md beside epic.md is created on first append)"
        )
    try:
        resolved = requested.resolve(strict=True)
    except OSError as exc:
        raise TraceError(f"trace target does not exist: {raw_path}") from exc
    if not resolved.is_file():
        raise TraceError(f"trace target is not a file: {raw_path}")
    try:
        resolved.relative_to(root)
    except ValueError as exc:
        raise TraceError(f"trace target is outside the selected workspace: {raw_path}") from exc
    return resolved, None


def _create_epic_trace(target: Path, header: str) -> None:
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    try:
        descriptor = os.open(target, flags, 0o644)
    except OSError as exc:
        raise TraceError(f"cannot create epic trace: {target}") from exc
    with os.fdopen(descriptor, "wb") as handle:
        handle.write(header.encode("utf-8"))


def _single_line(value: str, label: str) -> str:
    if not value.strip():
        raise TraceError(f"{label} must be nonempty")
    if "\n" in value or "\r" in value:
        raise TraceError(f"{label} must be a single line")
    return value


def _bullet_lines(
    bullets: Sequence[str] | None, body_file: Path | None, body_text: str | None = None
) -> list[str]:
    if sum(value is not None for value in (bullets, body_file, body_text)) != 1:
        raise TraceError("exactly one of --bullet, --body-file or --stdin is required")
    if bullets is not None:
        if not bullets:
            raise TraceError("at least one --bullet is required")
        return [f"- {_single_line(value, 'bullet')}" for value in bullets]
    source = "stdin"
    if body_file is not None:
        source = "body file"
        try:
            body_text = body_file.expanduser().read_text(encoding="utf-8")
        except (OSError, UnicodeError) as exc:
            raise TraceError(f"cannot read UTF-8 body file: {body_file}") from exc

    assert body_text is not None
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

    target, new_header = _trace_path(trace_path, workspace)
    validated_note = _single_line(note, "note") if note is not None else None
    lines = _bullet_lines(bullets, body_file, body_text)
    timestamp = (now or datetime.now()).strftime("%Y-%m-%d %H:%M")
    heading = f"### {timestamp}"
    if validated_note is not None:
        heading += f" — {validated_note}"
    entry = f"{heading}\n\n" + "\n".join(lines) + "\n"
    encoded_entry = entry.encode("utf-8")

    if new_header is not None:
        _create_epic_trace(target, new_header)
    existing = target.read_bytes()
    if not existing or existing.endswith(b"\n\n"):
        separator = b""
    elif existing.endswith(b"\n"):
        separator = b"\n"
    else:
        separator = b"\n\n"
    payload = separator + encoded_entry

    with target.open("ab") as handle:
        handle.write(payload)
    return entry


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog="pivan-harness trace", description=__doc__)
    subcommands = root.add_subparsers(dest="operation", required=True)
    append = subcommands.add_parser(
        "append", help="append one canonical timestamped trace entry",
        description="Append one timestamped entry; the helper writes the heading. "
                    "Task traces must already exist; epics/<epic>/trace.md is created on first append.",
        epilog="For text with backticks, $VARS or quotes, use --stdin with a quoted heredoc:\n"
               "  pivan-harness trace append <trace.md> --stdin <<'EOF'\n"
               "  - First bullet with `code`, $VARS and quotes kept literally.\n"
               "  EOF",
        formatter_class=argparse.RawDescriptionHelpFormatter)
    append.add_argument("trace_path", type=Path, help="workspace-contained trace.md; an epic-root trace.md beside epic.md is created on first append")
    append.add_argument("--note", help="optional nonempty single-line heading note")
    body = append.add_mutually_exclusive_group(required=True)
    body.add_argument("--bullet", action="append", help="single-line bullet text; repeat as needed")
    body.add_argument(
        "--body-file",
        type=Path,
        help="UTF-8 file whose nonblank lines are canonical nonempty '- ' bullets",
    )
    body.add_argument(
        "--stdin",
        action="store_true",
        help="read UTF-8 canonical nonempty '- ' bullets from stdin until EOF",
    )
    return root


def main(argv: Sequence[str] | None = None) -> int:
    args = parser().parse_args(argv)
    try:
        if args.operation == "append":
            body_text = None
            if args.stdin:
                try:
                    body_text = sys.stdin.buffer.read().decode("utf-8")
                except (OSError, ValueError) as exc:
                    raise TraceError("cannot read UTF-8 stdin") from exc
            entry = append_trace(
                args.trace_path,
                workspace=_workspace_root(),
                note=args.note,
                bullets=args.bullet,
                body_file=args.body_file,
                body_text=body_text,
            )
        else:  # pragma: no cover - argparse owns operation validation
            raise TraceError(f"unsupported trace operation: {args.operation}")
    except TraceError as exc:
        print(f"pivan-harness trace: {exc}", file=sys.stderr)
        return 1

    heading = entry.splitlines()[0].removeprefix("### ")
    print(f"appended trace entry: {args.trace_path} ({heading})")
    import checklist_reminder
    checklist_reminder.emit(args.trace_path.expanduser().resolve().parent)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
