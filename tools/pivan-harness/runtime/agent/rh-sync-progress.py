#!/usr/bin/env python3
"""
# rh-sync-progress.py — propagate checklist.md changes to INDEX.md and README.md.

After checklist.md has been updated, call this once to sync the task
row in INDEX.md and the epic row in README.md. Sources all values from checklist.md files.

Usage:
    pivan-harness sync-progress <epic-slug> <task-id>

Example:
    pivan-harness sync-progress E0007-repohub-gui T020
"""

import argparse
from contextlib import ExitStack
import importlib.util
import os
import re
import sys
import time
from pathlib import Path
from typing import Optional
import workspace_effects

from task_ids import normalize_selector, validate_epic_ids
from checklist_progress import derived_progress_percent, task_status
from checklist_dependencies import blocker_refs, status_with_blockers

WORKSPACE = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", Path.cwd())).resolve()
README = WORKSPACE / "README.md"

# INDEX.md column layout: | # | Slug | Progress | Status |
# The Slug cell links to the root checklist.md; no separate Checklist/Versions
# marker column is emitted. Older five-column tables are accepted as migration
# input and rewritten to this four-column shape.
#                              1    2       3          4
COL_PROGRESS = 3
COL_STATUS = 4
TASK_TABLE_HEADER = "| # | Slug | Progress | Status |"
TASK_TABLE_SEPARATOR = "|---|---|---|---|"
TASK_TABLE_HEADER_RE = re.compile(
    r"^\|\s*#\s*\|\s*Slug\s*\|\s*(?:(?:Checklist|Versions)\s*\|\s*)?Progress\s*\|\s*Status\s*\|\s*$"
)
TASK_TABLE_SEPARATOR_RE = re.compile(r"^\|\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*){3,4}\|\s*$")
TASK_ROW_RE = re.compile(r"^\|\s*(T(?!0000)[0-9]{4})\s*\|")


class DuplicateTaskIdError(ValueError):
    """Raised when task IDs are not unique within an epic."""


def make_progress_bar(pct: int) -> str:
    filled = round(pct / 10)
    return f"{'■' * filled}{'□' * (10 - filled)} {pct:3d}%"


def repair_index_table(lines: list[str]) -> tuple[list[str], bool]:
    """Strip blank lines that split a markdown table."""
    n = len(lines)
    blank_between_rows = set()
    for i in range(1, n - 1):
        if lines[i].strip() == "":
            prev_is_row = lines[i - 1].strip().startswith("|")
            next_is_row = lines[i + 1].strip().startswith("|")
            if prev_is_row and next_is_row:
                blank_between_rows.add(i)
    if not blank_between_rows:
        return lines, False
    result = [line for i, line in enumerate(lines) if i not in blank_between_rows]
    return result, True


def find_duplicate_task_dirs(epic_dir: Path) -> dict[str, list[Path]]:
    """Return duplicate TNNNN task folder IDs under an epic directory."""
    task_dirs: dict[str, list[Path]] = {}
    for path in sorted(epic_dir.iterdir() if epic_dir.is_dir() else []):
        if not path.is_dir():
            continue
        match = re.match(r"^(T(?!0000)[0-9]{4})-", path.name)
        if match:
            task_dirs.setdefault(match.group(1), []).append(path)
    return {task_id: paths for task_id, paths in task_dirs.items() if len(paths) > 1}


def find_duplicate_index_rows(index_lines: list[str]) -> dict[str, list[int]]:
    """Return duplicate TNNNN task IDs from the first column of INDEX.md rows."""
    row_numbers: dict[str, list[int]] = {}
    for line_no, line in enumerate(index_lines, 1):
        match = TASK_ROW_RE.match(line.strip())
        if match:
            row_numbers.setdefault(match.group(1), []).append(line_no)
    return {task_id: rows for task_id, rows in row_numbers.items() if len(rows) > 1}


