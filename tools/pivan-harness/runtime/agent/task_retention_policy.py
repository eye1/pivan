from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import json
import re

TERMINAL = {"✅ Done": "Done", "❌ Cancelled": "Cancelled"}

MAX_SECONDS = 87600 * 3600


@dataclass(frozen=True)
class Policy:
    worktreeSeconds: int = 21600
    disposableScratchSeconds: int = 21600
    evidenceScratchSeconds: int = 604800
    originBranchSeconds: int = 604800
    systemTempSeconds: int = 86400

    def __post_init__(self):
        for value in asdict(self).values():
            if type(value) is not int or not 3600 <= value <= MAX_SECONDS or value % 3600:
                raise ValueError("Cleanup periods must be whole hours from 1 to 87600; preserve resources")

    def as_dict(self):
        return asdict(self)


def instant(value):
    if not isinstance(value, str):
        raise ValueError("terminal timestamp must be an explicit UTC instant")
    result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if result.tzinfo is None:
        raise ValueError("terminal timestamp must have an explicit timezone")
    return result.astimezone(timezone.utc)


def iso(value):
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def terminal_generation(checklist, metadata, revision):
    statuses = re.findall(r"^(?:## Status:|\*\*Status:\*\*)\s*(.+)$", checklist, re.M)
    if len(statuses) != 1:
        raise ValueError("ambiguous checklist status")
    status = statuses[0]
    if status not in TERMINAL:
        if status not in ("🟡 Not started", "🟡 In progress", "🔴 Blocked"):
            raise ValueError("unknown checklist status")
        return None
    epoch = None
    transitions = []
    if metadata is not None:
        if not isinstance(metadata, dict) or metadata.get("schemaVersion") != 1:
            raise ValueError("malformed Kanban metadata")
        lane = metadata.get("currentLane")
        if lane not in (None, "Done", TERMINAL[status]):
            raise ValueError("checklist/Kanban terminal state conflict")
        transitions = metadata.get("transitions", [])
        if not isinstance(transitions, list):
            raise ValueError("malformed terminal history")
        previous = None
        for transition in transitions:
            if not isinstance(transition, dict):
                raise ValueError("malformed terminal transition")
            at = transition.get("at")
            if at is not None:
                dated = instant(at)
                if previous is not None and dated < previous:
                    raise ValueError("unordered terminal history")
                previous = dated
        if transitions:
            last = transitions[-1]
            if last.get("toLane") not in ("Done", TERMINAL[status]):
                raise ValueError("terminal history cannot rule out a reopen")
            if last.get("at") is not None:
                epoch = instant(last["at"])
    fingerprint = hashlib.sha256(json.dumps(
        [status, transitions, revision], sort_keys=True, separators=(",", ":")
    ).encode()).hexdigest()
    return {"generation": fingerprint, "terminalAt": iso(epoch) if epoch else None}


def current_closure(checklist, now, seconds):
    if now.tzinfo is None or now.utcoffset() != timedelta(0):
        raise ValueError("injected clock must be UTC")
    statuses = re.findall(r"^(?:## Status:|\*\*Status:\*\*)[^\S\n]*(.+)$", checklist, re.M)
    if len(statuses) != 1:
        raise ValueError("ambiguous checklist status; preserve")
    status = statuses[0].strip()
    if status not in TERMINAL:
        if status not in ("🟡 Not started", "🟡 In progress", "🔴 Blocked"):
            raise ValueError("unknown checklist status; preserve")
        return {"state": "nonterminal", "reason": "task is not terminal"}
    dates = re.findall(r"^\*\*Closed at:\*\*[^\S\n]*([^\n]*)$", checklist, re.M)
    if len(dates) != 1:
        raise ValueError("closure timestamp unavailable: missing/duplicate Closed at; preserve")
    try:
        closure = instant(dates[0].strip())
    except ValueError:
        raise ValueError("malformed Closed at: explicit zoned instant required; preserve") from None
    if closure > now:
        raise ValueError("future Closed at; preserve")
    try:
        eligible = closure + timedelta(seconds=seconds)
    except OverflowError:
        raise ValueError("closure plus cleanup period exceeds supported date range; preserve") from None
    generation = hashlib.sha256(json.dumps([status, iso(closure)]).encode()).hexdigest()
    return {"state": "eligible" if now >= eligible else "retained",
            "reason": "current canonical Closed at", "closedAt": iso(closure),
            "eligibleAt": iso(eligible), "generation": generation}


def plan_scratch(checklist, metadata, revision, now, *, category=None, policy=None):
    if category not in (None, "evidence", "disposable"):
        raise ValueError("unknown scratch category")
    policy = policy or Policy()
    seconds = policy.disposableScratchSeconds if category == "disposable" else policy.evidenceScratchSeconds
    return current_closure(checklist, now, seconds)


def plan_worktree(checklist, now, *, policy=None):
    decision = current_closure(checklist, now, (policy or Policy()).worktreeSeconds)
    if decision["state"] == "nonterminal":
        record = {"generation": None, "terminalAt": None, "notTerminalSince": iso(now),
                  "firstObservedAt": iso(now), "lastObservedAt": iso(now)}
    else:
        record = {"generation": decision["generation"], "terminalAt": decision["closedAt"],
                  "clockAt": decision["closedAt"], "clockSource": "terminal timestamp",
                  "firstObservedAt": iso(now), "lastObservedAt": iso(now)}
    return decision, record
