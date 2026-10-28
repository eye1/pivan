#!/usr/bin/env python3
"""Audit and repair epic INDEX.md task rows against checklist state.

The INDEX.md task table is generated state. This script compares each epic's
canonical task table with the actual root checklist.md files under task folders
and reports deterministic inconsistencies. With --repair it rewrites the table
body using the canonical row format used by rh-sync-progress.py.
"""

from __future__ import annotations

import argparse
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path
import workspace_effects

from task_ids import validate_epic_ids
from checklist_progress import derived_progress_percent, task_status
from checklist_dependencies import blocker_refs, status_with_blockers

ROOT = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", Path.cwd())).resolve()
EPICS = ROOT / "epics"

TASK_TABLE_HEADER = "| # | Slug | Progress | Status |"
TASK_TABLE_SEPARATOR = "|---|---|---|---|"
TASK_TABLE_HEADER_RE = re.compile(
    r"^\|\s*#\s*\|\s*(?:Slug|Task)\s*\|\s*(?:(?:Checklist|Versions)\s*\|\s*)?Progress\s*\|\s*Status\s*\|\s*$"
)
TASK_TABLE_SEPARATOR_RE = re.compile(r"^\|\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*){3,4}\|\s*$")
TASK_DIR_RE = re.compile(r"^(T(?!0000)[0-9]{4})-")
TASK_ROW_RE = re.compile(r"^\|\s*(T(?!0000)[0-9]{4})\s*\|")
STATUS_EMOJIS = "✅🟡🔴🔵⛔❌📋❓"


@dataclass(frozen=True)
class ExpectedTask:
    task_id: str
    task_dir: Path
    slug: str
    slug_link: str
    progress_bar: str
    status: str  # Canonical lifecycle value for severity decisions.
    display_status: str

    @property
    def row(self) -> str:
        return f"| {self.task_id} | {self.slug_link} | {self.progress_bar} | {self.display_status} |"


@dataclass(frozen=True)
class IndexRow:
    task_id: str
    line_no: int
    line: str
    slug_cell: str
    legacy_checklist_cell: str | None
    progress_cell: str
    status_cell: str


@dataclass(frozen=True)
class ScopeTarget:
    epic_dir: Path
    task_ids: frozenset[str] | None
    include_orphans: bool


@dataclass(frozen=True)
class Issue:
    kind: str
    epic: str
    task_id: str
    detail: str
    fatal: bool = True

    def format(self) -> str:
        return f"{self.kind} {self.epic} {self.task_id} {self.detail}".rstrip()


class AuditError(RuntimeError):
    pass


def make_progress_bar(pct: int) -> str:
    filled = round(pct / 10)
    return f"{'■' * filled}{'□' * (10 - filled)} {pct:3d}%"


def clean_status(status: str) -> str:
    """Strip extra description noise, keeping the canonical emoji + keyword."""
    normalize = {"Closed": "Done", "Code complete": "In progress"}
    separators = [" — ", "— ", " —", ";", "(", ":"]
    match = re.match(rf"^([{STATUS_EMOJIS}]\S*)\s+(.+)$", status)
    if not match:
        return status
    emoji, rest = match.group(1), match.group(2)
    cut = len(rest)
    for sep in separators:
        idx = rest.find(sep)
        if 0 < idx < cut:
            cut = idx
    keyword = normalize.get(rest[:cut].strip(), rest[:cut].strip())
    return f"{emoji} {keyword}"


def read_checklist_state(checklist: Path) -> tuple[str, str, int]:
    """Return canonical lifecycle status, dependency-aware display and progress."""
    content = checklist.read_text()
    status = task_status(content)
    pct = derived_progress_percent(content)
    if not status:
        raise AuditError(f"{checklist}: missing Status line")
    status = clean_status(status)
    display_status = status_with_blockers(status, blocker_refs(content.splitlines()))
    return status, display_status, pct



def task_sort_key(task_id: str) -> tuple[int, str]:
    return int(task_id[1:]), task_id