def format_duplicate_task_id_error(
    epic_dir: Path,
    folder_duplicates: dict[str, list[Path]],
    index_duplicates: dict[str, list[int]],
) -> str:
    parts = [f"Duplicate task IDs found in {epic_dir}"]
    if folder_duplicates:
        details = []
        for task_id, paths in sorted(folder_duplicates.items()):
            details.append(f"{task_id}: " + ", ".join(str(path) for path in paths))
        parts.append("filesystem folders: " + "; ".join(details))
    if index_duplicates:
        details = []
        for task_id, rows in sorted(index_duplicates.items()):
            details.append(f"{task_id}: INDEX.md lines " + ", ".join(str(row) for row in rows))
        parts.append("INDEX.md rows: " + "; ".join(details))
    return " | ".join(parts)


def validate_unique_task_ids(epic_dir: Path, index_path: Path) -> None:
    """Fail before writes when filesystem folders or INDEX.md rows reuse a TNNNN."""
    validate_epic_ids(epic_dir)
    folder_duplicates = find_duplicate_task_dirs(epic_dir)
    index_duplicates = {}
    if index_path.is_file():
        index_duplicates = find_duplicate_index_rows(index_path.read_text().splitlines())
    if folder_duplicates or index_duplicates:
        raise DuplicateTaskIdError(
            format_duplicate_task_id_error(epic_dir, folder_duplicates, index_duplicates)
        )


def find_task_dir(epic_dir: Path, task_id: str) -> Path:
    task_id = normalize_selector(task_id)
    matches = sorted(epic_dir.glob(f"{task_id}-*/"))
    if not matches:
        raise FileNotFoundError(f"No folder matching {task_id}-* in {epic_dir}")
    if len(matches) > 1:
        raise DuplicateTaskIdError(
            format_duplicate_task_id_error(epic_dir, {task_id: matches}, {})
        )
    return matches[0]


def clean_status(status: str) -> str:
    """Strip description noise, keep only emoji + canonical keyword."""
    NORMALIZE = {"Closed": "Done", "Code complete": "In progress"}
    SEPS = [" — ", "— ", " —", ";", "(", ":"]
    m = re.match(r'^([\u2600-\u27BF\U0001F300-\U0001FFFF✅🟡🔴🔵⛔❌❓]\S*) (.+)$', status)
    if not m:
        return status
    emoji, rest = m.group(1), m.group(2)
    cut = len(rest)
    for sep in SEPS:
        idx = rest.find(sep)
        if 0 < idx < cut:
            cut = idx
    keyword = NORMALIZE.get(rest[:cut].strip(), rest[:cut].strip())
    return f"{emoji} {keyword}"


def parse_checklist(checklist: Path) -> tuple[str, str, int]:
    """Returns (status_line, progress_bar, pct_int) from a checklist.md."""
    content = checklist.read_text()
    lines = content.splitlines()
    status = task_status(content)
    pct = derived_progress_percent(content)
    if not status:
        raise ValueError(f"No Status line found in {checklist}")
    status = status_with_blockers(clean_status(status), blocker_refs(lines))
    progress_bar = make_progress_bar(pct)
    return status, progress_bar, pct


def task_aggregate(task_dir: Path) -> Optional[tuple[str, int, str]]:
    """Return (status, pct, checklist_display) from root checklist.md, or None."""
    checklist = task_dir / "checklist.md"
    if not checklist.is_file():
        return None
    try:
        status, _, pct = parse_checklist(checklist)
    except (ValueError, OSError) as e:
        print(f"  warning: {checklist}: {e}", file=sys.stderr)
        return None
    return status, pct, "checklist.md"


def status_emoji(status_line: str) -> str:
    for emoji in ["✅", "🟡", "🔴", "📋", "🔵", "⛔", "❌"]:
        if status_line.startswith(emoji):
            return emoji
    return "❓"


def update_row(lines: list[str], row_key: str, col_updates: dict[int, str]) -> tuple[list[str], bool]:
    """Find line containing row_key and update specified 1-based columns."""
    result = []
    changed = False
    for line in lines:
        if row_key in line and line.strip().startswith("|"):
            parts = line.split("|")
            for col_idx, new_val in col_updates.items():
                if col_idx < len(parts):
                    parts[col_idx] = f" {new_val} "
            line = "|".join(parts)
            changed = True
        result.append(line)
    return result, changed


