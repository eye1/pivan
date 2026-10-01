#!/usr/bin/env python3
"""Read-only task delivery routing; task_delivery owns every executable verdict.

Completed historical artifacts remain inspectable. They do not reactivate old
prose/scheduler/recovery eligibility engines or supply new close authority.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass, field
import json
from pathlib import Path
import re
import sys
from typing import Any

from ci_projection import CheckRunRef, PrState, effective_pr_checks, parse_pr_item
from pr_metadata import load_pr_items

OPEN_TASK_STATUSES = {"🟡 Not started", "🟡 In progress", "🔴 Blocked", "🔵 Proposed"}


@dataclass
class Finding:
    severity: str
    message: str


@dataclass
class Result:
    outcome: str
    findings: list[Finding] = field(default_factory=list)


@dataclass(frozen=True)
class ScanScope:
    epic_dir: Path
    task_ids: frozenset[str] | None


def parse_checklist_status(path: Path) -> str | None:
    if not path.is_file():
        return None
    from kanban_checkpoint_policy import status_of
    return status_of(path.read_text())


def resolve_paths(path: Path) -> tuple[Path, Path]:
    path = path.resolve()
    if path.is_file():
        if path.name == "kanban.json":
            return path, path.with_name("checklist.md")
        if path.name == "checklist.md":
            return path.with_name("kanban.json"), path
        raise ValueError(f"expected kanban.json, checklist.md, or a task directory: {path}")
    if (path / "kanban.json").is_file() or (path / "checklist.md").is_file():
        return path / "kanban.json", path / "checklist.md"
    raise ValueError(f"could not find root checklist.md or kanban.json under {path}")


def load_pr_metadata(path: Path | None) -> list[PrState]:
    return [parse_pr_item(item) for item in load_pr_items(path)]


def load_kanban_pr_metadata(path: Path) -> list[PrState]:
    """Historical/display transport only; canonical summaries are not PR proof."""
    raw = json.loads(path.read_text())
    return [parse_pr_item({**item, "headRefName": repository.get("featureBranch"),
                          "baseRefName": repository.get("baseBranch")})
            for repository in raw.get("repositories", [])
            for item in repository.get("pullRequests", [])]


def local_validation_pr_metadata(pr: PrState) -> dict[str, Any]:
    # Never reconstruct a provider snapshot from a lossy display projection.
    return dict(pr.raw_item)


def verify(kanban_path: Path, checklist_path: Path, pr_states: list[PrState] | None = None) -> Result:
    if not kanban_path.is_file():
        return Result("failed", [Finding("failed", f"missing kanban.json at {kanban_path}")])
    if not checklist_path.is_file():
        return Result("failed", [Finding("failed", f"missing checklist.md at {checklist_path}")])
    from task_state_io import read_task_metadata
    metadata, _ = read_task_metadata(kanban_path.parent)
    if metadata.get("schemaVersion") != 3:
        status = parse_checklist_status(checklist_path)
        if status in {"✅ Done", "❌ Cancelled"}:
            return Result("historical-read-only", [Finding("warn", "Historical artifact retained; no executable delivery or launch authority.")])
        return Result("needs-operator", [Finding("needs-operator", "Historical execution profile is unsupported by this bundle; do not migrate a live worker or infer close authority.")])
    from task_delivery import assess
    answer = assess(metadata, kanban_path.parent, "close",
                    pr_items=[local_validation_pr_metadata(pr) for pr in (pr_states or [])])
    if answer["state"] == "eligible":
        return Result("close-eligible")
    reasons = answer["reasons"]
    incomplete = {"unfinished-work", "missing-delivery-facts", "missing-current-delivery-facts",
                  "missing-pr-proof", "missing-purpose", "missing-scope"}
    if all(reason["code"] in incomplete for reason in reasons):
        return Result("safe-to-continue", [Finding("warn", reason["message"]) for reason in reasons])
    outcome = "needs-operator" if any(reason["actor"] in {"operator", "merge-runner", "ci-runner"} for reason in reasons) else "failed"
    return Result(outcome, [Finding(outcome, reason["message"]) for reason in reasons])


def print_result(result: Result) -> None:
    print(f"RESULT: {result.outcome}")
    if not result.findings:
        print("Findings: none")
        return
    print("Findings:")
    for finding in result.findings:
        print(f"- {finding.severity}: {finding.message}")


def exit_code(outcome: str) -> int:
    return {"safe-to-continue": 0, "close-eligible": 0, "historical-read-only": 0,
            "needs-operator": 2, "failed": 3}.get(outcome, 1)


def resolve_scan_scope(root: Path, scope_values: list[str] | None) -> list[ScanScope] | None:
    if scope_values is None:
        return None
    epics_dir = (root / "epics").resolve()
    scoped: dict[Path, frozenset[str] | None] = {}
    for raw in scope_values:
        value = raw.strip()
        if not value:
            continue
        candidate = Path(value)
        candidates = [candidate] if candidate.is_absolute() else [root / candidate, epics_dir / candidate]
        resolved = next((path.resolve() for path in candidates if path.exists()), None)
        if resolved is None:
            matches = sorted(epics_dir.glob(f"{value}*")) if re.match(r"^E\d{4}", value) else []
            if len(matches) != 1:
                raise ValueError(f"No epic/task path matches --scope {raw!r}")
            resolved = matches[0].resolve()
        try:
            rel = resolved.relative_to(epics_dir)
        except ValueError as exc:
            raise ValueError(f"--scope path must be under epics/: {resolved}") from exc
        if not rel.parts or not re.match(r"^E\d{4}-", rel.parts[0]):
            raise ValueError(f"--scope path must name an epic/task under epics/: {resolved}")
        epic_dir = epics_dir / rel.parts[0]
        task_id = rel.parts[1].split("-", 1)[0] if len(rel.parts) >= 2 and re.match(r"^T(?!0000)[0-9]{4}-", rel.parts[1]) else None
        if task_id is None:
            scoped[epic_dir] = None
        elif not (epic_dir in scoped and scoped[epic_dir] is None):
            scoped[epic_dir] = frozenset(set(scoped.get(epic_dir) or []) | {task_id})
    return [ScanScope(epic_dir, task_ids) for epic_dir, task_ids in sorted(scoped.items(), key=lambda item: item[0].name)]


def iter_open_kanban_tasks(root: Path, scope_values: list[str] | None = None) -> list[tuple[Path, Path, str]]:
    epics_dir = root / "epics"
    if not epics_dir.is_dir():
        return []
    scopes = resolve_scan_scope(root, scope_values)
    if scopes is None:
        task_roots = sorted(epics_dir.glob("E[0-9][0-9][0-9][0-9]-*/T*-*"))
    else:
        task_roots = []
        for scope in scopes:
            if scope.task_ids is None:
                task_roots.extend(sorted(scope.epic_dir.glob("T*-*")))
            else:
                for task_id in sorted(scope.task_ids):
                    task_roots.extend(sorted(scope.epic_dir.glob(f"{task_id}-*")))
    tasks = []
    seen = set()
    for task_dir in task_roots:
        if not task_dir.is_dir() or task_dir in seen:
            continue
        seen.add(task_dir)
        checklist_path, kanban_path = task_dir / "checklist.md", task_dir / "kanban.json"
        status = parse_checklist_status(checklist_path) or ""
        if status in OPEN_TASK_STATUSES and kanban_path.is_file():
            tasks.append((kanban_path, checklist_path, status))
    return tasks


def scan_open_tasks(root: Path, scope_values: list[str] | None = None) -> Result:
    findings = []
    scanned = 0
    for kanban_path, checklist_path, status in iter_open_kanban_tasks(root, scope_values):
        scanned += 1
        result = verify(kanban_path, checklist_path)
        rel = kanban_path.parent.relative_to(root)
        print(f"{rel}: {result.outcome} ({status})")
        for finding in result.findings:
            print(f"  - {finding.severity}: {finding.message}")
        if result.outcome not in {"safe-to-continue", "needs-operator", "close-eligible"} or any(f.severity == "failed" for f in result.findings):
            findings.append(Finding("failed", f"{rel}: {result.outcome}"))
    if not scanned:
        print("No open Kanban tasks found.")
    return Result("failed" if findings else "safe-to-continue", findings)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", nargs="?", default=".")
    parser.add_argument("--pr-json", type=Path)
    parser.add_argument("--scan-open", action="store_true")
    parser.add_argument("--scope", nargs="*")
    parser.add_argument("--soft-exit", "--report-only", action="store_true")
    args = parser.parse_args(argv)
    try:
        if args.scan_open:
            result = scan_open_tasks(Path(args.path).resolve(), args.scope)
        else:
            kanban_path, checklist_path = resolve_paths(Path(args.path))
            result = verify(kanban_path, checklist_path, load_pr_metadata(args.pr_json))
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f"RESULT: failed\nFindings:\n- failed: {error}", file=sys.stderr)
        return 0 if args.soft_exit else 1
    print_result(result)
    return 0 if args.soft_exit else exit_code(result.outcome)


if __name__ == "__main__":
    sys.exit(main())
