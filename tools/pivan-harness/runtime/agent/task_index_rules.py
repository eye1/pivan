from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import PurePath

from checklist_dependencies import status_with_blockers
from checklist_rules import VALID_STATUSES

TASK_TABLE_HEADER = "| # | Slug | Progress | Status |"
TASK_TABLE_SEPARATOR = "|---|---|---|---|"
TASK_TABLE_TAIL = r"\s*\|\s*(?:(?:Checklist|Versions)\s*\|\s*)?Progress\s*\|\s*Status\s*\|\s*$"
SYNC_TABLE_HEADER_RE = re.compile(r"^\|\s*#\s*\|\s*Slug" + TASK_TABLE_TAIL)
TASK_TABLE_HEADER_RE = re.compile(r"^\|\s*#\s*\|\s*(?:Slug|Task)" + TASK_TABLE_TAIL)
TASK_TABLE_SEPARATOR_RE = re.compile(r"^\|\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*){3,4}\|\s*$")
TASK_ID = r"T(?!0000)[0-9]{4}"
TASK_DIR_RE = re.compile(rf"^({TASK_ID})-")
TASK_ROW_RE = re.compile(rf"^\|\s*({TASK_ID})\s*\|")


class TaskTableError(ValueError):
    def __init__(self, *, malformed: bool):
        self.malformed = malformed
        super().__init__(
            "Malformed INDEX.md task table: header is not followed by a separator"
            if malformed else "Canonical INDEX.md task table not found"
        )


@dataclass(frozen=True)
class ExpectedTask:
    task_id: str
    slug_link: str
    progress_bar: str
    status: str
    display_status: str

    @property
    def row(self) -> str:
        return task_row(self.task_id, self.slug_link, self.progress_bar, self.display_status)


@dataclass(frozen=True)
class IndexRow:
    task_id: str
    line_no: int
    slug_cell: str
    progress_cell: str
    status_cell: str


@dataclass(frozen=True)
class Issue:
    kind: str
    epic: str
    task_id: str
    detail: str
    fatal: bool = True

    def format(self) -> str:
        return f"{self.kind} {self.epic} {self.task_id} {self.detail}".rstrip()


def make_progress_bar(pct: int) -> str:
    filled = round(pct / 10)
    return f"{'■' * filled}{'□' * (10 - filled)} {pct:3d}%"


def clean_status(status: str, *, audit: bool = False) -> str:
    normalize = {"Closed": "Done", "Code complete": "In progress"}
    separators = [" — ", "— ", " —", ";", "(", ":"]
    emoji, separator = (r"[✅🟡🔴🔵⛔❌📋❓]", r"\s+") if audit else (r"[\u2600-\u27BF\U0001F300-\U0001FFFF✅🟡🔴🔵⛔❌❓]", " ")
    match = re.match(rf"^({emoji}\S*){separator}(.+)$", status)
    if not match:
        return status
    emoji, rest = match.group(1), match.group(2)
    cut = len(rest)
    for sep in separators:
        idx = rest.find(sep)
        if 0 < idx < cut:
            cut = idx
    keyword = normalize.get(rest[:cut].strip(), rest[:cut].strip())
    return f"{emoji} {keyword}"


def checklist_link(directory: str) -> str:
    slug = directory.split("-", 1)[-1]
    return f"[{slug}]({directory}/checklist.md)"


def task_row(task_id: str, slug_link: str, progress_bar: str, status: str) -> str:
    return f"| {task_id} | {slug_link} | {progress_bar} | {status} |"


def format_task_index_row(directory: str, task_id: str, progress_bar: str, status: str) -> str:
    return task_row(task_id, checklist_link(directory), progress_bar, status)


def generated_task_row_pattern() -> bytes:
    slug = r"[a-z0-9]+(?:-[a-z0-9]+)*"
    progress = "|".join(re.escape(make_progress_bar(pct)) for pct in range(101))
    statuses = "|".join(map(re.escape, sorted(VALID_STATUSES)))
    ref = rf"E[0-9]{{4}}/{TASK_ID}"
    blockers = re.escape(status_with_blockers("", ["%s"])) % rf"{ref}(?:, {ref})*"
    status = rf"(?:{statuses})(?:{blockers})?"
    template = re.escape(format_task_index_row("%s-%s", "%s", "%s", "%s"))
    canonical = template % (rf"(?P<task>{TASK_ID})", rf"(?P<slug>{slug})", r"(?P=task)", r"(?P=slug)",
                            rf"(?:{progress})", status)
    legacy = (rf"\| \[(?P<id>{TASK_ID})\]\((?P=id)-{slug}/checklist\.md\) "
              rf"\| (?:active|pending|done|{status}) \|")
    return rf"(?:{canonical}|{legacy})(?:\r?\n)?".encode()