def version_sort_key(path: Path) -> tuple[int, str]:
    version_name = path.parent.name if path.name == "checklist.md" else path.name
    match = re.fullmatch(r"v(\d+)", version_name)
    if match:
        return int(match.group(1)), version_name
    return sys.maxsize, version_name


def task_version_names(task_dir: Path) -> list[str]:
    return [path.parent.name for path in sorted(task_dir.glob("v*/checklist.md"), key=version_sort_key)]


def format_task_index_row(
    task_dir: Path,
    task_id: str,
    progress_bar: str,
    status_line: str,
) -> str:
    """Build the canonical INDEX.md row for a task with at least one checklist."""
    checklist = task_dir / "checklist.md"
    if not checklist.is_file():
        raise ValueError(f"No checklist.md found for {task_id}")
    slug = task_dir.name.split("-", 1)[1] if "-" in task_dir.name else task_dir.name
    checklist_link = f"{task_dir.name}/checklist.md"
    return f"| {task_id} | [{slug}]({checklist_link}) | {progress_bar} | {status_line} |"


def split_table_cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def normalize_task_index_row_shape(line: str) -> tuple[str, bool]:
    """Return a four-column task row, dropping legacy Checklist/Versions cells."""
    cells = split_table_cells(line)
    if len(cells) == 5 and re.fullmatch(r"T(?!0000)[0-9]{4}", cells[0]):
        return f"| {cells[0]} | {cells[1]} | {cells[3]} | {cells[4]} |", True
    return line, False


def canonicalize_task_table_shape(lines: list[str]) -> tuple[list[str], bool]:
    """Rewrite the task table header/separator and old rows to four columns."""
    header_idx, table_end_idx = find_task_table_bounds(lines)
    result = list(lines)
    changed = False
    if result[header_idx] != TASK_TABLE_HEADER:
        result[header_idx] = TASK_TABLE_HEADER
        changed = True
    if result[header_idx + 1] != TASK_TABLE_SEPARATOR:
        result[header_idx + 1] = TASK_TABLE_SEPARATOR
        changed = True
    for idx in range(header_idx + 2, table_end_idx):
        normalized, row_changed = normalize_task_index_row_shape(result[idx])
        if row_changed:
            result[idx] = normalized
            changed = True
    return result, changed


def replace_task_row(lines: list[str], task_id: str, row: str) -> tuple[list[str], bool]:
    """Replace an existing task row with the canonical row string."""
    result = []
    changed = False
    row_key = f"| {task_id} |"
    for line in lines:
        if row_key in line and line.strip().startswith("|"):
            if line != row:
                changed = True
            result.append(row)
        else:
            result.append(line)
    return result, changed


def find_task_table_bounds(lines: list[str]) -> tuple[int, int]:
    """Return (header_idx, table_end_idx) for the canonical task table."""
    for header_idx, line in enumerate(lines):
        if TASK_TABLE_HEADER_RE.match(line.strip()):
            separator_idx = header_idx + 1
            if separator_idx >= len(lines) or not TASK_TABLE_SEPARATOR_RE.match(lines[separator_idx].strip()):
                raise ValueError("Malformed INDEX.md task table: header is not followed by a separator")
            table_end_idx = separator_idx + 1
            while table_end_idx < len(lines) and lines[table_end_idx].strip().startswith("|"):
                table_end_idx += 1
            return header_idx, table_end_idx
    raise ValueError("Canonical INDEX.md task table not found")


def insert_task_row(lines: list[str], task_id: str, row: str) -> tuple[list[str], bool]:
    """Insert a missing task row into the canonical task table in task-ID order."""
    header_idx, table_end_idx = find_task_table_bounds(lines)
    insert_at = table_end_idx
    new_num = int(task_id[1:])

    for i in range(header_idx + 2, table_end_idx):
        match = TASK_ROW_RE.match(lines[i].strip())
        if not match:
            continue
        existing_id = match.group(1)
        if existing_id == task_id:
            return lines, False
        if int(existing_id[1:]) > new_num:
            insert_at = i
            break

    result = list(lines)
    result.insert(insert_at, row)
    return result, True


