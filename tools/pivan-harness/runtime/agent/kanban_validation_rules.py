import re
from pathlib import PurePath
from typing import Any

ACTIVE_LOCK_LANES = {"Intake", "Coding", "QA", "Review/PR", "Integrate"}
CREATION_DEFAULTS = 'Normal new-task defaults: modeType=Dispatcher-managed, autonomyLevel=A3; preserve explicit supported choices, saved gates and all execution controls. This check does not authorize Start.'


def is_scratch_kanban_path(path: PurePath, scratch_dir: str) -> bool:
    if path.name != "kanban.json":
        return False
    parts = path.parts
    for index, part in enumerate(parts):
        if (part == scratch_dir and len(parts) > index + 3
                and re.fullmatch(r"E[0-9]{4}", parts[index + 1])
                and re.fullmatch(r"T(?!0000)[0-9]{4}", parts[index + 2])):
            return True
        if part not in {"tmp", "smoke-workspace"}:
            continue
        if any(re.fullmatch(r"T(?!0000)[0-9]{4}(?:-.+)?", ancestor) for ancestor in parts[:index]):
            return True
    return False


def task_dir_for_kanban(path: PurePath) -> PurePath | None:
    if path.name != "kanban.json":
        return None
    task_dir = path.parent
    if not re.match(r"^T(?!0000)[0-9]{4}-", task_dir.name):
        return None
    if not re.match(r"^E\d{4}-", task_dir.parent.name):
        return None
    if task_dir.parent.parent.name != "epics":
        return None
    return task_dir


def task_label(task_dir: PurePath) -> str:
    task_id = task_dir.name.split("-", 1)[0]
    epic = task_dir.parent.name.split("-", 1)[0]
    return f"{epic}/{task_id}"


def path_is_relative_to(path: PurePath, base: PurePath) -> bool:
    try:
        path.relative_to(base)
    except ValueError:
        return False
    return True


def lock_state(data: Any) -> tuple[str, str, str]:
    lane = str(data.get("currentLane") or "") if isinstance(data, dict) else ""
    substate = str(data.get("substate") or "") if isinstance(data, dict) else ""
    scheduler = data.get("scheduler") if isinstance(data, dict) and isinstance(data.get("scheduler"), dict) else {}
    return lane, substate, str(scheduler.get("runState") or "")


def retains_lock(lane: str, substate: str, status: str, profile: str) -> bool:
    return (lane in ACTIVE_LOCK_LANES
            and ((profile == "active" and status == "🟡 In progress") or status == "🔴 Blocked")
            and "done evidence pending" not in substate.lower())


def lock_fields(raw, lock_path, error):
    if not isinstance(raw, dict):
        raise error(f"malformed task lock at {lock_path}: expected object")
    owner = raw.get("owner")
    started = raw.get("started")
    if not isinstance(owner, str) or not owner.strip():
        raise error(f"malformed task lock at {lock_path}: missing owner")
    if not isinstance(started, str) or not started.strip():
        raise error(f"malformed task lock at {lock_path}: missing started")
    return owner.strip(), started.strip()


def creation_profile(checklist: str, *, allow_creating: bool = False) -> str | None:
    statuses = re.findall(r"^## Status:[ 	]*(.+)$", checklist, re.MULTILINE)
    creation = re.findall(r"^\*\*Task creation state:\*\*[ 	]*(.+)$", checklist, re.MULTILINE)
    accepted = (["finalized"], ["creating"]) if allow_creating else (["finalized"],)
    if creation not in accepted or statuses not in (["🟡 Not started"], ["🔴 Blocked"]):
        return None
    return "not-started" if statuses == ["🟡 Not started"] else "strict"


def creation_defects(data):
    defects = []
    if data["modeType"] != "Dispatcher-managed":
        defects.append("modeType must be Dispatcher-managed")
    autonomy = re.search(r"A([0-9])", data["autonomyLevel"] or "", re.IGNORECASE)
    if autonomy is None or int(autonomy[1]) < 1:
        defects.append("autonomyLevel must satisfy the existing A1-or-higher Start policy")
    return defects
