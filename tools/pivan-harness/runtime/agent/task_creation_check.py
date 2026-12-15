from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from checklist_rules import verify_content
from kanban_schema import ValidationError
from kanban_validation import validate_creation_configuration
from kanban_validation_files import creation_task_directory, read_creation_file
import plan_checklist_rules as split
from task_link_files import resolve_link
from task_link_rules import heading_anchors, link_destinations, relative_target


PACKET_FILES = ("checklist.md", "plan.md", "trace.md", "tech-spec.md", "friction.md")
INPUT_ERRORS = (OSError, ValueError, TypeError)


@dataclass(frozen=True)
class Check:
    name: str
    passed: bool
    diagnostics: list[str]


def checklist_check(task: Path) -> tuple[bool, list[str]]:
    path = task / "checklist.md"
    errors = verify_content(read_creation_file(path), path)
    return not errors, errors or ["checklist schema valid"]


def plan_check(task: Path) -> tuple[bool, list[str]]:
    checklist = read_creation_file(task / "checklist.md")
    errors = split.lint(read_creation_file(task / "plan.md"), split.checklist_items(checklist))
    return not errors, split.goal_warnings(checklist) + (errors or ["plan/checklist action-step split valid"])


def kanban_check(task: Path) -> tuple[bool, list[str]]:
    return True, [validate_creation_configuration(task, allow_creating=True)]


def check_file_links(source: Path, text: str, workspace: Path, anchors: dict[Path, set[str]]) -> list[str]:
    errors = []
    for number, destination in link_destinations(text):
        target = relative_target(destination)
        if target is None:
            continue
        relative, fragment = target
        try:
            path = resolve_link(source, relative, workspace)
            if fragment and path.suffix.lower() in {".md", ".markdown"}:
                if path not in anchors:
                    anchors[path] = heading_anchors(text if path == source else read_creation_file(path))
                if fragment not in anchors[path]:
                    raise ValueError(f"no heading matches #{fragment}")
        except INPUT_ERRORS as exc:
            errors.append(f"{source.name}:{number}: {destination!r}: {exc}")
    return errors


def link_check(task: Path) -> tuple[bool, list[str]]:
    errors = []
    anchors: dict[Path, set[str]] = {}
    for name in PACKET_FILES:
        source = task / name
        try:
            text = read_creation_file(source)
        except FileNotFoundError:
            continue
        except INPUT_ERRORS as exc:
            errors.append(f"{name}: {exc}")
            continue
        errors.extend(check_file_links(source, text, task.parents[2], anchors))
    return not errors, errors or ["relative links and heading anchors valid"]


def check_task(task: Path) -> list[Check]:
    if not task.is_absolute():
        raise ValidationError("task-creation-check requires an absolute task directory")
    task = creation_task_directory(task)
    results = []
    for name, run in (
        ("checklist", checklist_check),
        ("plan-checklist-lint", plan_check),
        ("kanban-json-validate", kanban_check),
        ("relative-links", link_check),
    ):
        try:
            passed, diagnostics = run(task)
        except INPUT_ERRORS as exc:
            passed, diagnostics = False, [str(exc)]
        results.append(Check(name, passed, diagnostics))
    return results