def status_category(status_line: str) -> str:
    if status_line.startswith("✅"):
        return "done"
    if status_line.startswith("🟡") and "Not started" in status_line:
        return "not-started"
    if status_line.startswith("🟡") or status_line.startswith("⛔"):
        return "active"
    if status_line.startswith("🔴"):
        return "blocked"
    if status_line.startswith("📋") or status_line.startswith("🔵"):
        return "proposed"
    if status_line.startswith("❌"):
        return "cancelled"
    return "unknown"


def build_task_list(epic_dir: Path) -> tuple[list[tuple[str, str, str, int]], str]:
    """Scan all root checklist.md files, compute aggregates."""
    tasks = []
    for task_dir in sorted(epic_dir.glob("T*/")):
        task_id = task_dir.name.split("-")[0]
        agg = task_aggregate(task_dir)
        if agg is None:
            # Tasks with no checklist.md (cancelled with no files)
            # Look for status in INDEX.md for the emoji
            continue
        status, avg_pct, _ = agg
        emoji = status_emoji(status)
        tasks.append((task_id, emoji, status, avg_pct))
    task_list_str = ", ".join(f"{tid} {em}" for tid, em, _, _ in tasks)
    return tasks, task_list_str


def epic_type_in_readme(readme_lines: list[str], epic_slug: str) -> str:
    section = ""
    for line in readme_lines:
        if line.startswith("## "):
            section = line.strip()
        if epic_slug in line and line.strip().startswith("|"):
            return "perpetual" if section == "## Ongoing" else "initiative"
    return "initiative"


def readme_has_epic(readme_lines: list[str], epic_slug: str) -> bool:
    return any(epic_slug in line and line.strip().startswith("|") for line in readme_lines)


def insert_readme_row(readme_lines: list[str], section_heading: str, row: str) -> tuple[list[str], bool]:
    """Insert a README table row in the requested section if the section table exists."""
    section_idx = None
    for i, line in enumerate(readme_lines):
        if line.strip() == section_heading:
            section_idx = i
            break
    if section_idx is None:
        return readme_lines, False

    new_match = re.search(r"E\d{4}-[A-Za-z0-9_.-]+", row)
    new_epic = new_match.group(0) if new_match else ""
    insert_at = None
    for i in range(section_idx + 1, len(readme_lines)):
        stripped = readme_lines[i].strip()
        if stripped.startswith("## "):
            break
        if stripped.startswith("|"):
            existing_match = re.search(r"E\d{4}-[A-Za-z0-9_.-]+", readme_lines[i])
            if new_epic and existing_match and existing_match.group(0) > new_epic:
                insert_at = i
                break
            insert_at = i + 1
        elif insert_at is not None and stripped == "":
            break

    if insert_at is None:
        return readme_lines, False

    result = list(readme_lines)
    result.insert(insert_at, row)
    return result, True


def remove_status_lines(lines: list[str]) -> tuple[list[str], bool]:
    """Remove top-level markdown metadata status lines from a file."""
    result = [line for line in lines if not line.startswith("**Status:**")]
    return result, len(result) != len(lines)


def sync_status_line(path: Path, status: str, *, insert_if_missing: bool = False) -> bool:
    """Update a markdown **Status:** line. Optionally insert after H1 if absent."""
    if not path.is_file():
        return False
    text = path.read_text()
    new_text, count = re.subn(r"\*\*Status:\*\*\s+.+", f"**Status:** {status}", text, count=1)
    if count > 0:
        if new_text != text:
            path.write_text(new_text)
            return True
        return False

    if not insert_if_missing:
        return False

    lines = text.splitlines()
    insert_at = 0
    for i, line in enumerate(lines):
        if line.startswith("# "):
            insert_at = i + 1
            if insert_at < len(lines) and lines[insert_at].strip() == "":
                insert_at += 1
            break
    lines.insert(insert_at, f"**Status:** {status}")
    if insert_at + 1 >= len(lines) or lines[insert_at + 1].strip() != "":
        lines.insert(insert_at + 1, "")
    path.write_text("\n".join(lines) + "\n")
    return True


