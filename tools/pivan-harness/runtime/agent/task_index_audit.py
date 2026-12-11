from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from atomic_write import write_atomic
from task_ids import validate_epic_ids
from task_index_checklist import MissingChecklistStatus, read_checklist_state
from task_index_rules import (
    TASK_DIR_RE, ExpectedTask, IndexRow, Issue, TaskTableError,
    checklist_link, compare_index_rows, make_progress_bar, orphan_issues,
    parse_index_rows, rebuilt_index, task_sort_key,
)


@dataclass(frozen=True)
class ScopeTarget:
    epic_dir: Path
    task_ids: frozenset[str] | None
    include_orphans: bool


class AuditError(RuntimeError):
    pass


def expected_task(task_dir: Path) -> ExpectedTask | None:
    match = TASK_DIR_RE.match(task_dir.name)
    if not match:
        return None
    checklist = task_dir / "checklist.md"
    if not checklist.is_file():
        return None
    try:
        status, display_status, pct = read_checklist_state(checklist, audit=True)
    except MissingChecklistStatus as exc:
        raise AuditError(f"{checklist}: missing Status line") from exc
    return ExpectedTask(match[1], checklist_link(task_dir.name), make_progress_bar(pct), status, display_status)


def read_index_rows(index_path: Path) -> tuple[list[str], int, int, dict[str, IndexRow], list[Issue]]:
    try:
        validate_epic_ids(index_path.parent)
    except ValueError as exc:
        raise AuditError(str(exc)) from exc
    lines = index_path.read_text().splitlines()
    try:
        return (lines, *parse_index_rows(lines, index_path.parent.name))
    except TaskTableError as exc:
        detail = "malformed task table header/separator" if exc.malformed else "canonical task table not found"
        raise AuditError(f"{index_path}: {detail}") from exc


def expected_tasks(epic_dir: Path) -> dict[str, ExpectedTask]:
    result: dict[str, ExpectedTask] = {}
    for task_dir in sorted(epic_dir.iterdir() if epic_dir.is_dir() else []):
        if not task_dir.is_dir() or not TASK_DIR_RE.match(task_dir.name):
            continue
        expected = expected_task(task_dir)
        if expected is None:
            continue
        if expected.task_id in result:
            raise AuditError(f"{epic_dir}: duplicate task directory ID {expected.task_id}")
        result[expected.task_id] = expected
    return dict(sorted(result.items(), key=lambda item: task_sort_key(item[0])))


def audit_epic(
    epic_dir: Path,
    task_ids: frozenset[str] | None = None,
    *,
    include_orphans: bool = True,
) -> list[Issue]:
    index_path = epic_dir / "INDEX.md"
    if not index_path.is_file():
        return [Issue("MISSING_INDEX", epic_dir.name, "-", "")]

    expected = expected_tasks(epic_dir)
    _, _, _, rows, parse_issues = read_index_rows(index_path)
    issues = compare_index_rows(epic_dir.name, expected, rows, parse_issues, task_ids)
    if include_orphans:
        task_dirs = {
            path.name.split("-", 1)[0] for path in epic_dir.iterdir()
            if path.is_dir() and TASK_DIR_RE.match(path.name)
        }
        issues.extend(orphan_issues(epic_dir.name, rows, task_dirs))

    return sorted(issues, key=lambda issue: (issue.epic, issue.task_id, issue.kind, issue.detail))


def repair_epic(epic_dir: Path) -> bool:
    index_path = epic_dir / "INDEX.md"
    if not index_path.is_file():
        raise AuditError(f"{index_path}: missing")
    expected = expected_tasks(epic_dir)
    lines, header_idx, table_end, _, _ = read_index_rows(index_path)
    repaired = rebuilt_index(lines, header_idx, table_end, expected)
    if repaired == lines:
        return False
    write_atomic(index_path, "\n".join(repaired) + "\n")
    return True


def epic_dirs(root: Path, selector: str | None) -> list[Path]:
    epics_root = root / "epics"
    all_epics = sorted(
        path for path in epics_root.iterdir() if path.is_dir() and re.match(r"^E\d{4}-", path.name)
    )
    if selector is None:
        return all_epics
    exact = [path for path in all_epics if path.name == selector]
    if exact:
        return exact
    prefix = [path for path in all_epics if path.name.startswith(selector)]
    if len(prefix) == 1:
        return prefix
    if not prefix:
        raise AuditError(f"No epic matches --epic {selector!r}")
    raise AuditError(f"Ambiguous --epic {selector!r}: {', '.join(path.name for path in prefix)}")