def expected_task(task_dir: Path) -> ExpectedTask | None:
    match = TASK_DIR_RE.match(task_dir.name)
    if not match:
        return None
    checklist = task_dir / "checklist.md"
    if not checklist.is_file():
        return None

    task_id = match.group(1)
    status, display_status, pct = read_checklist_state(checklist)
    progress_bar = make_progress_bar(pct)
    slug = task_dir.name.split("-", 1)[1] if "-" in task_dir.name else task_dir.name
    checklist_href = f"{task_dir.name}/checklist.md"
    return ExpectedTask(
        task_id=task_id,
        task_dir=task_dir,
        slug=slug,
        slug_link=f"[{slug}]({checklist_href})",
        progress_bar=progress_bar,
        status=status,
        display_status=display_status,
    )


def find_task_table_bounds(lines: list[str], index_path: Path) -> tuple[int, int]:
    for header_idx, line in enumerate(lines):
        if TASK_TABLE_HEADER_RE.match(line.strip()):
            separator_idx = header_idx + 1
            if separator_idx >= len(lines) or not TASK_TABLE_SEPARATOR_RE.match(lines[separator_idx].strip()):
                raise AuditError(f"{index_path}: malformed task table header/separator")
            table_end = separator_idx + 1
            while table_end < len(lines) and lines[table_end].strip().startswith("|"):
                table_end += 1
            return header_idx, table_end
    raise AuditError(f"{index_path}: canonical task table not found")


def split_table_cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def parse_index_rows(index_path: Path) -> tuple[list[str], int, int, dict[str, IndexRow], list[Issue]]:
    try:
        validate_epic_ids(index_path.parent)
    except ValueError as exc:
        raise AuditError(str(exc)) from exc
    lines = index_path.read_text().splitlines()
    header_idx, table_end = find_task_table_bounds(lines, index_path)
    rows: dict[str, IndexRow] = {}
    issues: list[Issue] = []
    header_cells = split_table_cells(lines[header_idx])
    if header_cells != ["#", "Slug", "Progress", "Status"]:
        issues.append(
            Issue(
                "TASK_TABLE_SHAPE_MISMATCH",
                index_path.parent.name,
                "-",
                "expected='| # | Slug | Progress | Status |'",
            )
        )
    for idx in range(header_idx + 2, table_end):
        line = lines[idx]
        match = TASK_ROW_RE.match(line.strip())
        if not match:
            continue
        task_id = match.group(1)
        cells = split_table_cells(line)
        if len(cells) == 4:
            slug_cell, progress_cell, status_cell = cells[1], cells[2], cells[3]
            legacy_checklist_cell = None
        elif len(cells) == 5:
            slug_cell, legacy_checklist_cell, progress_cell, status_cell = cells[1], cells[2], cells[3], cells[4]
            issues.append(
                Issue(
                    "TASK_TABLE_SHAPE_MISMATCH",
                    index_path.parent.name,
                    task_id,
                    f"line={idx + 1} legacy_checklist_cell={legacy_checklist_cell!r}",
                )
            )
        else:
            issues.append(
                Issue("MALFORMED_ROW", index_path.parent.name, task_id, f"line={idx + 1}")
            )
            continue
        if task_id in rows:
            issues.append(
                Issue("DUPLICATE_ROW", index_path.parent.name, task_id, f"line={idx + 1}")
            )
            continue
        rows[task_id] = IndexRow(
            task_id=task_id,
            line_no=idx + 1,
            line=line,
            slug_cell=slug_cell,
            legacy_checklist_cell=legacy_checklist_cell,
            progress_cell=progress_cell,
            status_cell=status_cell,
        )
    return lines, header_idx, table_end, rows, issues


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
    if task_ids is not None:
        expected = {task_id: task for task_id, task in expected.items() if task_id in task_ids}
    _, _, _, rows, parse_issues = parse_index_rows(index_path)
    issues = [
        issue for issue in parse_issues
        if task_ids is None or issue.task_id in task_ids
    ]

    for task_id, task in expected.items():
        row = rows.get(task_id)
        if row is None:
            issues.append(Issue("MISSING_ROW", epic_dir.name, task_id, f"expected={task.row}"))
            continue
        if row.slug_cell != task.slug_link:
            issues.append(
                Issue(
                    "VERSION_LINK_MISMATCH",
                    epic_dir.name,
                    task_id,
                    f"slug_found={row.slug_cell!r} slug_expected={task.slug_link!r}",
                )
            )
        if row.progress_cell != task.progress_bar:
            issues.append(
                Issue(
                    "PROGRESS_MISMATCH",
                    epic_dir.name,
                    task_id,
                    f"found={row.progress_cell!r} expected={task.progress_bar!r}",
                    fatal=task.status != "🟡 In progress",
                )
            )
        if row.status_cell != task.display_status:
            issues.append(
                Issue(
                    "STATUS_MISMATCH",
                    epic_dir.name,
                    task_id,
                    f"found={row.status_cell!r} expected={task.display_status!r}",
                )
            )

    if include_orphans:
        task_dirs = {path.name.split("-", 1)[0] for path in epic_dir.iterdir() if path.is_dir() and TASK_DIR_RE.match(path.name)}
        for task_id, row in sorted(rows.items(), key=lambda item: task_sort_key(item[0])):
            if task_id not in task_dirs:
                issues.append(Issue("ORPHAN_ROW", epic_dir.name, task_id, f"line={row.line_no}"))

    return sorted(issues, key=lambda issue: (issue.epic, task_sort_key(issue.task_id) if issue.task_id.startswith("T") else (0, issue.task_id), issue.kind, issue.detail))


