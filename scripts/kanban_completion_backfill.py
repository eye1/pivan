#!/usr/bin/env python3
"""Audit and backfill canonical Kanban Done completion transitions.

The script is intentionally deterministic and additive: it never stores a top-level
``completedAt`` field, never rewrites trace history, and only appends a schema-v1
``transitions[]`` Done entry for currently successful ``✅ Done`` tasks that lack
one valid Done transition.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass
from datetime import datetime, time
from pathlib import Path
from typing import Any

TRACE_HEADING_RE = re.compile(r"^###\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s+—\s+\S")
DATE_ONLY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIMESTAMP_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$")
TASK_DIR_RE = re.compile(r"^T\d{3,4}(?:-.+)?$")
SUMMARY_KEYS = (
    "done-transition-present",
    "trace-fallback-candidate",
    "created-date-fallback-candidate",
    "no-completion-evidence",
    "excluded-non-done",
    "malformed-done-evidence",
    "top-level-completedAt",
    "backfill-candidates",
    "written",
)


@dataclass(frozen=True)
class CompletionEvidence:
    source: str
    at: str
    evidence: str


@dataclass(frozen=True)
class TaskClassification:
    task_dir: Path
    status: str | None
    category: str
    evidence: CompletionEvidence | None = None
    valid_done_count: int = 0
    malformed_done_count: int = 0
    has_top_level_completed_at: bool = False
    reason: str | None = None


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", type=Path, help="Pivan workspace root or epic/task subtree")
    parser.add_argument("--apply", action="store_true", help="append deterministic backfill transitions")
    parser.add_argument("--json-output", type=Path, help="write full audit details as JSON")
    parser.add_argument("--sample-limit", type=int, default=20, help="sample rows per category in stdout")
    return parser.parse_args(argv)


def localize_naive(value: datetime) -> datetime:
    return value.astimezone()


def canonical_timestamp(value: datetime) -> str:
    normalized = value.replace(microsecond=0).isoformat()
    return normalized.replace("+00:00", "Z")


def parse_rfc3339(value: str) -> datetime | None:
    trimmed = value.strip()
    if not TIMESTAMP_RE.fullmatch(trimmed):
        return None
    candidate = trimmed.replace("Z", "+00:00")
    try:
        return datetime.fromisoformat(candidate)
    except ValueError:
        return None


def normalize_creation_timestamp(value: str) -> CompletionEvidence | None:
    trimmed = value.strip()
    if not trimmed:
        return None
    parsed = parse_rfc3339(trimmed)
    if parsed is not None:
        return CompletionEvidence(
            "created-at-rfc3339",
            canonical_timestamp(parsed),
            f"checklist creation metadata: {trimmed}",
        )
    if DATE_ONLY_RE.fullmatch(trimmed):
        try:
            date = datetime.strptime(trimmed, "%Y-%m-%d").date()
        except ValueError:
            return None
        noon = localize_naive(datetime.combine(date, time(12, 0, 0)))
        return CompletionEvidence(
            "created-date-local-noon",
            canonical_timestamp(noon),
            f"checklist date-only creation metadata normalized to local noon: {trimmed}",
        )
    return None


def parse_field_line(line: str) -> tuple[str, str] | None:
    stripped = line.strip()
    if stripped.startswith("**") and ":**" in stripped:
        raw_label, value = stripped[2:].split(":**", 1)
        return raw_label.strip().lower(), value.strip()
    if stripped.startswith("createdDate:"):
        return "createddate", stripped.split(":", 1)[1].strip()
    return None


def read_status_and_creation(checklist_path: Path) -> tuple[str | None, CompletionEvidence | None]:
    try:
        lines = checklist_path.read_text(errors="replace").splitlines()
    except OSError:
        return None, None
    status: str | None = None
    created: CompletionEvidence | None = None
    for line in lines:
        if line.startswith("## Status:"):
            status = line[len("## Status:") :].strip()
        elif line.startswith("**Status:**"):
            status = line[len("**Status:**") :].strip()
        parsed = parse_field_line(line)
        if parsed is None:
            continue
        label, value = parsed
        if label in {"created", "created at", "created date", "createddate"} and created is None:
            created = normalize_creation_timestamp(value)
    return status, created


def parse_latest_trace_heading(trace_path: Path) -> CompletionEvidence | None:
    try:
        lines = trace_path.read_text(errors="replace").splitlines()
    except OSError:
        return None
    latest: datetime | None = None
    latest_line: str | None = None
    for line in lines:
        match = TRACE_HEADING_RE.match(line.strip())
        if not match:
            continue
        try:
            naive = datetime.strptime(match.group(1), "%Y-%m-%d %H:%M")
        except ValueError:
            continue
        aware = localize_naive(naive)
        if latest is None or aware > latest:
            latest = aware
            latest_line = line.strip()
    if latest is None or latest_line is None:
        return None
    return CompletionEvidence("trace-heading", canonical_timestamp(latest), latest_line)


def is_done_status(status: str | None) -> bool:
    return bool(status and status.lstrip().startswith("✅"))


def is_done_transition(value: Any) -> bool:
    return isinstance(value, dict) and str(value.get("toLane") or "").strip() == "Done"


def valid_done_transition_at(value: Any) -> datetime | None:
    if not is_done_transition(value):
        return None
    at = value.get("at") if isinstance(value, dict) else None
    if not isinstance(at, str):
        return None
    return parse_rfc3339(at)


def read_json_object(path: Path) -> tuple[dict[str, Any] | None, str | None]:
    try:
        text = path.read_text()
    except OSError as exc:
        return None, str(exc)
    try:
        value = json.loads(text) if text.strip() else {}
    except json.JSONDecodeError as exc:
        return None, str(exc)
    if not isinstance(value, dict):
        return None, "kanban.json root is not an object"
    return value, None


def task_dirs(root: Path) -> list[Path]:
    root = root.resolve()
    if (root / "checklist.md").is_file() and TASK_DIR_RE.match(root.name):
        return [root]
    epics = root / "epics"
    base = epics if epics.is_dir() else root
    tasks = [path for path in base.glob("*/T*/checklist.md") if TASK_DIR_RE.match(path.parent.name)]
    return sorted({path.parent for path in tasks})


def classify_task(task_dir: Path) -> TaskClassification:
    status, created = read_status_and_creation(task_dir / "checklist.md")
    if not is_done_status(status):
        return TaskClassification(task_dir, status, "excluded-non-done")

    kanban_path = task_dir / "kanban.json"
    metadata, error = read_json_object(kanban_path) if kanban_path.exists() else ({"transitions": []}, None)
    if metadata is None:
        trace = parse_latest_trace_heading(task_dir / "trace.md")
        fallback = trace or created
        category = "trace-fallback-candidate" if trace else "created-date-fallback-candidate" if created else "no-completion-evidence"
        return TaskClassification(task_dir, status, category, fallback, reason=f"unreadable kanban.json: {error}")

    transitions = metadata.get("transitions") if isinstance(metadata.get("transitions"), list) else []
    valid_done: list[datetime] = []
    malformed_done = 0
    for transition in transitions:
        if not is_done_transition(transition):
            continue
        parsed = valid_done_transition_at(transition)
        if parsed is None:
            malformed_done += 1
        else:
            valid_done.append(parsed)
    has_top_completed = "completedAt" in metadata
    if valid_done:
        latest = max(valid_done)
        return TaskClassification(
            task_dir,
            status,
            "done-transition-present",
            CompletionEvidence("done-transition", canonical_timestamp(latest), "existing valid kanban Done transition"),
            valid_done_count=len(valid_done),
            malformed_done_count=malformed_done,
            has_top_level_completed_at=has_top_completed,
        )
    trace = parse_latest_trace_heading(task_dir / "trace.md")
    if trace is not None:
        return TaskClassification(task_dir, status, "trace-fallback-candidate", trace, malformed_done_count=malformed_done, has_top_level_completed_at=has_top_completed)
    if created is not None:
        return TaskClassification(task_dir, status, "created-date-fallback-candidate", created, malformed_done_count=malformed_done, has_top_level_completed_at=has_top_completed)
    return TaskClassification(task_dir, status, "no-completion-evidence", malformed_done_count=malformed_done, has_top_level_completed_at=has_top_completed)


def transition_for(classification: TaskClassification) -> dict[str, Any]:
    if classification.evidence is None:
        raise ValueError("missing fallback evidence")
    return {
        "at": classification.evidence.at,
        "fromLane": None,
        "toLane": "Done",
        "reason": f"completion timestamp backfill — {classification.evidence.source}",
        "evidence": classification.evidence.evidence[:240],
        "nextAction": None,
    }


def write_backfill(classification: TaskClassification) -> bool:
    kanban_path = classification.task_dir / "kanban.json"
    metadata: dict[str, Any]
    if kanban_path.exists():
        metadata, error = read_json_object(kanban_path)
        if metadata is None:
            raise ValueError(f"cannot backfill unreadable kanban.json at {kanban_path}: {error}")
    else:
        metadata = {
            "schemaVersion": 1,
            "modeType": None,
            "autonomyLevel": None,
            "ownerSession": None,
            "lastUpdated": classification.evidence.at if classification.evidence else None,
            "allowedActions": [],
            "forbiddenActions": [],
            "timeBudget": None,
            "stopConditions": [],
            "lanePersona": None,
            "hitlGates": None,
            "currentLane": "Done",
            "substate": "Complete",
            "returnCount": None,
            "targetReturnLane": None,
            "repositories": [],
            "guardrails": [],
            "handoffNextAction": "Task closed; no further action.",
            "handoffResumePrompt": None,
            "handoffEvidence": "Historical completion timestamp backfilled from deterministic task evidence.",
            "transitions": [],
            "pushback": None,
            "scheduler": None,
            "warnings": [],
            "historicalExecutionEvidence": [],
        }
    transitions = metadata.setdefault("transitions", [])
    if not isinstance(transitions, list):
        raise ValueError(f"transitions must be an array before backfill: {kanban_path}")
    if any(valid_done_transition_at(item) is not None for item in transitions):
        return False
    transitions.append(transition_for(classification))
    text = json.dumps(metadata, indent=2, ensure_ascii=False) + "\n"
    kanban_path.write_text(text)
    return True


def summarize(classifications: list[TaskClassification], written: int) -> dict[str, Any]:
    counts = {key: 0 for key in SUMMARY_KEYS}
    for item in classifications:
        counts[item.category] += 1
        if item.category in {"trace-fallback-candidate", "created-date-fallback-candidate"}:
            counts["backfill-candidates"] += 1
        if item.malformed_done_count:
            counts["malformed-done-evidence"] += 1
        if item.has_top_level_completed_at:
            counts["top-level-completedAt"] += 1
    counts["written"] = written
    return {"counts": counts, "tasks": [task_to_json(item) for item in classifications]}


def task_to_json(item: TaskClassification) -> dict[str, Any]:
    return {
        "task": str(item.task_dir),
        "status": item.status,
        "category": item.category,
        "evidence": None if item.evidence is None else {"source": item.evidence.source, "at": item.evidence.at, "evidence": item.evidence.evidence},
        "validDoneTransitions": item.valid_done_count,
        "malformedDoneTransitions": item.malformed_done_count,
        "hasTopLevelCompletedAt": item.has_top_level_completed_at,
        "reason": item.reason,
    }


def print_summary(summary: dict[str, Any], sample_limit: int) -> None:
    counts = summary["counts"]
    print("Kanban completion evidence audit")
    for key in SUMMARY_KEYS:
        print(f"{key}: {counts[key]}")
    tasks = summary["tasks"]
    for key in SUMMARY_KEYS[:5]:
        sample = [item for item in tasks if item["category"] == key][:sample_limit]
        if not sample:
            continue
        print(f"\nSample {key} ({len(sample)} of {counts[key]}):")
        for item in sample:
            evidence = item.get("evidence") or {}
            at = evidence.get("at") or "n/a"
            print(f"- {item['task']} :: {at}")


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    classifications = [classify_task(task) for task in task_dirs(args.workspace)]
    written = 0
    if args.apply:
        for item in classifications:
            if item.category not in {"trace-fallback-candidate", "created-date-fallback-candidate"}:
                continue
            if write_backfill(item):
                written += 1
        classifications = [classify_task(task) for task in task_dirs(args.workspace)]
    summary = summarize(classifications, written)
    if args.json_output:
        args.json_output.parent.mkdir(parents=True, exist_ok=True)
        args.json_output.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n")
    print_summary(summary, max(args.sample_limit, 0))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
