#!/usr/bin/env python3

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from caller_paths import resolve_arg
from friction_scan import SessionDiscoveryError, scan
from friction_scan_rules import (
    DEFAULT_FRICTION_GLOB,
    DEFAULT_LIMIT,
    DEFAULT_MAX_SNIPPETS,
    DEFAULT_MIN_TOOLS,
    DEFAULT_SNIPPET_CHARS,
    DEFAULT_TOP_READS,
    render_json,
    render_markdown,
    render_text,
)

SCRIPT_PATH = Path(__file__).resolve()
WORKSPACE = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", str(SCRIPT_PATH.parent.parent))).resolve()
DEFAULT_PI_ROOT = Path.home() / ".pi" / "agent" / "sessions"
RENDERERS = {"text": render_text, "json": render_json, "markdown": render_markdown}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="pivan-harness pi-session-friction-scan",
        description="Read-only Pi-session and task-friction scanner (no task creation or mutation).",
    )
    parser.add_argument("--workspace-root", default=str(WORKSPACE),
                        help="Workspace root used to discover Pi session logs (default: cwd-up workspace).")
    sources = parser.add_mutually_exclusive_group()
    sources.add_argument("--session-dir", default=None,
                         help="Explicit Pi session-log directory (overrides discovery).")
    sources.add_argument("--session-file", default=None,
                         help="Scan exactly this one Pi session JSONL file, e.g. \"$PI_SESSION_FILE\" (ignores --limit).")
    parser.add_argument("--pi-root", default=str(DEFAULT_PI_ROOT),
                        help=f"Pi sessions root (default: {DEFAULT_PI_ROOT}).")
    parser.add_argument("--limit", type=int, default=DEFAULT_LIMIT,
                        help=f"Number of most-recent sessions to scan (default: {DEFAULT_LIMIT}).")
    parser.add_argument("--min-tools", type=int, default=DEFAULT_MIN_TOOLS,
                        help=f"Skip sessions with fewer tool calls (default: {DEFAULT_MIN_TOOLS}).")
    parser.add_argument("--format", choices=sorted(RENDERERS), default="text",
                        help="Output format (default: text).")
    parser.add_argument("--snippet-chars", type=int, default=DEFAULT_SNIPPET_CHARS,
                        help=f"Max chars per redacted snippet (default: {DEFAULT_SNIPPET_CHARS}).")
    parser.add_argument("--max-snippets", type=int, default=DEFAULT_MAX_SNIPPETS,
                        help=f"Max snippets per category per session (default: {DEFAULT_MAX_SNIPPETS}).")
    parser.add_argument("--top-reads", type=int, default=DEFAULT_TOP_READS,
                        help=f"Top read hotspots to report (default: {DEFAULT_TOP_READS}).")
    parser.add_argument("--include-skipped", action="store_true",
                        help="Include skipped sessions in per-session detail.")
    parser.add_argument("--include-thinking-signals", action="store_true",
                        help="Explicit opt-in: include bounded, redacted thinking-summary signal metrics/snippets.")
    parser.add_argument("--friction-glob", default=DEFAULT_FRICTION_GLOB,
                        help=f"Workspace-relative glob for task friction files (default: {DEFAULT_FRICTION_GLOB}).")
    parser.add_argument("--no-friction-files", action="store_true",
                        help="Do not scan task-local friction.md files.")
    parser.add_argument("--recent-entries", type=int, default=0,
                        help="List the N newest unprocessed dated friction entries across all files in place of "
                             "the per-file friction listing; counts are unchanged (default: 0, off).")
    parser.add_argument("--version", action="version", version="rh-pi-session-friction-scan.py 2.0 scan-only")
    args = parser.parse_args(argv)

    workspace_root = resolve_arg(args.workspace_root).absolute()
    if args.recent_entries < 0:
        print("error: --recent-entries must be 0 or positive", file=sys.stderr)
        return 2
    session_path = None
    session_dir = None
    if args.session_file:
        session_path = resolve_arg(args.session_file)
        if not session_path.is_file():
            print(f"error: session file not found: {session_path}", file=sys.stderr)
            return 1
    elif args.session_dir:
        session_dir = resolve_arg(args.session_dir)
        if not session_dir.is_dir():
            print(f"error: session dir not found: {session_dir}", file=sys.stderr)
            return 1

    pi_root = resolve_arg(args.pi_root)
    try:
        summary = scan(
            workspace_root,
            session_path=session_path,
            session_dir=session_dir,
            pi_root=str(pi_root),
            limit=args.limit,
            min_tools=args.min_tools,
            top_reads=args.top_reads,
            max_snippets=args.max_snippets,
            snippet_chars=args.snippet_chars,
            include_thinking_signals=args.include_thinking_signals,
            scan_friction_files=not args.no_friction_files,
            friction_glob=args.friction_glob,
            recent_entries=args.recent_entries,
            include_skipped=args.include_skipped,
        )
    except SessionDiscoveryError:
        print(
            f"error: could not discover Pi session dir for workspace {workspace_root} "
            f"under {pi_root}; pass --session-dir explicitly.",
            file=sys.stderr,
        )
        return 1

    sys.stdout.write(RENDERERS[args.format](summary))
    return 0


if __name__ == "__main__":
    sys.exit(main())