def scope_path(root: Path, raw: str) -> Path:
    value = raw.strip()
    if not value:
        raise AuditError("empty --scope value")
    candidate = Path(value)
    candidates = [candidate] if candidate.is_absolute() else [root / candidate, root / "epics" / candidate]
    for path in candidates:
        if path.exists():
            return path.resolve()
    if not candidate.is_absolute() and "/" not in value and re.match(r"^E\d{4}", value):
        matches = epic_dirs(root, value)
        if len(matches) == 1:
            return matches[0].resolve()
    raise AuditError(f"No epic/task path matches --scope {raw!r}")


def scope_target_from_path(root: Path, path: Path) -> tuple[Path, str | None]:
    epics_root = (root / "epics").resolve()
    try:
        rel = path.resolve().relative_to(epics_root)
    except ValueError as exc:
        raise AuditError(f"--scope path must be under epics/: {path}") from exc
    if not rel.parts or not re.match(r"^E\d{4}-", rel.parts[0]):
        raise AuditError(f"--scope path must name an epic/task under epics/: {path}")
    epic_dir = epics_root / rel.parts[0]
    if not epic_dir.is_dir():
        raise AuditError(f"--scope epic does not exist: {epic_dir}")
    if len(rel.parts) >= 2 and TASK_DIR_RE.match(rel.parts[1]):
        return epic_dir, rel.parts[1].split("-", 1)[0]
    return epic_dir, None


def scope_targets(root: Path, scope_values: list[str]) -> list[ScopeTarget]:
    scoped: dict[Path, frozenset[str] | None] = {}
    include_orphans: dict[Path, bool] = {}
    for raw in scope_values:
        path = scope_path(root, raw)
        epic_dir, task_id = scope_target_from_path(root, path)
        if task_id is None:
            scoped[epic_dir] = None
            include_orphans[epic_dir] = True
            continue
        current = scoped.get(epic_dir)
        if current is None and epic_dir in scoped:
            continue
        task_ids = set(current or [])
        task_ids.add(task_id)
        scoped[epic_dir] = frozenset(task_ids)
        include_orphans.setdefault(epic_dir, False)
    return [
        ScopeTarget(epic_dir, task_ids, include_orphans.get(epic_dir, False) if task_ids is not None else True)
        for epic_dir, task_ids in sorted(scoped.items(), key=lambda item: item[0].name)
    ]


def audit(root: Path, selector: str | None = None, scope: list[str] | None = None) -> list[Issue]:
    if selector is not None and scope is not None:
        raise AuditError("choose either --epic or --scope, not both")
    issues: list[Issue] = []
    if scope is not None:
        for target in scope_targets(root, scope):
            issues.extend(audit_epic(target.epic_dir, target.task_ids, include_orphans=target.include_orphans))
    else:
        for epic_dir in epic_dirs(root, selector):
            issues.extend(audit_epic(epic_dir))
    return sorted(issues, key=lambda issue: issue.format())


def repair(root: Path, selector: str | None = None, scope: list[str] | None = None) -> list[str]:
    if selector is not None and scope is not None:
        raise AuditError("choose either --epic or --scope, not both")
    changed: list[str] = []
    epic_paths = (
        [target.epic_dir for target in scope_targets(root, scope)]
        if scope is not None
        else epic_dirs(root, selector)
    )
    for epic_dir in dict.fromkeys(epic_paths):
        if repair_epic(epic_dir):
            changed.append(epic_dir.name)
    return changed


@dataclass(frozen=True)
class RepairResult:
    changed: list[str]
    remaining: list[Issue]


def audit_and_repair(
    root: Path,
    selector: str | None,
    scope: list[str] | None,
    on_audit: Callable[[list[Issue]], None],
) -> RepairResult:
    on_audit(audit(root, selector, scope))
    changed = repair(root, selector, scope)
    remaining = audit(root, selector, scope)
    return RepairResult(changed, remaining)