def status_emoji(status_line: str) -> str:
    for emoji in ["✅", "🟡", "🔴", "📋", "🔵", "⛔", "❌"]:
        if status_line.startswith(emoji):
            return emoji
    return "❓"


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


def find_duplicate_task_dirs(directories: Iterable[PurePath]) -> dict[str, list[PurePath]]:
    task_dirs: dict[str, list[PurePath]] = {}
    for path in directories:
        match = TASK_DIR_RE.match(path.name)
        if match:
            task_dirs.setdefault(match.group(1), []).append(path)
    return {task_id: paths for task_id, paths in task_dirs.items() if len(paths) > 1}


def find_duplicate_index_rows(index_lines: list[str]) -> dict[str, list[int]]:
    row_numbers: dict[str, list[int]] = {}
    for line_no, line in enumerate(index_lines, 1):
        match = TASK_ROW_RE.match(line.strip())
        if match:
            row_numbers.setdefault(match.group(1), []).append(line_no)
    return {task_id: rows for task_id, rows in row_numbers.items() if len(rows) > 1}


def format_duplicate_task_id_error(
    epic_dir: PurePath,
    folder_duplicates: dict[str, list[PurePath]],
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


def split_table_cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def find_task_table_bounds(lines: list[str], *, audit: bool = False) -> tuple[int, int]:
    header = TASK_TABLE_HEADER_RE if audit else SYNC_TABLE_HEADER_RE
    for header_idx, line in enumerate(lines):
        if header.match(line.strip()):
            separator_idx = header_idx + 1
            if separator_idx >= len(lines) or not TASK_TABLE_SEPARATOR_RE.match(lines[separator_idx].strip()):
                raise TaskTableError(malformed=True)
            table_end_idx = separator_idx + 1
            while table_end_idx < len(lines) and lines[table_end_idx].strip().startswith("|"):
                table_end_idx += 1
            return header_idx, table_end_idx
    raise TaskTableError(malformed=False)


def repair_index_table(lines: list[str]) -> tuple[list[str], bool]:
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


def normalize_task_index_row_shape(line: str) -> tuple[str, bool]:
    cells = split_table_cells(line)
    if len(cells) == 5 and re.fullmatch(r"T(?!0000)[0-9]{4}", cells[0]):
        return f"| {cells[0]} | {cells[1]} | {cells[3]} | {cells[4]} |", True
    return line, False


def canonicalize_task_table_shape(lines: list[str]) -> tuple[list[str], bool]:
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


def insert_task_row(lines: list[str], task_id: str, row: str) -> tuple[list[str], bool]:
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


def remove_status_lines(lines: list[str]) -> tuple[list[str], bool]:
    result = [line for line in lines if not line.startswith("**Status:**")]
    return result, len(result) != len(lines)


def update_row(lines: list[str], row_key: str, col_updates: dict[int, str]) -> tuple[list[str], bool]:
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


@dataclass(frozen=True)
class ReadmeUpdate:
    lines: list[str]
    inserted: bool
    changed: bool
    status: str
    counter: str
    progress: str | None = None


def update_readme(lines: list[str], epic: str, tasks: list[tuple[str, str, str, int]]) -> ReadmeUpdate:
    kind = epic_type_in_readme(lines, epic)
    counter = build_counter(*count_tasks_by_status(tasks))
    link = f"[{epic}](epics/{epic}/INDEX.md)"
    inserted = False
    if kind == "perpetual":
        if not readme_has_epic(lines, epic):
            lines, inserted = insert_readme_row(lines, "## Ongoing", f"| {link} | {counter} |")
        lines, changed = update_row(lines, epic, {2: counter})
        return ReadmeUpdate(lines, inserted, changed, "🔵 Active — ongoing", counter)

    included = [pct for _, emoji, _, pct in tasks if emoji != "❌"]
    progress = make_progress_bar(round(sum(included) / len(included)) if included else 0)
    unresolved = any(status_category(status) not in ("done", "cancelled") for _, _, status, _ in tasks)
    status = "🟡 In progress" if unresolved else "✅ Done"
    if not readme_has_epic(lines, epic):
        row = f"| {link} | {progress} | {status} | {counter} |"
        lines, inserted = insert_readme_row(lines, "## Initiatives", row)
    lines, changed = update_row(lines, epic, {2: progress, 3: status, 4: counter})
    return ReadmeUpdate(lines, inserted, changed, status, counter, progress)


def update_epic_status(text: str, status: str) -> str:
    new_text, count = re.subn(r"\*\*Status:\*\*\s+.+", f"**Status:** {status}", text, count=1)
    if count > 0:
        return new_text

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
    return "\n".join(lines) + "\n"


def task_sort_key(task_id: str) -> tuple[int, str]:
    return int(task_id[1:]), task_id


def parse_index_rows(
    lines: list[str], epic: str,
) -> tuple[int, int, dict[str, IndexRow], list[Issue]]:
    header_idx, table_end = find_task_table_bounds(lines, audit=True)
    rows: dict[str, IndexRow] = {}
    issues: list[Issue] = []
    header_cells = split_table_cells(lines[header_idx])
    if header_cells != ["#", "Slug", "Progress", "Status"]:
        issues.append(
            Issue(
                "TASK_TABLE_SHAPE_MISMATCH",
                epic,
                "-",
                "expected='| # | Slug | Progress | Status |'",
            )
        )
    for idx in range(header_idx + 2, table_end):
        line = lines[idx]
        match = TASK_ROW_RE.match(line.strip())
        if not match:
            continue
        task_id = match.group(1)
        cells = split_table_cells(line)
        if len(cells) == 4:
            slug_cell, progress_cell, status_cell = cells[1], cells[2], cells[3]
        elif len(cells) == 5:
            slug_cell, legacy_checklist_cell, progress_cell, status_cell = cells[1], cells[2], cells[3], cells[4]
            issues.append(
                Issue(
                    "TASK_TABLE_SHAPE_MISMATCH",
                    epic,
                    task_id,
                    f"line={idx + 1} legacy_checklist_cell={legacy_checklist_cell!r}",
                )
            )
        else:
            issues.append(
                Issue("MALFORMED_ROW", epic, task_id, f"line={idx + 1}")
            )
            continue
        if task_id in rows:
            issues.append(
                Issue("DUPLICATE_ROW", epic, task_id, f"line={idx + 1}")
            )
            continue
        rows[task_id] = IndexRow(
            task_id=task_id,
            line_no=idx + 1,
            slug_cell=slug_cell,
            progress_cell=progress_cell,
            status_cell=status_cell,
        )
    return header_idx, table_end, rows, issues


def compare_index_rows(
    epic: str,
    expected: dict[str, ExpectedTask],
    rows: dict[str, IndexRow],
    parse_issues: list[Issue],
    task_ids: frozenset[str] | None,
) -> list[Issue]:
    if task_ids is not None:
        expected = {task_id: task for task_id, task in expected.items() if task_id in task_ids}
    issues = [
        issue for issue in parse_issues
        if task_ids is None or issue.task_id in task_ids
    ]

    for task_id, task in expected.items():
        row = rows.get(task_id)
        if row is None:
            issues.append(Issue("MISSING_ROW", epic, task_id, f"expected={task.row}"))
            continue
        if row.slug_cell != task.slug_link:
            issues.append(
                Issue(
                    "VERSION_LINK_MISMATCH",
                    epic,
                    task_id,
                    f"slug_found={row.slug_cell!r} slug_expected={task.slug_link!r}",
                )
            )
        if row.progress_cell != task.progress_bar:
            issues.append(
                Issue(
                    "PROGRESS_MISMATCH",
                    epic,
                    task_id,
                    f"found={row.progress_cell!r} expected={task.progress_bar!r}",
                    fatal=task.status != "🟡 In progress",
                )
            )
        if row.status_cell != task.display_status:
            issues.append(
                Issue(
                    "STATUS_MISMATCH",
                    epic,
                    task_id,
                    f"found={row.status_cell!r} expected={task.display_status!r}",
                )
            )

    return issues


def orphan_issues(epic: str, rows: dict[str, IndexRow], task_dirs: set[str]) -> list[Issue]:
    return [
        Issue("ORPHAN_ROW", epic, task_id, f"line={row.line_no}")
        for task_id, row in rows.items() if task_id not in task_dirs
    ]


def rebuilt_index(
    lines: list[str], header_idx: int, table_end: int, expected: dict[str, ExpectedTask],
) -> list[str]:
    canonical_rows = [task.row for _, task in sorted(expected.items(), key=lambda item: task_sort_key(item[0]))]
    repaired = lines[:]
    repaired[header_idx] = TASK_TABLE_HEADER
    repaired[header_idx + 1] = TASK_TABLE_SEPARATOR
    repaired = repaired[: header_idx + 2] + canonical_rows + repaired[table_end:]
    return repaired
