from __future__ import annotations

import os
import re
from pathlib import Path

from task_ids import exact_task_directory
from trace_entry_rules import TraceError

EPIC_DIRECTORY = re.compile(r"E\d{4}-.+")


def workspace_root() -> Path:
    raw = os.environ.get("PIVAN_WORKSPACE_ROOT")
    if not raw:
        raise TraceError("selected Pivan workspace is unavailable")
    try:
        workspace = Path(raw).expanduser().resolve(strict=True)
    except OSError as exc:
        raise TraceError(f"selected Pivan workspace is invalid: {raw}") from exc
    if not workspace.is_dir():
        raise TraceError(f"selected Pivan workspace is not a directory: {workspace}")
    return workspace



def _decision_log_target(requested: Path, workspace: Path) -> tuple[Path, str | None]:
    lexical = Path(os.path.normpath(requested))
    epic_directory = _epic_root(lexical.parent, workspace)
    if epic_directory is None:
        raise TraceError(f"decisions.md belongs only at an epic root beside epic.md: {requested}")
    target = epic_directory / "decisions.md"
    exists = target.exists()
    if target.is_symlink() or (exists and not target.is_file()):
        raise TraceError(f"decision log is not a regular file: {requested}")
    epic_id = epic_directory.name.split("-", 1)[0]
    header = None if exists else f"\u2190 [epic](epic.md)\n\n# Decisions \u2014 {epic_id}\n\n"
    return target, header


def _epic_root(directory: Path, workspace: Path) -> Path | None:
    if not EPIC_DIRECTORY.fullmatch(directory.name) or directory.is_symlink():
        return None
    try:
        resolved = directory.resolve(strict=True)
    except OSError:
        return None
    if resolved.parent != workspace / "epics" or not (resolved / "epic.md").is_file():
        return None
    return resolved


def _refuse_epic_root_trace(requested: Path, workspace: Path) -> None:
    for path in (Path(os.path.normpath(requested)), requested.resolve()):
        if (path.name == "trace.md" and EPIC_DIRECTORY.fullmatch(path.parent.name)
                and path.parent.parent.resolve() == workspace / "epics"):
            raise TraceError(
                f"epic trace.md is retired; record epic decisions in {path.with_name('decisions.md')}"
            )


def _review_target(requested: Path, workspace: Path) -> tuple[Path, str | None]:
    try:
        folder, _ = exact_task_directory(requested.parent.resolve(strict=True), workspace)
    except (OSError, RuntimeError, ValueError) as exc:
        raise TraceError(f"review target is not in a workspace task folder: {requested}") from exc
    checklist = folder / "checklist.md"
    if checklist.is_symlink() or not checklist.is_file():
        raise TraceError(f"review target has no regular task checklist: {requested}")
    target = folder / "review.md"
    exists = target.exists()
    if target.is_symlink() or (exists and not target.is_file()):
        raise TraceError(f"review target is not a regular file: {requested}")
    header = None if exists else f"← [checklist](checklist.md)\n\n# Review — {folder.name}\n\n"
    return target, header


def trace_path(raw_path: Path, workspace: Path) -> tuple[Path, str | None]:
    requested = raw_path.expanduser()
    if requested.name not in {"trace.md", "review.md", "decisions.md"}:
        raise TraceError("target must be a file named trace.md, review.md or decisions.md")
    if not requested.is_absolute():
        requested = Path.cwd() / requested
    root = workspace.resolve(strict=True)
    if requested.name == "review.md":
        return _review_target(requested, root)
    if requested.name == "decisions.md":
        return _decision_log_target(requested, root)
    _refuse_epic_root_trace(requested, root)
    if not requested.exists() and not requested.is_symlink():
        raise TraceError(f"trace target does not exist: {raw_path}")
    try:
        resolved = requested.resolve(strict=True)
    except OSError as exc:
        raise TraceError(f"trace target does not exist: {raw_path}") from exc
    if not resolved.is_file():
        raise TraceError(f"trace target is not a file: {raw_path}")
    try:
        resolved.relative_to(root)
    except ValueError as exc:
        raise TraceError(f"trace target is outside the selected workspace: {raw_path}") from exc
    return resolved, None



def create_entry_file(target: Path, payload: bytes) -> None:
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    try:
        descriptor = os.open(target, flags, 0o644)
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(payload)
    except OSError as exc:
        raise TraceError(f"cannot create {target.name}: {target}") from exc



def read_body(body_file: Path) -> str:
    try:
        return body_file.expanduser().read_text(encoding="utf-8")
    except (OSError, UnicodeError) as exc:
        raise TraceError(f"cannot read UTF-8 body file: {body_file}") from exc


def append_bytes(target: Path, payload: bytes) -> None:
    with target.open("ab") as handle:
        handle.write(payload)
