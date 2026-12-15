from __future__ import annotations

from pathlib import Path
import re

from task_ids import validate_epic_ids
from task_stub_files import canonical_path, create_task_directory, is_directory, read_index_rows, reservation_lock, task_dirs_by_id
from task_stub_rules import ReservationError, duplicate_ids, format_duplicate_error, next_task_id, validate_slug


def validate_epic_path(epic_dir: Path) -> Path:
    epic_dir = canonical_path(epic_dir)
    if not is_directory(epic_dir):
        raise ReservationError(f"Invalid epic path: {epic_dir} is not a directory")
    if not re.match(r"^E\d{4}-", epic_dir.name):
        raise ReservationError(f"Invalid epic path: {epic_dir} is not an E000N-* epic directory")
    return epic_dir


def validate_unique_task_ids(epic_dir: Path) -> None:
    try:
        validate_epic_ids(epic_dir)
    except ValueError as exc:
        raise ReservationError(str(exc)) from exc
    folder_duplicates = duplicate_ids(task_dirs_by_id(epic_dir))
    index_duplicates = duplicate_ids(read_index_rows(epic_dir / "INDEX.md"))
    if folder_duplicates or index_duplicates:
        raise ReservationError(format_duplicate_error(epic_dir, folder_duplicates, index_duplicates))


def allocate_next_task_id(epic_dir: Path) -> str:
    validate_unique_task_ids(epic_dir)
    ids = set(task_dirs_by_id(epic_dir))
    ids.update(read_index_rows(epic_dir / "INDEX.md"))
    return next_task_id(ids)


def reserve(epic_path: Path, slug: str, *, workspace: Path, before_create=None) -> dict[str, str]:
    slug = validate_slug(slug)
    epic_dir = validate_epic_path(epic_path)
    with reservation_lock(epic_dir, workspace) as verify:
        validate_unique_task_ids(epic_dir)
        task_id = allocate_next_task_id(epic_dir)
        task_dir = epic_dir / f"{task_id}-{slug}"
        reservation = {"task_id": task_id, "task_dir": str(task_dir),
                       "version": None, "version_dir": str(task_dir)}
        if before_create is not None:
            verify()
            before_create(reservation)
        verify()
        try:
            create_task_directory(task_dir)
        except FileExistsError as exc:
            raise ReservationError(f"Target task folder already exists: {task_dir}") from exc
        except OSError as exc:
            raise ReservationError(f"Could not create target task folder {task_dir}: {exc}") from exc
        return {"task_id": task_id, "task_dir": str(task_dir), "version": None, "version_dir": str(task_dir)}
