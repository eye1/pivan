import json

from task_ready_io import consumed_text, kanban_present, lock_present
from task_ready_policy import (
    target_digest, validate_checklist, validate_kanban, validate_target_parts, validate_target_path,
)


def verify(task, workspace):
    workspace = workspace.resolve(strict=True)
    absolute = task.absolute()
    task = task.resolve(strict=True)
    validate_target_path(absolute == task and task.is_relative_to(workspace))
    validate_target_parts(task.relative_to(workspace).parts)
    if not task.is_dir():
        raise ValueError("task target must be a directory")
    identity = task.stat()
    checklist = consumed_text(task / "checklist.md")
    validate_checklist(checklist)
    if lock_present(task):
        raise ValueError("task is already locked")
    kanban = task / "kanban.json"
    if kanban_present(kanban):
        validate_kanban(json.loads(consumed_text(kanban)))
    current = task.stat()
    if task.resolve(strict=True) != task or (current.st_dev, current.st_ino) != (identity.st_dev, identity.st_ino):
        raise ValueError("task directory replaced during verification")
    return target_digest(task, identity.st_dev, identity.st_ino)
