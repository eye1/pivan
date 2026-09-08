"""Canonical task identity boundary; legacy IDs belong only to migration code."""

from __future__ import annotations

import json
import re
from pathlib import Path

TASK_ID_RE = re.compile(r"T(?!0000)[0-9]{4}\Z")
TASK_DIR_RE = re.compile(r"(T(?!0000)[0-9]{4})-([a-z0-9]+(?:-[a-z0-9]+)*)\Z")
MIGRATION_GUIDANCE = (
    "Task ID migration required: canonical IDs are T0001–T9999. "
    "Use the reviewed four-digit workspace migration before running task operations; "
    "do not rename individual tasks or run an older writer."
)


def is_task_directory_candidate(name: str) -> bool:
    return name.startswith("T") or (name.startswith("t") and name[1:2].isnumeric())


def require_task_id(value: str) -> str:
    if not TASK_ID_RE.fullmatch(value):
        raise ValueError(f"Invalid task ID {value!r}. {MIGRATION_GUIDANCE}")
    return value


def normalize_selector(value: str) -> str:
    """Bare ASCII numbers remain shorthand; explicit T-prefixed IDs are strict."""
    if re.fullmatch(r"[0-9]{1,4}", value) and 1 <= int(value) <= 9999:
        return f"T{int(value):04d}"
    return require_task_id(value)


def require_task_directory(path: Path) -> str:
    match = TASK_DIR_RE.fullmatch(path.name)
    if not match or path.is_symlink():
        raise ValueError(f"Invalid task directory {path}. {MIGRATION_GUIDANCE}")
    return match[1]


def validate_task_path_argument(value: str, workspace: Path) -> None:
    """Validate task components of explicit filesystem arguments before writes.

    Do not interpret prose, branch names, URLs or artifact filenames as selectors.
    """
    epic_relative = bool(re.match(r"E[0-9]{4}-", value))
    if not (epic_relative or value.startswith(("/", "epics/", "./", "../"))):
        return
    path = Path(value)
    if not path.is_absolute():
        path = workspace / "epics" / path if epic_relative else workspace / path
    # A selected workspace can itself live inside task scratch. Its ancestors
    # are not task selectors for this operation and must remain untouched.
    try:
        relative = path.relative_to(workspace)
        anchor = workspace
    except ValueError:
        relative = path
        anchor = Path()
    parts = relative.parts
    for index in range(len(parts) - 2):
        if parts[index] == "epics" and re.fullmatch(r"E[0-9]{4}-.+", parts[index + 1]):
            name = parts[index + 2]
            candidate = anchor.joinpath(*parts[:index + 3])
            if is_task_directory_candidate(name) and (len(parts) > index + 3 or name[1:2].isnumeric() or candidate.is_dir()):
                require_task_directory(candidate)


def validate_epic_ids(epic: Path) -> None:
    """Reject malformed/legacy IDs before a caller can silently omit them.

    Folder-only reservations and index-only historical allocations both reserve
    their number. Duplicate rows/folders remain errors owned by the caller.
    """
    for child in epic.iterdir():
        if is_task_directory_candidate(child.name) and (child.is_dir() or child.is_symlink()):
            require_task_directory(child)
    index = epic / "INDEX.md"
    if index.is_file():
        for match in re.finditer(r"^\|\s*([Tt][^\s|]*)\s*\|", index.read_text(), re.M):
            require_task_id(match[1])


def read_historical_paths(workspace: Path) -> dict[str, str]:
    """Read explicit migration evidence aliases, never a legacy selector fallback."""
    file = workspace / ".pivan/task-id-associations.json"
    if not file.exists():
        return {}
    if file.resolve() != file or file.stat().st_size > 2 * 1024 * 1024:
        raise ValueError("Unsafe historical task association file")
    record = json.loads(file.read_text())
    if not isinstance(record, dict) or set(record) != {"schemaVersion", "paths"} or type(record["schemaVersion"]) is not int or record["schemaVersion"] != 1 or not isinstance(record["paths"], dict):
        raise ValueError("Invalid historical task association schema")
    seen = set()
    for old, new in record["paths"].items():
        old_match = re.fullmatch(r"(epics/E[0-9]{4}-[a-z0-9]+(?:-[a-z0-9]+)*)/(T[0-9]{3})-([a-z0-9]+(?:-[a-z0-9]+)*)", old)
        if not old_match or old_match[2] == "T000":
            raise ValueError("Invalid historical task path")
        expected = f"{old_match[1]}/T0{old_match[2][1:]}-{old_match[3]}"
        if not isinstance(new, str):
            raise ValueError("Historical association destination must be a path string")
        task = workspace / new
        if new != expected or new in seen or not task.is_dir() or task.resolve() != task:
            raise ValueError("Historical association changes identity or escapes workspace")
        seen.add(new)
    return record["paths"]


def canonical_evidence_ids(workspace: Path, tokens: set[str]) -> set[str]:
    """Resolve branch/process evidence through explicit retained associations."""
    result = {token for token in tokens if TASK_ID_RE.fullmatch(token)}
    for old, new in read_historical_paths(workspace).items():
        if Path(old).name.split("-", 1)[0] in tokens:
            result.add(Path(new).name.split("-", 1)[0])
    return result


def validate_workspace_ids(workspace: Path) -> None:
    epics = workspace / "epics"
    if not epics.is_dir():
        return
    for epic in epics.iterdir():
        if epic.is_dir() and re.fullmatch(r"E[0-9]{4}-.+", epic.name):
            if epic.is_symlink():
                raise ValueError(f"Unsafe epic symlink: {epic}")
            validate_epic_ids(epic)
    read_historical_paths(workspace)
