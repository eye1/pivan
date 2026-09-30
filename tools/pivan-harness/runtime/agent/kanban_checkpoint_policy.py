"""Explicit workflow declarations, not progress/prose inference or run authority."""
import importlib.util
from pathlib import Path
import sys

from checklist_progress import visible_lines

PHASE_DEFAULTS = {
    "implementation": ("Coding", "Running", "running"),
    "coding": ("Coding", "Running", "running"),
    "qa": ("QA", "Running", "running"),
    "review-pr": ("Review/PR", "PR open", "running"),
    "integrate": ("Integrate", "Running", "running"),
    "needs-operator": ("Review/PR", "Needs operator", "needs-operator"),
    "runner-merge-pending": ("Review/PR", "Runner merge pending", "running"),
    "ci-failed": ("Review/PR", "CI failed", "failed"),
    "validation-failed": ("Review/PR", "Validation failed", "failed"),
    "blocked": ("Review/PR", "Blocked", "blocked"),
    "done": ("Review/PR", "Done evidence pending", "succeeded"),
}
CHECKPOINT_LANES = {"implementation": "Coding", "coding": "Coding", "qa": "QA", "review-pr": "Review/PR", "integrate": "Integrate"}
CHECKPOINT_PHASES = tuple(CHECKPOINT_LANES)
WORK_CONDITIONS = {"working": "Working", "blocked": "Blocked", "needs-operator": "Needs operator"}


def declare_phase(metadata, phase, condition, status, at, next_action, evidence):
    """One phase owner; neither worker settlement nor evidence assessment."""
    if metadata.get("schemaVersion") != 3:
        raise ValueError("Explicit work conditions require schemaVersion 3; no automatic migration")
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


def validate_declaration(metadata, declaration, status):
    """New supported writes are strict; historical strings remain readable."""
    lane, substate, run_state = declaration
    if metadata.get("schemaVersion") == 3:
        raise ValueError("Schema-v3 phase writes require the explicit declaration API, not legacy worker-state tuples")
    terminal = status in {"✅ Done", "❌ Cancelled"}
    if lane in {"Done", "Cancelled"}:
        if not terminal or (lane == "Done" and status != "✅ Done"):
            raise ValueError("Only canonical task finalization may declare Done/Cancelled")
        if (lane, substate, run_state) != ("Done", "Complete", "succeeded"):
            raise ValueError("Unsupported terminal declaration; use task-finalize")
        return
    if terminal:
        raise ValueError("Terminal checklist cannot receive an active workflow declaration")
    if declaration not in PHASE_DEFAULTS.values():
        raise ValueError("Incompatible lane/substate/run-state; use a supported --phase preset")
    scheduler = metadata.get("scheduler") or {}
    active = run_state == "running"
    if active and (scheduler.get("stopRequested") or scheduler.get("pauseRequested")):
        raise ValueError("Stop/pause requested; checkpoint cannot resume a worker")
    if active and scheduler.get("runState") not in {None, "running"}:
        raise ValueError("Run is not running; a phase declaration cannot resume it. A compatible live worker may use task-recover with native required-check receipts for its recorded failure, or task-continue for explicit operator gate resolution. Missing capability cannot be backfilled. Only disconnected workers use native Resume. Never launch a duplicate worker.")
    # Settlement presets belong to the existing terminal-verifier/lifecycle
    # path, never checklist update. Do not clone its HITL, async-CI or explicit
    # hosted-failure-override policy here; those gates remain authoritative.
