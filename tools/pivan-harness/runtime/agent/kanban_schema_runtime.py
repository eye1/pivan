from functools import partial
from pathlib import Path

import kanban_schema
from kanban_classification import classification_issue
from kanban_schema import CURRENT_LANES as CURRENT_LANES, SCHEDULER_STATES as SCHEDULER_STATES
from kanban_schema import ValidationError as ValidationError


def validate_merge_delegation(value):
    from merge_delegation import validate

    validate(value)


def validator_for(schema):
    return partial(schema.validate, classify=classification_issue, validate_merge_delegation=validate_merge_delegation)


validate = validator_for(kanban_schema)


def checklist_status(kanban_path: Path) -> str:
    checklist = kanban_path.with_name("checklist.md")
    try:
        lines = checklist.read_text().splitlines()
    except OSError:
        return ""
    statuses = [line[len("## Status:"):].strip() for line in lines if line.startswith("## Status:")]
    return statuses[0] if len(statuses) == 1 else ""


def lifecycle_profile(kanban_path: Path) -> str:
    status = checklist_status(kanban_path)
    return kanban_schema.profile_for_status(status)
