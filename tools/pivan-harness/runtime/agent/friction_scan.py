from __future__ import annotations

from pathlib import Path

from friction_entry_rules import _markdown_whitespace, entry_blocks

from friction_scan_files import (
    discover_friction_files,
    discover_session_dir,
    iter_session_files,
    load_rows,
    read_friction_text,
    read_path_roots,
)
from friction_scan_rules import (
    AggregateSummary,
    FrictionEntry,
    FrictionFileSummary,
    SessionSummary,
    apply_min_tools,
    newest_friction_entries,
    parse_friction_entries,
    parse_friction_file,
    parse_session,
    session_public_dict,
    summarize,
)


class SessionDiscoveryError(Exception):
    pass


def scan(
    workspace_root: Path,
    *,
    session_path: Path | None,
    session_dir: Path | None,
    pi_root: str,
    limit: int,
    min_tools: int,
    top_reads: int,
    max_snippets: int,
    snippet_chars: int,
    include_thinking_signals: bool,
    scan_friction_files: bool,
    friction_glob: str,
    recent_entries: int,
    include_skipped: bool,
) -> AggregateSummary:
    if session_path is not None:
        session_dir = session_path.parent
        files = [session_path]
    else:
        if session_dir is None:
            session_dir = discover_session_dir(workspace_root, Path(pi_root))
            if session_dir is None:
                raise SessionDiscoveryError
        files = iter_session_files(session_dir, limit)
    read_roots = read_path_roots(workspace_root)
    sessions: list[SessionSummary] = []
    for path in files:
        rows = load_rows(path)
        summary = parse_session(
            path, rows,
            top_reads=top_reads,
            max_snippets=max_snippets,
            snippet_chars=snippet_chars,
            include_thinking_signals=include_thinking_signals,
            read_roots=read_roots,
            include_largest_results=session_path is not None,
        )
        apply_min_tools(summary, min_tools)
        sessions.append(summary)

    friction_summaries: list[FrictionFileSummary] = []
    friction_paths: list[Path] = []
    if scan_friction_files:
        friction_paths = discover_friction_files(workspace_root, friction_glob)
        for friction_path in friction_paths:
            friction_summaries.append(
                parse_friction_file(
                    friction_path, workspace_root, read_friction_text(friction_path),
                    max_snippets=max_snippets,
                    snippet_chars=snippet_chars,
                )
            )

    agg = summarize(sessions, session_dir, workspace_root, top_reads=top_reads, friction_files=friction_summaries,
                    read_roots=read_roots)
    if recent_entries > 0:
        agg.recent_requested = True
        entries: list[FrictionEntry] = []
        for path in friction_paths:
            for block in entry_blocks(read_friction_text(path)):
                visible = [line for line, outside in block if outside]
                if any(line.startswith("- Processed: ") and
                       any(not _markdown_whitespace(c) for c in line[len("- Processed: "):])
                       for line in visible):
                    continue
                safe_lines = [visible[0], *(line for line in visible[1:] if line.startswith("- "))]
                entries.extend(parse_friction_entries(
                    path, workspace_root, "\n".join(safe_lines), snippet_chars=snippet_chars, strict_lines=True
                ))
        agg.recent_friction_entries = newest_friction_entries(entries, recent_entries)
    if include_skipped:
        agg.sessions = [session_public_dict(s) for s in sessions]

    return agg
