"""Explicit phase declarations; historical codecs never grant worker authority."""
import importlib.util
from pathlib import Path
import sys

from checklist_progress import visible_lines

CHECKPOINT_LANES = {"implementation": "Coding", "coding": "Coding", "qa": "QA", "review-pr": "Review/PR", "integrate": "Integrate"}
CHECKPOINT_PHASES = tuple(CHECKPOINT_LANES)
# Retained request names carry observations/assessment, not executable tuples.
TRANSITION_REQUESTS = (*CHECKPOINT_PHASES, "needs-operator", "runner-merge-pending", "ci-failed", "validation-failed", "blocked", "done")
WORK_CONDITIONS = {"working": "Working", "blocked": "Blocked", "needs-operator": "Needs operator"}


def declare_phase(metadata, phase, condition, status, at, next_action, evidence):
    """One phase owner; neither worker settlement nor evidence assessment."""
    if metadata.get("schemaVersion") != 3:
        raise ValueError("Historical task profiles are read-only; explicit schemaVersion 3 required, no automatic migration")
    if phase not in CHECKPOINT_LANES or condition not in WORK_CONDITIONS:
        raise ValueError("Explicit supported --phase and --condition required")
    scheduler = metadata.get("scheduler") or {}
    if status in {"✅ Done", "❌ Cancelled"} or scheduler.get("runState") == "cancelled":
        raise ValueError("Cannot checkpoint a terminal/cancelled task")
    if condition == "working" and (scheduler.get("stopRequested") or scheduler.get("pauseRequested")):
        raise ValueError("Stop/pause requested; only an observational blocked/operator-waiting checkpoint is allowed")
    lane = CHECKPOINT_LANES[phase]
    if metadata["currentLane"] != lane:
        metadata["transitions"].append({
            "at": at, "phase": phase, "fromLane": metadata["currentLane"],
            "toLane": lane, "reason": "Explicit task phase declaration",
            "evidence": evidence, "nextAction": next_action,
        })
    metadata.update(currentLane=lane, substate=WORK_CONDITIONS[condition], phaseDeclaredAt=at,
                    lastUpdated=at, handoffNextAction=next_action, handoffEvidence=evidence)
    validate_metadata(metadata, status)


def load_runtime(name):
    module_name = name.replace("-", "_")
    if module_name not in sys.modules:
        spec = importlib.util.spec_from_file_location(module_name, Path(__file__).with_name(name + ".py"))
        module = importlib.util.module_from_spec(spec)
        sys.modules[module_name] = module
        spec.loader.exec_module(module)
    return sys.modules[module_name]


def status_of(content):
    statuses = [line.removeprefix("## Status:").strip() for line in visible_lines(content)
                if line.startswith("## Status:")]
    if len(statuses) != 1:
        raise ValueError("Checklist needs exactly one canonical Status heading")
    return statuses[0]


def validate_metadata(metadata, status):
    profile = "active" if status == "🟡 In progress" else "strict"
    load_runtime("rh-kanban-json-validate").validate(metadata, profile=profile)
