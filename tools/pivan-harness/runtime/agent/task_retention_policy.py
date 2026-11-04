"""Pure terminal-task retention clocks. Never use mtime or display completion dates."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import json
import re
from task_cleanup_configuration import Policy

RETENTION = timedelta(days=7)
SCRATCH_RETENTION = timedelta(days=7)
DISPOSABLE_SCRATCH_RETENTION = timedelta(hours=6)
WORKTREE_RETENTION = timedelta(hours=6)
TERMINAL = {"✅ Done": "Done", "❌ Cancelled": "Cancelled"}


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
    """Extract a conservative clock; the caller supplies durable admission revision.

    A transition is usable only when it is the last lifecycle transition, has an
    unambiguous terminal destination and every dated transition is ordered. A
    missing terminal timestamp receives grace, never a guessed historical date.
    """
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
        # Older cancelled tasks may project to Done. This is not itself a clock.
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
    """One current owner-written date; no board, history or observation clock."""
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


def validate_legacy_worktree_clock(record):
    """Preserve old physical clocks without treating them as terminal-age proof."""
    epoch = instant(record["clockAt"])
    first, last = instant(record["firstObservedAt"]), instant(record["lastObservedAt"])
    if last < first or epoch > first:
        raise ValueError("corrupt physical worktree observation")
    if record["clockSource"] == "first-observed grace":
        if epoch != first:
            raise ValueError("physical worktree grace predates observation")
    elif record["clockSource"] == "physical creation":
        if instant(record.get("createdAt")) != epoch:
            raise ValueError("physical creation disagrees with retained clock")
    else:
        raise ValueError("unknown physical worktree clock source")


def plan_worktree(checklist, metadata, revision, previous, now, *, policy=None):
    """Current closure only; compatible records retain journals, never authority."""
    decision = current_closure(checklist, now, (policy or Policy()).worktreeSeconds)
    if decision["state"] == "nonterminal":
        record = {"generation": None, "terminalAt": None, "notTerminalSince": iso(now),
                  "firstObservedAt": iso(now), "lastObservedAt": iso(now)}
    else:
        record = {"generation": decision["generation"], "terminalAt": decision["closedAt"],
                  "clockAt": decision["closedAt"], "clockSource": "terminal timestamp",
                  "firstObservedAt": iso(now), "lastObservedAt": iso(now)}
    return decision, record


def plan_clock(checklist, metadata, revision, previous, now, *, retention=RETENTION):
    """Return decision plus proposed ledger record, without persistence or I/O.

    The first observation of unknown history starts grace. Changing generation
    replaces that record; nonterminal state invalidates it. Callers must preserve
    the old record on diagnostic failures and persist only during explicit apply.
    """
    if now.tzinfo is None or now.utcoffset() != timedelta(0):
        raise ValueError("injected clock must be UTC")
    generation = terminal_generation(checklist, metadata, revision)
    if generation is None:
        return {"state": "nonterminal", "reason": "task is not terminal"}, {
            "generation": None, "terminalAt": None, "notTerminalSince": iso(now),
            "firstObservedAt": iso(now), "lastObservedAt": iso(now),
        }
    terminal_at = generation["terminalAt"]
    if terminal_at and instant(terminal_at) > now:
        raise ValueError("future terminal timestamp")
    if previous is not None and instant(previous["lastObservedAt"]) > now:
        raise ValueError("clock rollback")
    if previous is not None and previous.get("generation") == generation["generation"]:
        epoch = instant(previous["clockAt"])
        if epoch > now or instant(previous["firstObservedAt"]) > now:
            raise ValueError("clock rollback or corrupt grace record")
        record = {**previous, "lastObservedAt": iso(now)}
    else:
        # Changed lifecycle provenance without a new terminal timestamp could be
        # an unobserved reopen/reclose. It never inherits a previously old epoch.
        use_terminal = terminal_at and (previous is None or terminal_at != previous.get("terminalAt"))
        if previous and previous.get("notTerminalSince") and terminal_at:
            use_terminal = use_terminal and instant(terminal_at) > instant(previous["notTerminalSince"])
        if previous and previous.get("terminalAt") and terminal_at and instant(terminal_at) < instant(previous["terminalAt"]):
            raise ValueError("terminal history moved backwards")
        epoch = instant(terminal_at) if use_terminal else now
        record = {**generation, "firstObservedAt": iso(now), "lastObservedAt": iso(now),
                  "clockAt": iso(epoch), "clockSource": "terminal timestamp" if use_terminal else "first-observed grace"}
    eligible = epoch + retention
    return {"state": "eligible" if now >= eligible else "retained",
            "reason": record["clockSource"],
            "eligibleAt": iso(eligible), "generation": generation["generation"]}, record
