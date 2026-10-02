"""Pure terminal-task retention clocks. Never use mtime or display completion dates."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from copy import deepcopy
import hashlib
import json
import re

RETENTION = timedelta(days=7)  # Scratch/distributions retain their existing policy.
WORKTREE_RETENTION = timedelta(hours=24)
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


def semantic_transition(transition):
    """Only schema-v1 optional nullable metadata has absent/null equivalence.

    Keep canonical lane/reason/timestamp fields and all non-null values exact;
    this is not history repair or normalization of ambiguous lifecycle facts.
    """
    return {key: value for key, value in transition.items()
            if key not in ("phase", "evidence", "nextAction") or value is not None}


def terminal_generation(checklist, metadata, revision, *, semantic=True):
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
        if not isinstance(metadata, dict) or metadata.get("schemaVersion") not in (1, 2, 3):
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
        [status, [semantic_transition(item) for item in transitions] if semantic else transitions, revision],
        sort_keys=True, separators=(",", ":")
    ).encode()).hexdigest()
    return {"generation": fingerprint, "terminalAt": iso(epoch) if epoch else None}


def plan_clock(checklist, metadata, revision, previous, now):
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
    matching = previous is not None and previous.get("generation") == generation["generation"]
    if previous is not None and not matching:
        # Migrate only an exact old/raw fingerprint of the currently proved
        # lifecycle. Never backdate an unprovable old record or reset the ledger.
        legacy = terminal_generation(checklist, metadata, revision, semantic=False)
        matching = previous.get("generation") == legacy["generation"]
        if not matching and terminal_at and previous.get("terminalAt") is None:
            # The old structural provenance reader could demote this exact
            # boundary solely for optional-null drift. Prove that old identity
            # before preserving its grace; never upgrade it to an earlier clock.
            demoted = deepcopy(metadata)
            demoted["transitions"][-1]["at"] = None
            matching = any(previous.get("generation") == terminal_generation(
                checklist, demoted, revision, semantic=semantic)["generation"]
                for semantic in (True, False))
    if matching:
        epoch = instant(previous["clockAt"])
        if epoch > now or instant(previous["firstObservedAt"]) > now:
            raise ValueError("clock rollback or corrupt grace record")
        record = {**previous, **generation, "lastObservedAt": iso(now)}
    else:
        # Changed lifecycle provenance without a new terminal timestamp could be
        # an unobserved reopen/reclose. It never inherits a previously old epoch.
        use_terminal = terminal_at and (previous is None or terminal_at != previous.get("terminalAt"))
        if previous and previous.get("clockSource") == "first-observed grace" and terminal_at:
            use_terminal = use_terminal and instant(terminal_at) > instant(previous["firstObservedAt"])
        if previous and previous.get("notTerminalSince") and terminal_at:
            use_terminal = use_terminal and instant(terminal_at) > instant(previous["notTerminalSince"])
        if previous and previous.get("terminalAt") and terminal_at and instant(terminal_at) < instant(previous["terminalAt"]):
            raise ValueError("terminal history moved backwards")
        epoch = instant(terminal_at) if use_terminal else now
        record = {**generation, "firstObservedAt": iso(now), "lastObservedAt": iso(now),
                  "clockAt": iso(epoch), "clockSource": "terminal timestamp" if use_terminal else "first-observed grace"}
    eligible = epoch + RETENTION
    return {"state": "eligible" if now >= eligible else "retained",
            "reason": record["clockSource"],
            "eligibleAt": iso(eligible),
            "worktreeEligibleAt": iso(epoch + WORKTREE_RETENTION),
            "worktreeEligible": now >= epoch + WORKTREE_RETENTION,
            "generation": generation["generation"]}, record
