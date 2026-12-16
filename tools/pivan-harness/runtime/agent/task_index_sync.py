from __future__ import annotations

import re
from pathlib import Path
from typing import Protocol

from atomic_write import write_atomic
from checklist_rules import verify_content
from kanban_validation_files import read_creation_file
from task_ids import exact_task_directory, normalize_selector, validate_epic_ids
from task_index_checklist import MissingChecklistStatus, checklist_state, read_checklist_state
from task_index_rules import (
    canonicalize_task_table_shape, find_duplicate_index_rows,
    find_duplicate_task_dirs as duplicate_task_dirs, format_duplicate_task_id_error,
    format_task_index_row as render_task_row, insert_task_row, make_progress_bar,
    remove_status_lines, repair_index_table, replace_task_row,
    status_emoji, update_epic_status, update_readme,
)

class Reporter(Protocol):
    def __call__(self, kind: str, *facts: object) -> None: ...


class SyncRefusal(ValueError):
    pass


class DuplicateTaskIdError(ValueError):
    pass


def find_duplicate_task_dirs(epic_dir: Path) -> dict[str, list[Path]]:
    return duplicate_task_dirs(
        path for path in sorted(epic_dir.iterdir() if epic_dir.is_dir() else []) if path.is_dir()
    )


def validate_unique_task_ids(epic_dir: Path, index_path: Path) -> None:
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


def task_aggregate(task_dir: Path, report: Reporter) -> tuple[str, int] | None:
    checklist = task_dir / "checklist.md"
    if not checklist.is_file():
        return None
    try:
        _, status, pct = read_checklist_state(checklist)
    except MissingChecklistStatus:
        report("missing-status", checklist)
        return None
    except (ValueError, OSError) as exc:
        report("checklist-warning", checklist, exc)
        return None
    return status, pct


def format_task_index_row(task_dir: Path, task_id: str, progress_bar: str, status_line: str) -> str:
    if not (task_dir / "checklist.md").is_file():
        raise ValueError(f"No checklist.md found for {task_id}")
    return render_task_row(task_dir.name, task_id, progress_bar, status_line)


def build_task_list(
    epic_dir: Path, report: Reporter, *, verified: dict[Path, tuple[str, int]] | None = None,
) -> list[tuple[str, str, str, int]]:
    tasks = []
    verified = verified or {}
    for task_dir in sorted(epic_dir.glob("T*/")):
        task_id = task_dir.name.split("-")[0]
        agg = verified[task_dir] if task_dir in verified else task_aggregate(task_dir, report)
        if agg is None:
            continue
        status, avg_pct = agg
        emoji = status_emoji(status)
        tasks.append((task_id, emoji, status, avg_pct))
    return tasks


def sync_status_line(path: Path, status: str) -> bool:
    if not path.is_file():
        return False
    text = path.read_text()
    updated = update_epic_status(text, status)
    if updated == text:
        return False
    write_atomic(path, updated)
    return True


def sync_progress(
    workspace: Path, epic: str, task: str, report: Reporter, *, handoff_digest: str | None = None,
) -> None:
    if re.fullmatch(r"E[0-9]{4}", epic):
        matches = sorted(path.name for path in (workspace / "epics").glob(epic + "-*") if path.is_dir())
        if len(matches) != 1:
            raise SyncRefusal(f"epic ID {epic} matches {len(matches)} epic folders; pass the full folder name")
        epic = matches[0]
    if handoff_digest is not None:
        task_dir = find_task_dir(workspace / "epics" / epic, task)
        from task_ready import verify
        if verify(task_dir, workspace) != handoff_digest:
            raise ValueError("Guided handoff target changed")
    _sync_progress(workspace, epic, task, report)


def sync_checked_progress(workspace: Path, target: Path, report: Reporter) -> None:
    try:
        task_dir, task_id = exact_task_directory(target, workspace)
    except (OSError, ValueError) as exc:
        raise SyncRefusal(str(exc)) from exc
    _sync_progress(workspace, task_dir.parent.name, task_id, report, exact_target=task_dir)


