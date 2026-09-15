#!/usr/bin/env python3
"""
rh-checklist.py verify — strict format enforcer for checklist.md.

LLMs freely edit checklist.md. After every edit, run:
    pivan-harness checklist verify <path>

Exit 0 = valid. Exit 1 = violation(s) printed to stderr.

Rules enforce exactly what the GUI parser expects.
"""

from __future__ import annotations

import re
import sys
from datetime import datetime, timezone
from pathlib import Path

VALID_STATUSES = {
    "🟡 Not started",
    "🟡 In progress",
    "✅ Done",
    "🔴 Blocked",
    "❌ Cancelled",
    "🔵 Proposed",
}

BLOCKED_BY_RE = re.compile(r"^Blocked by:\s+E\d{4}/T(?!0000)[0-9]{4}\s+[—–-]\s+.+")
OPEN_PHASE_CONSISTENCY_STATUSES = {
    "🟡 Not started",
    "🟡 In progress",
    "🔴 Blocked",
    "🔵 Proposed",
}
PHASE_REF_RE = re.compile(r"^[-*]\s+\[x\]\s+Phase\s+(\S+)", re.IGNORECASE)
PHASE_HEADING_RE = re.compile(r"^###\s+Phase\s+(\S+)")


def is_blocked_by_line(line: str) -> bool:
    """Return true for the documented structured blocker line."""
    return bool(BLOCKED_BY_RE.match(line))


def normalize_phase_id(raw: str) -> str:
    """Normalize the Phase token shared by What's left rows and headings."""
    return raw.strip().rstrip(":：.;,")


def parse_progress_percent_from_text(text: str) -> int | None:
    """Return the checklist progress percentage when the metadata format is canonical."""
    match = re.search(r'^\*\*Progress:\*\*\s+([█░■□]{10})\s+(\d{1,3})%$', text, re.MULTILINE)
    if not match:
        return None
    return int(match.group(2))


