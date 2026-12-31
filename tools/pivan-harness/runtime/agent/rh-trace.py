#!/usr/bin/env python3
"""Append dated entries to task traces and reviews and to epic decision logs."""

from __future__ import annotations

import argparse
import sys
from typing import Sequence

from trace_append import append_trace
from caller_paths import resolve_arg
from trace_entry_rules import TraceError
from trace_files import workspace_root


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog="pivan-harness trace", description=__doc__)
    subcommands = root.add_subparsers(dest="operation", required=True)
    append = subcommands.add_parser(
        "append", help="append one canonical timestamped entry",
        description="Task traces must already exist. An epic's decisions.md or a task's review.md is created on first append.",
        epilog="For text with backticks, $VARS or quotes, use --stdin with a quoted heredoc:\n"
               "  pivan-harness trace append <target> --stdin <<'EOF'\n"
               "  - First bullet with `code`, $VARS and quotes kept literally.\n"
               "  EOF",
        formatter_class=argparse.RawDescriptionHelpFormatter)
    append.add_argument("trace_path", type=lambda value: resolve_arg(value, for_creation=True),
                        help="a task's trace.md or review.md, or an epic's decisions.md beside epic.md")
    append.add_argument("--note", help="optional nonempty single-line heading note")
    body = append.add_mutually_exclusive_group(required=True)
    body.add_argument("--bullet", action="append", help="single-line bullet text; repeat as needed")
    body.add_argument(
        "--body-file",
        type=resolve_arg,
        help="UTF-8 file: '- ' bullets, or Markdown without '#' headings for review.md",
    )
    body.add_argument(
        "--stdin",
        action="store_true",
        help="read the same UTF-8 body format from stdin",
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
                workspace=workspace_root(),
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
    kind = args.trace_path.stem
    print(f"appended {kind} entry: {args.trace_path} ({heading})")
    if kind == "trace":
        import checklist_reminder
        checklist_reminder.emit(args.trace_path.expanduser().resolve().parent)
    return 0



if __name__ == "__main__":
    raise SystemExit(main())
