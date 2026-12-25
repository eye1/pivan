from __future__ import annotations

import json
from pathlib import Path

import kanban_writer as writer
from git_mutation_lock import BACKGROUND, kanban_writer
from kanban_schema_runtime import checklist_status
from task_completion import read_regular
from task_scratch import session_protects, task_workspace

FIELD = "savedSessions"


def merge(current: list, incoming: list) -> list:
    named, unnamed = {}, []
    for entry in current:
        if isinstance(entry, dict) and isinstance(entry.get("file"), str):
            named[entry["file"]] = entry
        else:
            unnamed.append(entry)
    named.update({entry["file"]: entry for entry in incoming})
    return [named[name] for name in sorted(named)] + unnamed


def _write(task: Path, sessions: list) -> bool:
    path = task / "kanban.json"
    checklist = read_regular(task / "checklist.md")
    expected = read_regular(path)
    if checklist is None or expected is None:
        raise ValueError("task record is missing")
    metadata = json.loads(expected)
    status = checklist_status(path)
    lane = "Done" if status.startswith("✅") else "Cancelled" if status.startswith("❌") else None
    if (lane is None or metadata.get("currentLane") != lane
            or session_protects(metadata, checklist.decode("utf-8"))):
        raise ValueError("task is no longer finished")
    current = metadata.get(FIELD, [])
    if not isinstance(current, list):
        raise ValueError(f"{FIELD} is not a list")
    merged = merge(current, sessions)
    if merged == current:
        return False
    writer.write_metadata(path, {**metadata, FIELD: merged}, expected=expected)
    return True


def _save_task(workspace: Path, item: dict) -> bool:
    task = Path(item["taskPath"])
    task_workspace(task, workspace)
    with kanban_writer(task, wait=BACKGROUND, keep_folder=False):
        return _write(task, item["sessions"])


def save(workspace: Path, batch: str) -> dict:
    written, skipped = 0, []
    for item in json.loads(batch)["tasks"]:
        try:
            written += _save_task(workspace, item)
        except (OSError, RuntimeError, SystemExit, ValueError) as error:
            skipped.append({"taskPath": item["taskPath"], "reason": str(error)[:300]})
    return {"written": written, "skipped": skipped}