def is_valid_created_at(value: str) -> bool:
    """Return true for canonical RFC3339 UTC timestamps emitted by task stubs."""
    if not re.match(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$", value):
        return False
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return False
    return parsed.tzinfo is not None and parsed.utcoffset() == timezone.utc.utcoffset(parsed)


def verify(path: Path) -> list[str]:
    """Return list of violation strings. Empty list = valid."""
    return _verify_content(path.read_text(encoding="utf-8"), path)


def _verify_content(content: str, path: Path) -> list[str]:
    """Validate one snapshot, shared by the imported API and CLI."""
    violations = []
    lines = content.splitlines()

    # R1: H1 — must have "# Task TNNNN" or "# Checklist" heading
    h1_found = False
    for line in lines:
        if re.match(r'^#\s+(Task\s+T(?!0000)[0-9]{4}|Checklist)\s', line):
            h1_found = True
            break
    if not h1_found:
        violations.append("R1: Missing or invalid H1 (expected '# Task TNNNN — Title')")

    # R2+R3: Status section exists with exact canonical status
    status_line = None
    for i, line in enumerate(lines):
        if re.match(r'^##\s+Status:', line):
            status_line = line
            break
    if not status_line:
        violations.append("R2: Missing '## Status:' section")
    else:
        status_val = status_line[len("## Status:"):].strip()
        if status_val not in VALID_STATUSES:
            allowed = ", ".join(sorted(VALID_STATUSES))
            violations.append(f"R3: Status invalid (expected one of: {allowed})")

    # R16: Root-layout checklist navigation must not show stale versioned labels.
    # Historical vN task-state folders are retired for active task state; root
    # plan.md/trace.md links should render as plain "plan" and "trace".
    is_root_checklist = path.name == "checklist.md" and not re.fullmatch(r"v\d+", path.parent.name)
    if is_root_checklist:
        for line_no, line in enumerate(lines, 1):
            if re.search(r"\[v\d+(?:\s+|/)(?:plan|trace)\]\((?:\./)?(?:plan|trace)\.md\)", line):
                violations.append(
                    f"R16: Stale versioned root nav label on line {line_no} (use 'plan'/'trace', not 'vN plan'/'vN/plan' labels)"
                )

    # R4: Epic and Progress metadata
    meta_block = []
    in_meta = False
    for line in lines:
        if re.match(r'^##\s+Status:', line):
            in_meta = True
            continue
        if in_meta:
            if re.match(r'^##\s+', line):
                break
            meta_block.append(line)
    meta_text = "\n".join(meta_block)
    if "**Epic:**" not in meta_text:
        violations.append("R4: Missing '**Epic:**' metadata line")
    if "**Progress:**" not in meta_text:
        violations.append("R4: Missing '**Progress:**' metadata line")

    # R14/R15: New task stubs in creation mode must name their creator and
    # carry a canonical creation timestamp. Historical finalized checklists
    # without this metadata remain valid to avoid a broad backfill. If either
    # field is present, it must not be blank; present Created at values must be
    # canonical RFC3339 UTC timestamps.
    created_by_match = re.search(r'^\*\*Created by:\*\*[ \t]*(.*)$', meta_text, re.MULTILINE)
    created_at_match = re.search(r'^\*\*Created at:\*\*[ \t]*(.*)$', meta_text, re.MULTILINE)
    task_creation_match = re.search(r'^\*\*Task creation state:\*\*[ \t]*(\S.*)?$', meta_text, re.MULTILINE)
    task_creation_state = task_creation_match.group(1).strip() if task_creation_match and task_creation_match.group(1) else ""
    if created_by_match and not created_by_match.group(1).strip():
        violations.append("R14: '**Created by:**' metadata line must not be blank")
    if task_creation_state == "creating" and not created_by_match:
        violations.append("R14: Missing '**Created by:**' metadata line for checklist in task creation state 'creating'")
    if created_at_match:
        created_at = created_at_match.group(1).strip()
        if not created_at:
            violations.append("R15: '**Created at:**' metadata line must not be blank")
        elif not is_valid_created_at(created_at):
            violations.append("R15: '**Created at:**' metadata line must be an RFC3339 UTC timestamp like 2026-07-16T13:45:00Z")
    elif task_creation_state == "creating":
        violations.append("R15: Missing '**Created at:**' metadata line for checklist in task creation state 'creating'")

    # R5: Progress bar format — must be 10 blocks + " NNN%"
    progress_percent = parse_progress_percent_from_text(meta_text)
    pm = re.search(r'\*\*Progress:\*\*\s+(.+)$', meta_text, re.MULTILINE)
    if pm and progress_percent is None:
        violations.append("R5: Progress bar format invalid (expected: ██████░░░░  60%)")

    # Determine if task is active (only active tasks must pass all rules)
    status_val = status_line[len("## Status:"):].strip() if status_line else ""
    if status_val == "✅ Done" and progress_percent != 100:
        found = "missing or invalid" if progress_percent is None else f"{progress_percent}%"
        violations.append(f"R17: Done checklist at {path} must have progress 100% (found {found})")
    is_active = status_val in {"🟡 Not started", "🟡 In progress", "🔵 Proposed"}

    # R6: What's left section exists (required only for active tasks)
    wl_found = False
    for line in lines:
        if re.match(r'^##\s+👉?\s*What\'?s?\s+left', line):
            wl_found = True
            break
    if not wl_found and is_active:
        violations.append("R6: Missing \"## 👉 What's left\" section")

    # R7: Goal section exists (required only for active tasks)
    goal_found = False
    for line in lines:
        if re.match(r'^##\s+Goal', line):
            goal_found = True
            break
    if not goal_found and is_active:
        violations.append("R7: Missing '## Goal' section")

    # R8: Phases section exists (only if What's left has phase items; only for active)
    phases_section = False
    phases_in_whats_left = False
    in_phases = False
    in_wl = False
    for line in lines:
        if re.match(r'^##\s+👉?\s*What\'?s?\s+left', line):
            in_wl = True
            in_phases = False
            continue
        if in_wl and re.match(r'^##\s+', line):
            in_wl = False
        if in_wl and re.search(r'Phase\s+\d+', line):
            phases_in_whats_left = True
        if re.match(r'^##\s+Phases?\b', line):
            phases_section = True
            in_phases = True
            continue
        if in_phases and re.match(r'^##\s+', line):
            in_phases = False
    if phases_in_whats_left and not phases_section and is_active:
        violations.append("R8: What's left references phases but no '## Phases' section found")

    # R9: Phase headings must match "### Phase N — Name" format
    if phases_section:
        in_phases = False
        for line in lines:
            if re.match(r'^##\s+Phases?\b', line):
                in_phases = True
                continue
            if in_phases and re.match(r'^##\s+', line):
                in_phases = False
            if in_phases and re.match(r'^###\s+', line):
                if not re.match(r'^###\s+Phase\s+\S+\s+[-–—]\s+.+', line) and \
                   not re.match(r'^###\s+Phase\s+\S+$', line):
                    violations.append(f"R9: Phase heading format invalid: '{line.strip()[:60]}' (expected '### Phase N — Name' or '### Phase N')")

    # R10: Checkbox items under phase headings; documented Blocked by lines may
    # appear immediately under a phase heading before the phase's checkbox items.
    if phases_section:
        in_phases = False
        in_phase = False
        phase_seen_checkbox = False
        for line in lines:
            if re.match(r'^##\s+Phases?\b', line):
                in_phases = True
                continue
            if in_phases and re.match(r'^##\s+', line):
                in_phases = False
                in_phase = False
                phase_seen_checkbox = False
            if in_phases:
                if re.match(r'^###\s+Phase\s+\S+', line):
                    in_phase = True
                    phase_seen_checkbox = False
                    continue
                if in_phase:
                    stripped = line.strip()
                    is_checkbox = bool(re.match(r'^[-*]\s+\[[ x]\]', stripped))
                    if is_checkbox:
                        phase_seen_checkbox = True
                    if (
                        stripped
                        and not is_checkbox
                        and not re.match(r'^###\s+', stripped)
                        and not stripped.startswith('```')
                        and not (is_blocked_by_line(stripped) and not phase_seen_checkbox)
                    ):
                        violations.append(f"R10: Non-checkbox line in phase body: '{stripped[:60]}'")

    # R13: In open tasks, completed What's left phase rows must agree with
    # matching phase-body checkboxes. Closed/cancelled history is intentionally
    # excluded so old terminal task files do not retroactively fail validation.
    if status_val in OPEN_PHASE_CONSISTENCY_STATUSES:
        completed_phase_ids = []
        in_wl = False
        for line in lines:
            if re.match(r'^##\s+👉?\s*What\'?s?\s+left', line):
                in_wl = True
                continue
            if in_wl and re.match(r'^##\s+', line):
                in_wl = False
            if in_wl:
                match = PHASE_REF_RE.match(line.strip())
                if match:
                    completed_phase_ids.append(normalize_phase_id(match.group(1)))

        if completed_phase_ids:
            phase_unchecked: dict[str, list[str]] = {}
            in_phases = False
            current_phase = None
            for line in lines:
                if re.match(r'^##\s+Phases?\b', line):
                    in_phases = True
                    current_phase = None
                    continue
                if in_phases and re.match(r'^##\s+', line):
                    in_phases = False
                    current_phase = None
                if not in_phases:
                    continue
                heading_match = PHASE_HEADING_RE.match(line)
                if heading_match:
                    current_phase = normalize_phase_id(heading_match.group(1))
                    phase_unchecked.setdefault(current_phase, [])
                    continue
                if current_phase and re.match(r'^\s*[-*]\s+\[ \]', line):
                    phase_unchecked.setdefault(current_phase, []).append(line.strip())

            for phase_id in completed_phase_ids:
                if phase_id not in phase_unchecked:
                    violations.append(
                        f"R13: Completed What's left phase has no matching phase heading: Phase {phase_id}"
                    )
                elif phase_unchecked[phase_id]:
                    sample = phase_unchecked[phase_id][0][:60]
                    violations.append(
                        f"R13: Completed What's left phase still has unchecked items under Phase {phase_id}: '{sample}'"
                    )

    # R11: Notes section must be last (if present)
    note_idx = None
    section_count = 0
    for i, line in enumerate(lines):
        if re.match(r'^##\s+', line):
            section_count += 1
            if re.match(r'^##\s+Notes?\b', line, re.I):
                note_idx = section_count
    if note_idx is not None and note_idx != section_count:
        violations.append("R11: '## Notes' must be the last section")

    # R12: No orphaned text before the first ## section (after breadcrumbs + H1)
    first_section_idx = None
    for i, line in enumerate(lines):
        if re.match(r'^##\s+', line):
            first_section_idx = i
            break
    if first_section_idx is not None:
        # Find H1 index
        h1_idx = None
        for i in range(first_section_idx):
            if re.match(r'^#\s+', lines[i]):
                h1_idx = i
                break
        # Check for orphan text between H1 and first ## section
        check_start = (h1_idx + 1) if h1_idx is not None else 0
        for i in range(check_start, first_section_idx):
            stripped = lines[i].strip()
            if stripped and not re.match(r'^\*\*[A-Za-z][A-Za-z0-9 /_-]*:\*\*|^[A-Za-z][A-Za-z0-9 /_-]*:|^[←→]\s+\[|^\|', stripped):
                violations.append(f"R12: Orphaned text before first section: '{stripped[:60]}'")
                break

    return violations


def summarize_phase_leaves(content: str) -> tuple[int, int]:
    """Return (checked, total), matching the Cockpit's indentation-leaf count.

    Only the next list item's indentation is needed to tell whether an item
    has children. Headings end each independent group, as in checklist-parser.ts.
    Non-checkbox bullets participate in nesting but never count as work.
    """
    checked = total = 0
    in_phases = False
    pending: tuple[int, bool | None] | None = None
    for raw_line in content.splitlines():
        line = raw_line.replace("\t", "    ")
        heading = re.match(r"^#{1,6}\s+", line)
        if heading:
            if pending is not None and pending[1] is not None:
                total += 1
                checked += int(pending[1])
            pending = None
            if re.match(r"^#{1,2}\s+", line):
                in_phases = bool(re.match(r"^##\s+Phases?\b", line))
            continue
        if not in_phases:
            continue
        checkbox = re.match(r"^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$", line)
        bullet = re.match(r"^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$", line)
        if not bullet:
            continue
        indent = len(bullet.group(1))
        if pending is not None and indent <= pending[0] and pending[1] is not None:
            total += 1
            checked += int(pending[1])
        pending = (indent, checkbox.group(2).lower() == "x" if checkbox else None)
    if pending is not None and pending[1] is not None:
        total += 1
        checked += int(pending[1])
    return checked, total


def main():
    if len(sys.argv) != 3 or sys.argv[1] != "verify":
        print("Usage: pivan-harness checklist verify <path>", file=sys.stderr)
        sys.exit(1)

    path = Path(sys.argv[2])
    try:
        if path.is_dir():
            print(f"Expected a checklist file, not a directory: {path}. "
                  f"Pass {path / 'checklist.md'} explicitly.", file=sys.stderr)
            sys.exit(1)
        if not path.is_file():
            print(f"Checklist file not found or not a regular file: {path}. "
                  "Pass an existing readable checklist.md file.", file=sys.stderr)
            sys.exit(1)
        content = path.read_text(encoding="utf-8")
        violations = _verify_content(content, path)
    except UnicodeDecodeError:
        print(f"Cannot decode checklist file as UTF-8: {path}. "
              "Save the file as UTF-8 and retry.", file=sys.stderr)
        sys.exit(1)
    except OSError as exc:
        print(f"Cannot read checklist file: {path}: {exc.strerror or type(exc).__name__}. "
              "Check the file path and read permissions.", file=sys.stderr)
        sys.exit(1)
    if violations:
        for v in violations:
            print(v, file=sys.stderr)
        sys.exit(1)

    print("✅ valid")
    checked, total = summarize_phase_leaves(content)
    if total:
        # Integer arithmetic gives nearest whole percent, with ties rounded up.
        percent = (200 * checked + total) // (2 * total)
        print(f"Checklist completion: {checked}/{total} "
              f"(approximately {percent}%; phase-leaf checkboxes)")
    else:
        print("Checklist completion: 0/0 (N/A; no phase-leaf checkboxes)")
    print("Reminder: review/update recorded task progress as work advances; "
          "this estimate does not replace milestone progress or authorize Done.")


if __name__ == "__main__":
    main()
