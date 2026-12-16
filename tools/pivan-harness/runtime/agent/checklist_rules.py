from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import PurePath
import re

from checklist_progress import visible_lines


VALID_STATUSES = {
    "🟡 Not started",
    "🟡 In progress",
    "✅ Done",
    "🔴 Blocked",
    "❌ Cancelled",
    "🔵 Proposed",
}

BLOCKED_BY_RE = re.compile(r"^Blocked by:\s+E\d{4}/T(?!0000)[0-9]{4}\s+[—–-]\s+.+")


def is_blocked_by_line(line: str) -> bool:
    return bool(BLOCKED_BY_RE.match(line))


def is_valid_created_at(value: str) -> bool:
    if not re.match(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$", value):
        return False
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return False
    return parsed.tzinfo is not None and parsed.utcoffset() == timezone.utc.utcoffset(parsed)


def has_phase_checkboxes(lines: Iterable[str]) -> bool:
    in_phases = False
    for line in lines:
        if re.match(r"^#{1,2}\s+", line):
            if in_phases:
                break
            in_phases = bool(re.fullmatch(r"##\s+Phases\s*", line))
        elif in_phases and re.match(r"^\s*[-*+]\s+\[[ xX-]\]\s+\S", line):
            return True
    return False


def verify_content(content: str, path: PurePath, *, task_identity: tuple[str, str] | None = None) -> list[str]:
    return verify(visible_lines(content), path, task_identity=task_identity)


def verify(lines: Iterable[str], path: PurePath, *, task_identity: tuple[str, str] | None = None) -> list[str]:
    violations: list[str] = []
    lines = list(lines)
    _check_heading(lines, task_identity, violations)
    status = _check_status(lines, violations)
    _check_root_navigation(lines, path, violations)
    _check_metadata(lines, task_identity, violations)
    if status in {"🟡 Not started", "🟡 In progress", "🔵 Proposed"}:
        _check_active_sections(lines, violations)
    if any(re.match(r'^##\s+Phases?\b', line) for line in lines):
        _check_phase_headings(lines, violations)
        _check_phase_bodies(lines, violations)
    _check_notes_last(lines, violations)
    _check_intro(lines, violations)
    return violations


def _check_heading(lines: list[str], task_identity: tuple[str, str] | None, violations: list[str]) -> None:
    for line in lines:
        match = re.match(r'^#\s+(?:Task\s+(T(?!0000)[0-9]{4})|Checklist)\s', line)
        if match:
            if task_identity and match[1] and match[1] != task_identity[1]:
                violations.append(f"Checklist heading names {match[1]}, expected {task_identity[1]}.")
            return
    violations.append("R1: Missing or invalid H1 (expected '# Task TNNNN — Title')")


def _check_status(lines: list[str], violations: list[str]) -> str:
    for line in lines:
        if re.match(r'^##\s+Status:', line):
            status = line[len("## Status:"):].strip()
            if status not in VALID_STATUSES:
                allowed = ", ".join(sorted(VALID_STATUSES))
                violations.append(f"R3: Status invalid (expected one of: {allowed})")
            return status
    violations.append("R2: Missing '## Status:' section")
    return ""


def _check_root_navigation(lines: list[str], path: PurePath, violations: list[str]) -> None:
    is_root_checklist = path.name == "checklist.md" and not re.fullmatch(r"v\d+", path.parent.name)
    if is_root_checklist:
        for line_no, line in enumerate(lines, 1):
            if re.search(r"\[v\d+(?:\s+|/)(?:plan|trace)\]\((?:\./)?(?:plan|trace)\.md\)", line):
                violations.append(
                    f"R16: Stale versioned root nav label on line {line_no} (use 'plan'/'trace', not 'vN plan'/'vN/plan' labels)"
                )


def _check_metadata(lines: list[str], task_identity: tuple[str, str] | None, violations: list[str]) -> None:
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
    elif task_identity:
        epic = task_identity[0]
        if [value.strip() for value in re.findall(r"^\*\*Epic:\*\*(.*)$", meta_text, re.M)] != [epic]:
            violations.append(f"Checklist '**Epic:**' must match the epic directory ({epic}).")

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


def _check_active_sections(lines: list[str], violations: list[str]) -> None:
    if not any(re.match(r'^##\s+Goal', line) for line in lines):
        violations.append("R7: Missing '## Goal' section")
    top_level_phase = next((line for line in lines if re.match(r"^##\s+Phase\s+\S", line)), None)
    if top_level_phase is not None:
        violations.append(f"R17: Move '{top_level_phase.strip()[:60]}' under '## Phases' as '### Phase N — Name'")
    elif not has_phase_checkboxes(lines):
        violations.append("R17: Add phase checkboxes under '### Phase N — Name' in the first '## Phases' section")


def _check_phase_headings(lines: list[str], violations: list[str]) -> None:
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


def _check_phase_bodies(lines: list[str], violations: list[str]) -> None:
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
        if not in_phases:
            continue
        if re.match(r'^###\s+Phase\s+\S+', line):
            in_phase = True
            phase_seen_checkbox = False
            continue
        if not in_phase:
            continue
        stripped = line.strip()
        is_checkbox = bool(re.match(r'^[-*+]\s+\[[ xX-]\]', stripped))
        if is_checkbox:
            phase_seen_checkbox = True
        if (
            stripped
            and not is_checkbox
            and not re.match(r'^###\s+', stripped)
            and not re.match(r'^(?:[-*+]|\d+[.)])\s+', stripped)
            and not (is_blocked_by_line(stripped) and not phase_seen_checkbox)
        ):
            violations.append(f"R10: Non-checkbox line in phase body: '{stripped[:60]}'")


def _check_notes_last(lines: list[str], violations: list[str]) -> None:
    note_idx = None
    section_count = 0
    for line in lines:
        if re.match(r'^##\s+', line):
            section_count += 1
            if re.match(r'^##\s+Notes?\b', line, re.I):
                note_idx = section_count
    if note_idx is not None and note_idx != section_count:
        violations.append("R11: '## Notes' must be the last section")


def _check_intro(lines: list[str], violations: list[str]) -> None:
    first_section_idx = None
    for i, line in enumerate(lines):
        if re.match(r'^##\s+', line):
            first_section_idx = i
            break
    if first_section_idx is not None:
        h1_idx = None
        for i in range(first_section_idx):
            if re.match(r'^#\s+', lines[i]):
                h1_idx = i
                break
        check_start = (h1_idx + 1) if h1_idx is not None else 0
        for i in range(check_start, first_section_idx):
            stripped = lines[i].strip()
            if stripped and not re.match(r'^\*\*[A-Za-z][A-Za-z0-9 /_-]*:\*\*|^[A-Za-z][A-Za-z0-9 /_-]*:|^[←→]\s+\[|^\|', stripped):
                violations.append(f"R12: Orphaned text before first section: '{stripped[:60]}'")
                break


@dataclass(frozen=True)
class Item:
    address: str
    state: str
    text: str
    state_offset: int


def normalize_phase_id(raw: str) -> str:
    return raw.strip().rstrip(":：.;,")


def index_items(content: str, visible: Iterable[str]) -> dict[str, Item]:
    items: dict[str, Item] = {}
    phases: set[str] = set()
    active = False
    phase = None
    ordinal = offset = 0
    for source, line in zip(content.splitlines(keepends=True), visible):
        if re.match(r"^#{1,2}\s+", line):
            if active:
                break
            active = bool(re.fullmatch(r"##\s+Phases\s*", line))
        elif active:
            heading = re.fullmatch(r"###\s+Phase\s+(\S+)(?:\s+[-–—]\s+.+)?", line)
            if heading:
                phase = normalize_phase_id(heading[1])
                if not phase or "/" in phase:
                    raise ValueError(f"Unaddressable phase label: {heading[1]!r}; labels must not contain '/'.")
                if phase in phases:
                    raise ValueError(f"Ambiguous duplicate phase label: {phase!r}.")
                phases.add(phase)
                ordinal = 0
            elif re.match(r"^###\s+", line):
                phase = None
            elif phase is not None:
                marker = re.match(r"^\s*[-*+]\s+\[([ xX-])\](?:\s|$)", line)
                if marker:
                    ordinal += 1
                    address = f"{phase}/{ordinal}"
                    items[address] = Item(address, marker[1], line,
                                          offset + marker.start(1))
        offset += len(source)
    return items


def select_items(index: dict[str, Item], selectors: list[str]) -> list[Item]:
    if not selectors:
        raise ValueError("check requires at least one <phase>/<item> selector.")
    selected: dict[str, Item] = {}
    for selector in selectors:
        match = re.fullmatch(r"([^/\s]+)/([0-9]+)", selector)
        if not match or int(match[2]) < 1:
            raise ValueError(f"Malformed selector: {selector!r}; use <phase>/<positive item number>.")
        address = f"{normalize_phase_id(match[1])}/{int(match[2])}"
        if address not in index:
            raise ValueError(f"Unknown phase or out-of-range item: {selector!r}; inspect checklist list output.")
        item = index[address]
        if item.state == "-":
            raise ValueError(f"Cancelled item cannot be checked: {address}: {item.text}")
        selected.setdefault(address, item)
    return list(selected.values())


def checked_content(content: str, selected: list[Item]) -> str:
    chars = list(content)
    for item in selected:
        if item.state == " ":
            chars[item.state_offset] = "x"
    return "".join(chars)