def count_tasks_by_status(tasks: list[tuple[str, str, str, int]]) -> tuple[int, int, int, int]:
    done = active = not_started = proposed = 0
    for _, _, status_line, _ in tasks:
        cat = status_category(status_line)
        if cat == "done":
            done += 1
        elif cat == "active":
            active += 1
        elif cat == "not-started":
            not_started += 1
        elif cat == "blocked":
            active += 1
        elif cat == "proposed":
            proposed += 1
    return done, active, not_started, proposed


def build_counter(done: int, active: int, not_started: int, proposed: int) -> str:
    parts = [f"{done} done"]
    if active > 0:
        parts.append(f"{active} active")
    if not_started > 0:
        parts.append(f"{not_started} not started")
    if proposed > 0:
        parts.append(f"{proposed} proposed")
    return " · ".join(parts)


def sync_progress(epic_slug: str, task_id: str, *, handoff_digest=None) -> None:
    """Retry only failed admission, never the possibly partially written body."""
    deadline = time.monotonic() + 15.0
    task = find_task_dir(WORKSPACE / "epics" / epic_slug, task_id)
    parts = task.relative_to(WORKSPACE).parts
    if len(parts) != 3 or parts[0] != "epics":
        raise ValueError("Summary target must remain inside the workspace")

    def identities():
        result = []
        for path in (WORKSPACE, task):
            if path.resolve(strict=True) != path or not path.is_dir():
                raise ValueError("Summary target must remain canonical")
            info = path.stat()
            result.append((info.st_dev, info.st_ino))
        return result

    pinned = identities()
    ready = None
    if handoff_digest is not None:
        spec = importlib.util.spec_from_file_location("sync_ready", Path(__file__).with_name("rh-task-ready.py"))
        ready = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(ready)

    def recheck():
        if identities() != pinned:
            raise ValueError("Summary target identity changed")
        if ready is not None and ready.verify(task, WORKSPACE) != handoff_digest:
            raise ValueError("Guided handoff target changed")

    for attempt in range(1, 4):
        recheck()
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise workspace_effects.Contention("Summary admission contention budget exhausted")
        with ExitStack() as admission:
            try:
                admission.enter_context(workspace_effects.effect(WORKSPACE, wait=min(3.0, remaining)))
            except workspace_effects.Contention:
                print(f"Summary admission contention: attempt {attempt}/3", file=sys.stderr)
                delay = (0.25, 0.5)[attempt - 1] if attempt < 3 else 0
                if not delay or time.monotonic() + delay >= deadline:
                    raise
                time.sleep(delay)
                continue
            recheck()
            if time.monotonic() >= deadline:
                raise TimeoutError("Summary admission budget exhausted before body entry")
            if attempt > 1:
                print(f"Summary admission recovered: attempt {attempt}/3", file=sys.stderr)
            _sync_progress(epic_slug, task_id)
            return


