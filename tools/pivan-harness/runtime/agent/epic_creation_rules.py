import re
from pathlib import Path


EPIC_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$")
EPIC_DIR_RE = re.compile(r"^E(\d{4,})-[A-Za-z0-9_.-]+$")
README_EPIC_RE = re.compile(r"E(\d{4,})-[A-Za-z0-9_.-]+")
TASK_TABLE_HEADER = "| # | Slug | Progress | Status |"
TASK_TABLE_SEPARATOR = "|---|---|---|---|"
ZERO_PROGRESS = "□□□□□□□□□□   0%"
INITIATIVE_STATUS = "🟡 In progress"
ONGOING_STATUS = "🔵 Active — ongoing"


class EpicError(RuntimeError):
    pass


def validate_slug(slug: str) -> str:
    value = slug.strip()
    if not EPIC_SLUG_RE.fullmatch(value):
        raise EpicError("slug must be lowercase kebab-case using only a-z, 0-9, and hyphen, with no leading/trailing hyphen")
    if value.startswith("e") and re.match(r"e\d{4}-", value):
        raise EpicError("slug must not include the E-number prefix; it is allocated by the helper")
    return value


def validate_request(slug, title, max_retries):
    slug = validate_slug(slug)
    title = title.strip()
    if not title:
        raise EpicError("--title must not be empty")
    if max_retries < 1:
        raise EpicError("--max-retries must be at least 1")
    return slug, title


def normalize_body(text: str, label: str, path: Path) -> str:
    normalized = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized:
        raise EpicError(f"{label} file must not be empty: {path}")
    return normalized + "\n"


def status_paths(line: str) -> list[str]:
    raw = line[3:] if len(line) > 3 else line
    if " -> " in raw:
        return raw.split(" -> ")
    return [raw]


def path_is_target(path: str, epic_rel: str) -> bool:
    return path == epic_rel or path.startswith(epic_rel + "/")


def blocks_publication(line: str, paths: list[str], epic_rel: str) -> bool:
    status = line[:2]
    return any(path_is_target(path, epic_rel) for path in paths) or (status != "??" and status[0] != " ")


def section_status(kind: str) -> str:
    return ONGOING_STATUS if kind == "ongoing" else INITIATIVE_STATUS


def epic_markdown(epic_id, title, kind, owner, goal, why, scope, date):
    status = section_status(kind)
    epic_md = f"""← [README](../../README.md)

# Epic — {title.strip()}

**Status:** {status}
**Started:** {date}
**Owner:** {owner}

## Goal

{goal}
## Why

{why}
## Scope

{scope}
See [INDEX.md](INDEX.md) for task-level status.
"""
    index_md = f"""← [README](../../README.md)

# {epic_id} {title.strip()} — Task Index

{TASK_TABLE_HEADER}
{TASK_TABLE_SEPARATOR}
"""
    return epic_md, index_md


def insert_readme_row(lines: list[str], section_heading: str, row: str) -> tuple[list[str], bool]:
    section_idx = None
    for i, line in enumerate(lines):
        if line.strip() == section_heading:
            section_idx = i
            break
    if section_idx is None:
        return lines, False
    new_match = README_EPIC_RE.search(row)
    new_epic = new_match.group(0) if new_match else ""
    insert_at = None
    for i in range(section_idx + 1, len(lines)):
        stripped = lines[i].strip()
        if stripped.startswith("## "):
            break
        if stripped.startswith("|"):
            existing_match = README_EPIC_RE.search(lines[i])
            if new_epic and existing_match and existing_match.group(0) > new_epic:
                insert_at = i
                break
            insert_at = i + 1
        elif insert_at is not None and stripped == "":
            break
    if insert_at is None:
        return lines, False
    result = list(lines)
    result.insert(insert_at, row)
    return result, True


def readme_update(current: str, epic_slug: str, kind: str) -> str:
    lines = current.splitlines()
    if any(epic_slug in line and line.strip().startswith("|") for line in lines):
        raise EpicError(f"README.md already contains row for {epic_slug}")
    if kind == "ongoing":
        row = f"| [{epic_slug}](epics/{epic_slug}/INDEX.md) | 0 done |"
        updated, inserted = insert_readme_row(lines, "## Ongoing", row)
    else:
        row = f"| [{epic_slug}](epics/{epic_slug}/INDEX.md) | {ZERO_PROGRESS} | {INITIATIVE_STATUS} | 0 done |"
        updated, inserted = insert_readme_row(lines, "## Initiatives", row)
    if not inserted:
        raise EpicError(f"could not insert README row; missing canonical section for {kind}")
    return "\n".join(updated) + "\n"


def validate_index(lines):
    if TASK_TABLE_HEADER not in lines or TASK_TABLE_SEPARATOR not in lines:
        raise EpicError("generated INDEX.md does not contain the canonical empty task table")


def validate_epic_status(text, kind):
    if f"**Status:** {section_status(kind)}" not in text:
        raise EpicError("generated epic.md has the wrong canonical status")
