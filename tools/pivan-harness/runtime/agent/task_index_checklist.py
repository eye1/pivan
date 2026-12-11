from pathlib import Path

from checklist_dependencies import blocker_refs, status_with_blockers
from checklist_progress import derived_progress_percent, task_status
from task_index_rules import clean_status


class MissingChecklistStatus(ValueError):
    pass


def checklist_state(content: str, *, audit: bool = False) -> tuple[str, str, int]:
    status = task_status(content)
    pct = derived_progress_percent(content)
    if not status:
        raise MissingChecklistStatus
    status = clean_status(status, audit=audit)
    return status, status_with_blockers(status, blocker_refs(content.splitlines())), pct


def read_checklist_state(path: Path, *, audit: bool = False) -> tuple[str, str, int]:
    return checklist_state(path.read_text(), audit=audit)
