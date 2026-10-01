"""Pure checklist facts. Stored Progress metadata is never an input.

Keep the contract in parity with the frontend parser and Rust task domain;
shared fixtures live in tooling/fixtures/checklist-progress.json.
"""
from __future__ import annotations

import re
from collections.abc import Iterator


def visible_lines(content: str) -> Iterator[str]:
    """Mask fenced examples, including their headings and checklist markers."""
    fence = ""
    for line in content.splitlines():
        match = re.match(r"^\s*(`{3,}|~{3,})", line)
        if fence:
            if match and match[1][0] == fence[0] and len(match[1]) >= len(fence) and not line[match.end():].strip():
                fence = ""
            yield ""
        elif match:
            fence = match[1]
            yield ""
        else:
            yield line


def canonical_blocker_lines(content: str) -> Iterator[tuple[int, str]]:
    """Physical line indexes in declared Status/Phases, never Notes/examples."""
    section = None
    for index, line in enumerate(visible_lines(content)):
        if line.startswith("## "):
            section = "task" if line.startswith("## Status:") else "phases" if line.strip() == "## Phases" else None
        if section and line.startswith("Blocked by:"):
            yield index, line


def blocker_refs(lines: list[str]) -> list[str]:
    refs = []
    for line in visible_lines("\n".join(lines)):
        match = re.match(r"^Blocked by:\s+(E\d{4})/(T(?!0000)[0-9]{4})\s+[—–-]\s+.+$", line)
        if match:
            ref = f"{match[1]}/{match[2]}"
            if ref not in refs:
                refs.append(ref)
    return refs


def status_with_blockers(status: str, refs: list[str]) -> str:
    return f"{status} — ⛔ {', '.join(refs)}" if refs else status


def task_status(content: str) -> str | None:
    for line in visible_lines(content):
        for prefix in ("## Status:", "**Status:**"):
            if line.startswith(prefix):
                return line[len(prefix):].strip()
    return None


def phase_lines(content: str) -> Iterator[str]:
    """Only the first canonical Phases section, matching the GUI parser."""
    active = False
    for line in visible_lines(content):
        if re.match(r"^#{1,2}\s+", line):
            if active:
                return
            active = bool(re.fullmatch(r"##\s+Phases\s*", line))
            continue
        if active:
            yield line


def summarize_phase_leaves(content: str) -> tuple[int, int]:
    checked = total = 0
    pending: tuple[int, str | None] | None = None
    for raw in (*phase_lines(content), "# end"):
        line = raw.replace("\t", "    ")
        heading = re.match(r"^#{1,6}\s+", line)
        bullet = re.match(r"^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$", line)
        if not heading and not bullet:
            continue
        indent = len(bullet[1]) if bullet else -1
        if pending is not None and indent <= pending[0] and pending[1] in (" ", "x", "X"):
            total += 1
            checked += int(pending[1] in ("x", "X"))
        checkbox = re.match(r"^\s*[-*+]\s+\[([ xX-])\]\s+.*$", line)
        pending = (indent, checkbox[1] if checkbox else None) if bullet else None
    return checked, total


def derived_progress_percent(content: str) -> int:
    status = re.split(r"\s+[—–-]\s+", task_status(content) or "", maxsplit=1)[0]
    if status == "✅ Done":
        return 100
    if status == "❌ Cancelled":
        return 0
    checked, total = summarize_phase_leaves(content)
    return (200 * checked + total) // (2 * total) if total else 0


def has_unchecked_phase_items(content: str) -> bool:
    # Readiness intentionally checks all pending items, not rounded percentage.
    return any(re.match(r"^\s*[-*+]\s+\[ \](?:\s|$)", line) for line in phase_lines(content))
