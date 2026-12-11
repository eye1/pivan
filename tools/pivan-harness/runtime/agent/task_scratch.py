from datetime import datetime, timedelta, timezone
from pathlib import Path
import json
import os
import re
import stat

if "WORKSPACE_SCRATCH_DIR" not in globals():
    from scratch_layout import WORKSPACE_SCRATCH_DIR

EPIC_ID = re.compile(r"^E[0-9]{4}-.+$")
TASK_ID = re.compile(r"^T(?!0000)[0-9]{4}-.+$")
EXCEPTIONS = Path(WORKSPACE_SCRATCH_DIR) / "task-scratch-legacy.json"
ACTIVE_DISPATCHER_STATES = (
    "queued", "preflight", "starting", "running", "pausing", "stopping", "handoff-writing",
)
TERMINAL_HEARTBEAT_WINDOW = timedelta(hours=6)
BULK_NAMES = frozenset(("node_modules", ".next", "target", "dist", "build", ".build", "DerivedData"))


def rebuildable_bulk(name, marker_mode):
    if name in BULK_NAMES:
        return True
    marker, matches = ("Contents", stat.S_ISDIR) if name.endswith(".app") else ("pyvenv.cfg", stat.S_ISREG)
    return matches(marker_mode(marker)) or (
        stat.S_ISDIR(marker_mode("registry")) and stat.S_ISREG(marker_mode(".package-cache"))
    )


def no_symlink_components(path, root):
    path, root = Path(path), Path(root)
    relative = path.relative_to(root)
    current = root
    for part in (None, *relative.parts):
        if part is not None:
            current = current / part
        if current.is_symlink():
            raise ValueError(f"symlink component is unsafe: {current}")


def task_workspace(task, workspace=None):
    task = Path(os.path.abspath(task))
    if not TASK_ID.fullmatch(task.name) or not EPIC_ID.fullmatch(task.parent.name):
        raise ValueError(f"expected canonical Edddd/Tdddd task identity: {task}")
    root = task.parents[2] if workspace is None else Path(os.path.abspath(workspace))
    if task.parent.parent != root / "epics":
        raise ValueError(f"task is outside selected workspace epics: {task}")
    no_symlink_components(task, root)
    if (task / "checklist.md").is_symlink():
        raise ValueError(f"symlinked task checklist: {task}")
    if not (task / "checklist.md").is_file():
        raise ValueError(f"missing task checklist: {task}")
    return root


def task_scratch_path(task, workspace=None, create=False, *, category=None):
    if category is not None:
        from task_scratch_categories import resolve
        return resolve(task, category, workspace, create=create)
    task = Path(os.path.abspath(task))
    root = task_workspace(task, workspace)
    scratch = root / WORKSPACE_SCRATCH_DIR / task.parent.name[:5] / task.name[:5]
    no_symlink_components(scratch, root)
    if create:
        scratch.mkdir(mode=0o700, parents=True, exist_ok=True)
        no_symlink_components(scratch, root)
    return scratch


def path_identity(path):
    info = Path(path).lstat()
    return [info.st_dev, info.st_ino, stat.S_IFMT(info.st_mode), getattr(info, "st_birthtime", None)]


def same_object(recorded, current):
    return (isinstance(recorded, list) and isinstance(current, list) and len(recorded) == len(current) == 4
            and all(type(item) is int for item in recorded[:3]) and recorded[1:3] == current[1:3]
            and (recorded[3] is None or current[3] is None or recorded[3] == current[3]))


def checklist_status(checklist):
    statuses = re.findall(r"^(?:## Status:|\*\*Status:\*\*)[^\S\n]*([^\n]*)$", checklist, re.M)
    return statuses[0] if len(statuses) == 1 else None


def session_protects(metadata, checklist, *, now=None):
    scheduler = metadata.get("scheduler") or {}
    state = scheduler.get("runState")
    if checklist_status(checklist) not in ("✅ Done", "❌ Cancelled"):
        return bool(metadata.get("ownerSession")) or state not in (None, "succeeded", "stopped", "cancelled")
    heartbeat = scheduler.get("lastHeartbeat")
    if state not in ACTIVE_DISPATCHER_STATES or not isinstance(heartbeat, str):
        return False
    try:
        at = datetime.fromisoformat(heartbeat.replace("Z", "+00:00"))
    except ValueError:
        return False
    return at.tzinfo is not None and at >= (now or datetime.now(timezone.utc)) - TERMINAL_HEARTBEAT_WINDOW


def protected_reason(task):
    task = Path(task)
    if os.path.lexists(task / ".lock"):
        return "execution lock present"
    try:
        text = (task / "checklist.md").read_text(encoding="utf-8")
        if checklist_status(text) not in ("✅ Done", "❌ Cancelled"):
            return "unfinished or ambiguous checklist status"
        path = task / "kanban.json"
        if path.is_symlink():
            return "symlinked Kanban metadata"
        if path.exists():
            data = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(data, dict) or data.get("schemaVersion") != 1:
                return "malformed Kanban metadata"
            scheduler = data.get("scheduler") or {}
            if not isinstance(scheduler, dict):
                return "malformed scheduler metadata"
            if session_protects(data, text):
                return "live or unresolved session/scheduler"
            if (data.get("remoteCi") or {}).get("activeRequests"):
                return "unresolved Remote CI work"
            if data.get("currentLane") not in (None, "Done"):
                return "nonterminal Kanban lane conflicts with checklist"
    except (OSError, ValueError, TypeError, AttributeError):
        return "unreadable or malformed task state"
    return None


def known_task_status(task):
    try:
        text = (Path(task) / "checklist.md").read_text(encoding="utf-8")
        statuses = re.findall(r"^(?:## Status:|\*\*Status:\*\*)\s*(.+)$", text, re.M)
        return len(statuses) == 1 and statuses[0] in (
            "🟡 Not started", "🟡 In progress", "🔴 Blocked", "✅ Done", "❌ Cancelled")
    except OSError:
        return False


def legacy_exception(task):
    task = Path(task)
    try:
        root = task_workspace(task)
        path = root / EXCEPTIONS
        no_symlink_components(path, root)
        data = json.loads(path.read_text(encoding="utf-8"))
        if data.get("schemaVersion") != 1 or data.get("workspace") != str(root):
            return False
        record = data.get("entries", {}).get(str(task.relative_to(root)))
        if not isinstance(record, dict) or not known_task_status(task) or not protected_reason(task):
            return False
        legacy = task / "tmp"
        return same_object(record.get("identity"), path_identity(legacy)) and not legacy.is_symlink()
    except (OSError, ValueError, TypeError, AttributeError):
        return False


def legacy_scratch_diagnostics(task):
    legacy = Path(task) / "tmp"
    if not os.path.lexists(legacy):
        return []
    if legacy_exception(task):
        print(f"Legacy scratch exception (pending quiescence): {legacy}")
        return []
    return [f"{legacy}: forbidden task-local scratch; use {task_scratch_path(task)}. "
            "Move any still-needed files there by hand and remove the task-local tmp/ folder."]
