#!/usr/bin/env python3
"""JSON Kanban state transition helper for one-session Pivan runs.

This helper edits canonical `kanban.json` metadata fields and appends one
transition-history object. It does not decide whether a task may close; the
read-only terminal verifier remains the lifecycle gate.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

PHASE_DEFAULTS = {
    "coding": ("Coding", "Running", "running"),
    "qa": ("QA", "Running", "running"),
    "review-pr": ("Review/PR", "PR open", "running"),
    "needs-operator": ("Review/PR", "Needs operator", "needs-operator"),
    "ci-failed": ("Review/PR", "CI failed", "failed"),
    "validation-failed": ("Review/PR", "Validation failed", "failed"),
    "blocked": ("Review/PR", "Blocked", "blocked"),
    "done": ("Done", "Done evidence pending", "succeeded"),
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


def empty_metadata() -> dict[str, Any]:
    return {
        "modeType": None,
        "autonomyLevel": None,
        "ownerSession": None,
        "lastUpdated": None,
        "allowedActions": [],
        "forbiddenActions": [],
        "timeBudget": None,
        "stopConditions": [],
        "lanePersona": None,
        "hitlGates": None,
        "currentLane": None,
        "substate": None,
        "returnCount": None,
        "targetReturnLane": None,
        "repos": [],
        "baseBranch": None,
        "featureBranch": None,
        "pr": None,
        "prNumber": None,
        "prUrl": None,
        "prState": None,
        "prCi": None,
        "prTaskLink": None,
        "deployTarget": None,
        "guardrails": [],
        "handoffNextAction": None,
        "handoffResumePrompt": None,
        "handoffEvidence": None,
        "transitions": [],
        "pushback": None,
        "scheduler": None,
        "warnings": [],
    }


def normalize_metadata(raw: Any) -> dict[str, Any]:
    metadata = empty_metadata()
    if isinstance(raw, dict):
        metadata.update(raw)
    metadata["repos"] = [str(value) for value in metadata.get("repos") or [] if str(value).strip()]
    metadata["guardrails"] = list(metadata.get("guardrails") or [])
    metadata["transitions"] = list(metadata.get("transitions") or [])
    metadata["warnings"] = list(metadata.get("warnings") or [])
    if not isinstance(metadata.get("scheduler"), dict):
        metadata["scheduler"] = {}
    return metadata


def resolve_kanban_path(path: Path) -> Path:
    if path.is_file():
        if path.name != "kanban.json":
            raise SystemExit(f"expected kanban.json or task/vN directory, got {path}")
        return path
    if (path / "kanban.json").is_file():
        return path / "kanban.json"
    versions = sorted(
        (candidate for candidate in path.glob("v*") if candidate.is_dir()),
        key=lambda p: int(p.name[1:]) if p.name[1:].isdigit() else -1,
    )
    if not versions:
        raise SystemExit(f"could not find kanban.json or vN directory under {path}")
    return versions[-1] / "kanban.json"


def read_metadata(path: Path) -> dict[str, Any]:
    if not path.exists():
        return normalize_metadata({})
    try:
        return normalize_metadata(json.loads(path.read_text()))
    except json.JSONDecodeError as error:
        raise SystemExit(f"could not parse {path}: {error}") from error


def write_metadata(path: Path, metadata: dict[str, Any]) -> None:
    path.write_text(json.dumps(normalize_metadata(metadata), indent=2, ensure_ascii=False) + "\n")


def find_harness_workspace(path: Path) -> Path:
    current = path.resolve()
    if current.is_file():
        current = current.parent
    for candidate in [current, *current.parents]:
        if (candidate / "epics").is_dir() and (candidate / "scripts" / "agent" / "rh-sync-progress.py").is_file():
            return candidate
    raise SystemExit(f"could not find Pivan harness workspace for {path}")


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
    parser = argparse.ArgumentParser(description="Update Pivan kanban.json lane/scheduler state safely.")
    parser.add_argument("path", type=Path, help="task directory, vN directory, or kanban.json")
    parser.add_argument("--phase", choices=sorted(PHASE_DEFAULTS), help="common one-session phase preset")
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
    metadata = read_metadata(kanban_path)
    previous_lane = metadata.get("currentLane") or "unknown"
    outcome = normalize_single_line(args.last_outcome or args.evidence)

    metadata["lastUpdated"] = args.timestamp
    metadata["currentLane"] = transition.lane
    metadata["substate"] = transition.substate
    scheduler = metadata.setdefault("scheduler", {})
    scheduler["runState"] = transition.run_state
    scheduler["lastHeartbeat"] = args.timestamp
    scheduler["lastOutcome"] = outcome
    metadata["handoffNextAction"] = args.next_action
    metadata["handoffEvidence"] = args.evidence
    if args.resume_prompt:
        metadata["handoffResumePrompt"] = args.resume_prompt

    repo_values: list[str] = []
    for value in args.repos or []:
        repo_values.extend(part.strip() for part in value.split(",") if part.strip())
    if repo_values:
        metadata["repos"] = repo_values
    for attr, key in [
        ("base_branch", "baseBranch"),
        ("feature_branch", "featureBranch"),
        ("pr", "pr"),
        ("pr_number", "prNumber"),
        ("pr_url", "prUrl"),
        ("pr_state", "prState"),
        ("pr_ci", "prCi"),
        ("pr_task_link", "prTaskLink"),
    ]:
        value = getattr(args, attr)
        if value:
            metadata[key] = value

    note = normalize_single_line(args.transition_note or outcome)
    metadata.setdefault("transitions", []).append(
        {"raw": f"{args.timestamp} — {previous_lane} → {transition.lane} — {note}"}
    )
    write_metadata(kanban_path, metadata)
    if transition.lane == "Done":
        sync_index_row_on_done(kanban_path)
    print(f"updated {kanban_path}: {previous_lane} -> {transition.lane} / {transition.substate} ({transition.run_state})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