def _sync_progress(epic_slug: str, task_id: str) -> None:
    """Shared domain operation; CLI and app adapters own input decoding."""
    epic_dir = WORKSPACE / "epics" / epic_slug
    if not epic_dir.is_dir():
        print(f"Error: epic dir not found: {epic_dir}", file=sys.stderr)
        sys.exit(1)

    # --- Guard uniqueness before any sync writes ---
    index_path = epic_dir / "INDEX.md"
    try:
        task_id = normalize_selector(task_id)
        validate_unique_task_ids(epic_dir, index_path)
        task_dir = find_task_dir(epic_dir, task_id)
    except (ValueError, FileNotFoundError) as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)

    # --- Read task aggregate from checklist.md ---
    agg = task_aggregate(task_dir)
    if agg is None:
        print(f"  warning: no root checklist.md found for {task_id}", file=sys.stderr)
        return
    task_status, task_pct, versions_display = agg
    task_progress_bar = make_progress_bar(task_pct)
    print(f"  task: {task_id} → {task_progress_bar} ({versions_display}) | {task_status}")

    # --- Update INDEX.md ---
    index_lines = index_path.read_text().splitlines()
    index_lines, table_repaired = repair_index_table(index_lines)
    if table_repaired:
        print("  INDEX.md: repaired blank-line table break")
    try:
        index_lines, shape_repaired = canonicalize_task_table_shape(index_lines)
        task_row = format_task_index_row(task_dir, task_id, task_progress_bar, task_status)
        index_lines, row_changed = replace_task_row(index_lines, task_id, task_row)
    except ValueError as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)
    index_lines, status_removed = remove_status_lines(index_lines)
    row_inserted = False
    if not row_changed and not any(line == task_row for line in index_lines):
        try:
            index_lines, row_inserted = insert_task_row(index_lines, task_id, task_row)
        except ValueError as e:
            print(f"Error: {e}", file=sys.stderr)
            sys.exit(1)

    if row_changed or row_inserted or table_repaired or status_removed or shape_repaired:
        index_path.write_text("\n".join(index_lines) + "\n")
        if status_removed:
            print("  INDEX.md: removed deprecated epic status line")
        if row_inserted:
            print(f"  INDEX.md: inserted row for {task_id}")
        print("  INDEX.md ✅")

    # --- Scan all tasks for epic-level update ---
    all_tasks, task_list_str = build_task_list(epic_dir)

    # --- Update README.md ---
    readme_lines = README.read_text().splitlines()
    etype = epic_type_in_readme(readme_lines, epic_slug)

    task_counts = build_counter(*count_tasks_by_status(all_tasks))
    epic_status = "🔵 Active — ongoing"

    if etype == "perpetual":
        counter = task_counts
        if not readme_has_epic(readme_lines, epic_slug):
            row = f"| [{epic_slug}](epics/{epic_slug}/INDEX.md) | {counter} |"
            readme_lines, inserted = insert_readme_row(readme_lines, "## Ongoing", row)
            if inserted:
                print(f"  README.md: inserted perpetual row for {epic_slug}")
        readme_lines, changed = update_row(readme_lines, epic_slug, {2: counter})
        if changed:
            README.write_text("\n".join(readme_lines) + "\n")
            print(f"  README.md (perpetual): {counter}")
    else:
        active_tasks = [(tid, em, status_line, pct) for tid, em, status_line, pct in all_tasks if em != "❌"]
        if active_tasks:
            avg_pct = round(sum(pct for _, _, _, pct in active_tasks) / len(active_tasks))
        else:
            avg_pct = 0
        epic_progress_bar = make_progress_bar(avg_pct)

        categories = [status_category(sl) for _, _, sl, _ in all_tasks]
        unresolved = [c for c in categories if c not in ("done", "cancelled")]
        if not unresolved:
            epic_status = "✅ Done"
        elif any(c in ("active", "not-started", "blocked") for c in categories):
            epic_status = "🟡 In progress"
        else:
            epic_status = "🟡 In progress"

        if not readme_has_epic(readme_lines, epic_slug):
            row = f"| [{epic_slug}](epics/{epic_slug}/INDEX.md) | {epic_progress_bar} | {epic_status} | {task_counts} |"
            readme_lines, inserted = insert_readme_row(readme_lines, "## Initiatives", row)
            if inserted:
                print(f"  README.md: inserted initiative row for {epic_slug}")

        readme_lines, changed = update_row(
            readme_lines, epic_slug,
            {2: epic_progress_bar, 3: epic_status, 4: task_counts},
        )
        if changed:
            README.write_text("\n".join(readme_lines) + "\n")
            print(f"  README.md (initiative): {epic_progress_bar} | {epic_status} | {task_counts}")

    print("README.md ✅")

    # --- Update canonical epic status ---
    new_status = "🔵 Active — ongoing" if etype == "perpetual" else epic_status
    epic_md_path = epic_dir / "epic.md"
    if sync_status_line(epic_md_path, new_status, insert_if_missing=True):
        print(f"  epic.md: {new_status}")
    print("epic.md ✅")

    from pr_delivery_feedback import emit_task_advisories
    emit_task_advisories(task_dir, task_status)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("epic_slug")
    parser.add_argument("task_id")
    parser.add_argument("--handoff-digest", help=argparse.SUPPRESS)
    args = parser.parse_args()
    sync_progress(args.epic_slug, args.task_id, handoff_digest=args.handoff_digest)


if __name__ == "__main__":
    main()
