#!/usr/bin/env python3
"""Format-preserving Kanban state transition helper for one-session RepoHub runs.

This helper intentionally edits only canonical `kanban.md` metadata fields and appends
one transition-history bullet. It does not decide whether a task may close; the
read-only terminal verifier remains the lifecycle gate.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

PHASE_DEFAULTS = {
    "coding": ("Coding", "Running", "running"),
    "qa": ("QA", "Running", "running"),
    "review-pr": ("Review/PR", "PR open", "needs-operator"),
    "needs-operator": ("Review/PR", "Needs operator", "needs-operator"),
    "ci-failed": ("Review/PR", "CI failed", "failed"),
    "validation-failed": ("Review/PR", "Validation failed", "failed"),
    "blocked": ("Review/PR", "Blocked", "blocked"),
    "done": ("Done", "Complete", "succeeded"),
}


@dataclass(frozen=True)
class Transition:
    lane: str
    substate: str
    run_state: str


def normalize_single_line(value: str | None) -> str:
    return " ".join((value or "").split())


def timestamp() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M")


def section_heading(line: str) -> str | None:
    stripped = line.strip()
    if not stripped.startswith("## "):
        return None
    return stripped[3:].strip().lower()


def find_section(lines: list[str], section: str) -> tuple[int, int] | None:
    target = section.lower()
    start = next((index for index, line in enumerate(lines) if section_heading(line) == target), -1)
    if start < 0:
        return None
    end = len(lines)
    for index in range(start + 1, len(lines)):
        if section_heading(lines[index]) is not None:
            end = index
            break
    return start, end


def ensure_section(lines: list[str], section: str) -> tuple[int, int]:
    existing = find_section(lines, section)
    if existing is not None:
        return existing
    if lines and lines[-1].strip():
        lines.append("")
    lines.extend([f"## {section}", ""])
    return len(lines) - 2, len(lines)


def set_field(lines: list[str], section: str, label: str, value: str) -> None:
    start, end = ensure_section(lines, section)
    prefix = f"**{label}:**"
    next_line = f"{prefix} {normalize_single_line(value)}"
    for index in range(start + 1, end):
        if lines[index].startswith(prefix):
            lines[index] = next_line
            return
    insert_at = end
    while insert_at > start + 1 and lines[insert_at - 1].strip() == "":
        insert_at -= 1
    lines.insert(insert_at, next_line)


def get_field(lines: list[str], section: str, label: str) -> str | None:
    found = find_section(lines, section)
    if found is None:
        return None
    start, end = found
    prefix = f"**{label}:**"
    for line in lines[start + 1 : end]:
        if line.startswith(prefix):
            return normalize_single_line(line[len(prefix) :])
    return None


def append_transition(lines: list[str], value: str) -> None:
    start, end = ensure_section(lines, "Transitions")
    insert_at = end
    while insert_at > start + 1 and lines[insert_at - 1].strip() == "":
        insert_at -= 1
    lines.insert(insert_at, f"- {normalize_single_line(value)}")


def resolve_kanban_path(path: Path) -> Path:
    if path.is_file():
        if path.name != "kanban.md":
            raise SystemExit(f"expected kanban.md or task/vN directory, got {path}")
        return path
    if (path / "kanban.md").is_file():
        return path / "kanban.md"
    versions = sorted(
        (candidate for candidate in path.glob("v*") if candidate.is_dir()),
        key=lambda p: int(p.name[1:]) if p.name[1:].isdigit() else -1,
    )
    if not versions:
        raise SystemExit(f"could not find kanban.md or vN directory under {path}")
    return versions[-1] / "kanban.md"


def find_harness_workspace(path: Path) -> Path:
    current = path.resolve()
    if current.is_file():
        current = current.parent
    for candidate in [current, *current.parents]:
        if (candidate / "epics").is_dir() and (candidate / "scripts" / "agent" / "rh-sync-progress.py").is_file():
            return candidate
    raise SystemExit(f"could not find RepoHub harness workspace for {path}")


def task_identity_from_kanban(kanban_path: Path) -> tuple[Path, str, str]:
    version_dir = kanban_path.resolve().parent
    task_dir = version_dir.parent
    epic_dir = task_dir.parent
    if not re.match(r"^T\d{3,4}-", task_dir.name):
        raise SystemExit(f"could not derive task directory from {kanban_path}")
    if not re.match(r"^E\d{4}-", epic_dir.name):
        raise SystemExit(f"could not derive epic directory from {kanban_path}")
    workspace = find_harness_workspace(epic_dir)
    return workspace, epic_dir.name, task_dir.name.split("-", 1)[0]


def sync_index_row_on_done(kanban_path: Path) -> None:
    workspace, epic_slug, task_id = task_identity_from_kanban(kanban_path)
    completed = subprocess.run(
        ["python3", "scripts/agent/rh-sync-progress.py", epic_slug, task_id],
        cwd=workspace,
        text=True,
        capture_output=True,
        check=False,
    )
    if completed.stdout:
        print(completed.stdout, end="")
    if completed.stderr:
        print(completed.stderr, end="", file=sys.stderr)
    if completed.returncode != 0:
        raise SystemExit(f"INDEX.md row sync failed for {epic_slug}/{task_id}")


def parse_transition(args: argparse.Namespace) -> Transition:
    if args.phase:
        lane, substate, run_state = PHASE_DEFAULTS[args.phase]
    else:
        lane, substate, run_state = args.lane, args.substate, args.run_state
    missing = [name for name, value in (("lane", lane), ("substate", substate), ("run-state", run_state)) if not value]
    if missing:
        raise SystemExit(f"missing required transition field(s): {', '.join(missing)}")
    return Transition(lane=lane, substate=substate, run_state=run_state)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Update RepoHub kanban.md lane/scheduler state safely.")
    parser.add_argument("path", type=Path, help="task directory, vN directory, or kanban.md")
    parser.add_argument(
        "--phase",
        choices=sorted(PHASE_DEFAULTS),
        help="common one-session phase preset",
    )
    parser.add_argument("--lane", help="explicit Current lane override")
    parser.add_argument("--substate", help="explicit Lane Substate override")
    parser.add_argument("--run-state", help="explicit Scheduler Run state override")
    parser.add_argument("--next-action", required=True, help="Handoff Next action")
    parser.add_argument("--evidence", required=True, help="Handoff Evidence")
    parser.add_argument("--last-outcome", help="Scheduler Last outcome; defaults to evidence")
    parser.add_argument("--repo", dest="repos", action="append", help="Repo(s) value; repeat or comma-separate")
    parser.add_argument("--base-branch")
    parser.add_argument("--feature-branch")
    parser.add_argument("--pr")
    parser.add_argument("--pr-number")
    parser.add_argument("--pr-url")
    parser.add_argument("--pr-state")
    parser.add_argument("--pr-ci")
    parser.add_argument("--pr-task-link")
    parser.add_argument("--resume-prompt")
    parser.add_argument("--transition-note", help="transition history reason; defaults to last outcome/evidence")
    parser.add_argument("--timestamp", default=timestamp())
    return parser


def main() -> int:
    args = build_parser().parse_args()
    transition = parse_transition(args)
    kanban_path = resolve_kanban_path(args.path)
    lines = kanban_path.read_text().splitlines()
    previous_lane = get_field(lines, "Lane", "Current lane") or "unknown"
    outcome = normalize_single_line(args.last_outcome or args.evidence)

    set_field(lines, "Mode", "Last updated", args.timestamp)
    set_field(lines, "Lane", "Current lane", transition.lane)
    set_field(lines, "Lane", "Substate", transition.substate)
    set_field(lines, "Scheduler", "Run state", transition.run_state)
    set_field(lines, "Scheduler", "Last heartbeat", args.timestamp)
    set_field(lines, "Scheduler", "Last outcome", outcome)
    set_field(lines, "Handoff", "Next action", args.next_action)
    set_field(lines, "Handoff", "Evidence", args.evidence)
    if args.resume_prompt:
        set_field(lines, "Handoff", "Resume prompt", args.resume_prompt)

    repo_values = []
    for value in args.repos or []:
        repo_values.extend(part.strip() for part in value.split(",") if part.strip())
    if repo_values:
        set_field(lines, "Repo/branch/PR", "Repo(s)", ", ".join(repo_values))
    for attr, label in [
        ("base_branch", "Base branch"),
        ("feature_branch", "Feature branch"),
        ("pr", "PR"),
        ("pr_number", "PR number"),
        ("pr_url", "PR URL"),
        ("pr_state", "PR state"),
        ("pr_ci", "PR CI"),
        ("pr_task_link", "PR task link"),
    ]:
        value = getattr(args, attr)
        if value:
            set_field(lines, "Repo/branch/PR", label, value)

    note = normalize_single_line(args.transition_note or outcome)
    append_transition(lines, f"{args.timestamp} — {previous_lane} → {transition.lane} — {note}")
    kanban_path.write_text("\n".join(lines).rstrip() + "\n")
    if transition.lane == "Done":
        sync_index_row_on_done(kanban_path)
    print(f"updated {kanban_path}: {previous_lane} -> {transition.lane} / {transition.substate} ({transition.run_state})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