def verified_aggregate(task_dir: Path, task_id: str) -> tuple[str, int]:
    checklist = task_dir / "checklist.md"
    try:
        content = read_creation_file(checklist)
    except UnicodeDecodeError as exc:
        raise SyncRefusal(f"Cannot decode {checklist}; save it as UTF-8 and retry.") from exc
    except (OSError, ValueError) as exc:
        raise SyncRefusal(f"Cannot read {checklist}: {exc}. Use a readable regular checklist, not a symlink.") from exc
    errors = verify_content(content, checklist, task_identity=(task_dir.parent.name, task_id))
    if errors:
        raise SyncRefusal(f"Checklist verification failed for {checklist}:\n" + "\n".join(errors))
    _, status, percent = checklist_state(content)
    return status, percent


def _sync_progress(
    workspace: Path, epic: str, task: str, report: Reporter, *, exact_target: Path | None = None,
) -> None:
    epic_dir = workspace / "epics" / epic
    if not epic_dir.is_dir():
        raise SyncRefusal(f"epic dir not found: {epic_dir}")

    index_path = epic_dir / "INDEX.md"
    try:
        task_id = normalize_selector(task)
        validate_unique_task_ids(epic_dir, index_path)
        task_dir = find_task_dir(epic_dir, task_id)
    except (ValueError, FileNotFoundError) as exc:
        raise SyncRefusal(str(exc)) from exc

    if exact_target is not None:
        if task_dir != exact_target:
            raise SyncRefusal(f"Task directory does not match the canonical folder: {exact_target}")
        agg = verified_aggregate(task_dir, task_id)
        report("verified", task_id)
    else:
        agg = task_aggregate(task_dir, report)
        if agg is None:
            report("missing-checklist", task_id)
            return
    task_status, task_pct = agg
    task_progress_bar = make_progress_bar(task_pct)
    report("task", task_id, task_progress_bar, task_status)

    index_lines = index_path.read_text().splitlines()
    index_lines, table_repaired = repair_index_table(index_lines)
    if table_repaired:
        report("blank-line-repair")
    try:
        index_lines, shape_repaired = canonicalize_task_table_shape(index_lines)
        task_row = (render_task_row(task_dir.name, task_id, task_progress_bar, task_status)
                    if exact_target is not None else format_task_index_row(task_dir, task_id, task_progress_bar, task_status))
        index_lines, row_changed = replace_task_row(index_lines, task_id, task_row)
    except ValueError as exc:
        raise SyncRefusal(str(exc)) from exc
    index_lines, status_removed = remove_status_lines(index_lines)
    row_inserted = False
    if not row_changed and not any(line == task_row for line in index_lines):
        try:
            index_lines, row_inserted = insert_task_row(index_lines, task_id, task_row)
        except ValueError as exc:
            raise SyncRefusal(str(exc)) from exc

    if row_changed or row_inserted or table_repaired or status_removed or shape_repaired:
        write_atomic(index_path, "\n".join(index_lines) + "\n")
        if status_removed:
            report("deprecated-status-removed")
        if row_inserted:
            report("index-row-inserted", task_id)
        report("index-done")

    all_tasks = build_task_list(epic_dir, report, verified={task_dir: agg} if exact_target is not None else None)

    readme = workspace / "README.md"
    summary = update_readme(readme.read_text().splitlines(), epic, all_tasks)
    if summary.inserted:
        report("readme-row-inserted", "perpetual" if summary.progress is None else "initiative", epic)
    if summary.changed:
        write_atomic(readme, "\n".join(summary.lines) + "\n")
        if summary.progress is None:
            report("perpetual-summary", summary.counter)
        else:
            report("initiative-summary", summary.progress, summary.status, summary.counter)
    report("readme-done")

    epic_md_path = epic_dir / "epic.md"
    if sync_status_line(epic_md_path, summary.status):
        report("epic-status", summary.status)
    report("epic-done")

    from pr_delivery_feedback import emit_task_advisories
    emit_task_advisories(task_dir, task_status)