def repair_epic(epic_dir: Path) -> bool:
    index_path = epic_dir / "INDEX.md"
    if not index_path.is_file():
        raise AuditError(f"{index_path}: missing")
    expected = expected_tasks(epic_dir)
    lines, header_idx, table_end, _, _ = parse_index_rows(index_path)
    canonical_rows = [task.row for _, task in sorted(expected.items(), key=lambda item: task_sort_key(item[0]))]
    repaired = lines[:]
    repaired[header_idx] = TASK_TABLE_HEADER
    repaired[header_idx + 1] = TASK_TABLE_SEPARATOR
    repaired = repaired[: header_idx + 2] + canonical_rows + repaired[table_end:]
    if repaired == lines:
        return False
    index_path.write_text("\n".join(repaired) + "\n")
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
    with workspace_effects.effect(root):
        return _repair(root, selector, scope)


def _repair(root: Path, selector: str | None = None, scope: list[str] | None = None) -> list[str]:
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


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Audit or repair Pivan epic INDEX.md task rows.")
    parser.add_argument("--epic", help="Scope to one epic slug or unique E000N prefix.")
    parser.add_argument(
        "--scope",
        nargs="*",
        help="Scope audit to one or more epic/task directories; use --scope with no values for an empty audit set.",
    )
    parser.add_argument("--repair", action="store_true", help="Rewrite inconsistent INDEX.md task tables.")
    parser.add_argument(
        "--strict-active-progress",
        action="store_true",
        help="Treat active-task progress warnings as failures (used by explicit repair flows).",
    )
    parser.add_argument("--root", type=Path, default=ROOT, help=argparse.SUPPRESS)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv or sys.argv[1:])
    root = args.root.resolve()
    try:
        issues = audit(root, args.epic, args.scope)
        if args.repair:
            for issue in issues:
                print(f"FIX {issue.format()}")
            changed = repair(root, args.epic, args.scope)
            remaining = audit(root, args.epic, args.scope)
            if remaining:
                for issue in remaining:
                    print(f"REMAINING {issue.format()}", file=sys.stderr)
                return 1
            if changed:
                print(f"✅ repaired INDEX.md tables: {', '.join(changed)}")
            else:
                print("✅ INDEX.md audit clean; no repair needed")
            return 0

        warnings = [
            issue for issue in issues
            if not issue.fatal and not args.strict_active_progress
        ]
        failures = [
            issue for issue in issues
            if issue.fatal or args.strict_active_progress
        ]
        for issue in warnings:
            print(f"WARN {issue.format()}")
        if failures:
            for issue in failures:
                print(issue.format())
            print(f"❌ INDEX.md audit found {len(failures)} inconsistency(s)", file=sys.stderr)
            return 1
        if warnings:
            print(f"✅ INDEX.md audit clean ({len(warnings)} active progress warning(s))")
        else:
            print("✅ INDEX.md audit clean")
        return 0
    except AuditError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
