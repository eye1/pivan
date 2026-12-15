import json
import os
import re
import stat
from pathlib import Path

import kanban_validation_rules as rules
from kanban_schema import ValidationError
from task_scratch import WORKSPACE_SCRATCH_DIR


def workspace_root_for(root: Path) -> Path:
    """The scan root itself, or the workspace above it when the root sits inside that workspace's `epics/` tree."""
    start = root.parent if root.is_file() else root
    for candidate in start.parents:
        if candidate.name == "epics" and candidate.parent.is_dir():
            return candidate.parent
    return start


def is_scratch_kanban_path(path: Path, workspace: Path) -> bool:
    """Classify scratch from the path inside the selected workspace, never from its absolute location."""
    try:
        relative = path.relative_to(workspace)
    except ValueError:
        relative = path
    return rules.is_scratch_kanban_path(relative, WORKSPACE_SCRATCH_DIR)


def paths_for(root: Path) -> list[Path]:
    if root.is_file():
        return [root]
    workspace = workspace_root_for(root)
    pattern = "epics/*/T*/kanban.json" if (root / "epics").is_dir() else "**/kanban.json"
    return sorted(path for path in root.glob(pattern) if not is_scratch_kanban_path(path, workspace))


def ignored_scratch_paths_for(root: Path) -> list[Path]:
    if root.is_file():
        return []
    workspace = workspace_root_for(root)
    pattern = "epics/**/kanban.json" if (root / "epics").is_dir() else "**/kanban.json"
    return sorted(path for path in root.glob(pattern) if is_scratch_kanban_path(path, workspace))


def scope_roots_for_values(root: Path, scope_values: list[str]) -> list[Path]:
    scope_roots: list[Path] = []
    for value in scope_values:
        if not value:
            continue
        candidate = Path(value)
        if not candidate.is_absolute():
            if re.match(r"^E\d{4}-", value):
                candidate = root / "epics" / value
            else:
                candidate = root / value
        if candidate.name in {"kanban.json", "checklist.md", ".lock"}:
            candidate = candidate.parent
        scope_roots.append(candidate.resolve(strict=False))
    return scope_roots


def creation_task_directory(task_dir: Path) -> Path:
    target = task_dir.absolute()
    if (target != target.resolve(strict=True) or not target.is_dir()
            or rules.task_dir_for_kanban(target / "kanban.json") is None):
        raise ValidationError("--creation-ready requires one exact canonical epics/E000N-slug/TNNNN-slug directory without symlinks")
    return target


def read_creation_file(path: Path) -> str:
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, encoding="utf-8") as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise ValidationError(f"{path.name} must be a regular file")
        return stream.read()


def lock_details(lock_path: Path) -> tuple[str, str]:
    try:
        raw = json.loads(lock_path.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        raise ValidationError(f"malformed task lock at {lock_path}: {exc}") from exc
    return rules.lock_fields(raw, lock_path, ValidationError)


def task_in_scope(task_dir: Path, scope_roots: list[Path] | None) -> bool:
    if scope_roots is None:
        return True
    task_path = task_dir.resolve(strict=False)
    return any(rules.path_is_relative_to(task_path, scope_root) for scope_root in scope_roots)


def selected_runtime_root(own_root: Path) -> Path:
    return Path(os.environ.get("PIVAN_HARNESS_RUNTIME_ROOT", own_root))
