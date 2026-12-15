import re
from dataclasses import dataclass, field
from hashlib import sha256


DONE = "✅ Done"
ACTIVE = "🟡 In progress"
NEXT = "Continue the reopened follow-up in the session that reopened it, or Start or Resume."
PHASE = re.compile(r"^###\s+Phase\s+(\S+)(?:\s|$)")
FOLLOW_UP = re.compile(r"### Phase (\S+) — Follow-up \(reopened \d{4}-\d{2}-\d{2}\)")
EFFECTS = ("checklist", "kanban", "trace", "progress")


@dataclass
class Result:
    outcome: str = "refused"
    effects: dict = field(default_factory=lambda: dict.fromkeys(EFFECTS, "not written"))
    detail: str | None = None
    successor: bool = False
    dry_run: bool = False



def single_line(value, flag):
    if not value.strip() or value.splitlines() != [value]:
        raise ValueError(f"{flag} must be a non-empty single line")
    return value.strip()


def follow_up_items(raw_items):
    items = [single_line(item, "--item") for item in raw_items]
    if any(re.match(r"^(?:(?:[-*+]|\d+[.)])\s+)?\[[ xX-]\]", item) for item in items):
        raise ValueError("--item must not start with checkbox syntax")
    return items


def with_active_status(text):
    return re.sub(r"^## Status:[^\r\n]*", f"## Status: {ACTIVE}", text, flags=re.M)


def phase_section(text, visible):
    raw = text.splitlines(keepends=True)
    first = next((i for i, line in enumerate(visible) if re.fullmatch(r"##\s+Phases\s*", line)), None)
    if first is None:
        raise ValueError("Checklist has no ## Phases section for follow-up work.")
    end = next((i for i in range(first + 1, len(visible)) if re.match(r"^#{1,2}\s+", visible[i])), len(raw))
    phases = [(i, match[1]) for i in range(first + 1, end) if (match := PHASE.match(visible[i]))]
    return raw, visible, end, phases


def follow_up_checklist(text, visible, items, date):
    raw, _, end, phases = phase_section(text, visible)
    labels = [label for _, label in phases]
    if all(re.fullmatch(r"[0-9]+", label) for label in labels):
        label = str(max(map(int, labels), default=0) + 1)
    else:
        label = f"R{max((int(label[1:]) for label in labels if re.fullmatch(r'R[0-9]+', label)), default=0) + 1}"
    heading = f"### Phase {label} — Follow-up (reopened {date})"
    newline = "\r\n" if raw[0].endswith("\r\n") else "\n"
    before = "".join(raw[:end])
    separator = "" if before.endswith(newline * 2) else newline if before.endswith(newline) else newline * 2
    phase = newline.join([heading, "", *(f"- [ ] {item}" for item in items), ""])
    return before + separator + phase + (newline if end < len(raw) else "") + "".join(raw[end:]), heading


def matching_phase(text, visible, items):
    _, visible, end, phases = phase_section(text, visible)
    if phases:
        start, _ = phases[-1]
        if (FOLLOW_UP.fullmatch(visible[start]) and
                [line for line in visible[start + 1:end] if line.strip()] == [f"- [ ] {item}" for item in items]):
            return visible[start]
    raise ValueError("In-progress task has no matching untouched reopen phase.")


def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate JSON field: {key}")
        result[key] = value
    return result


def fingerprint(data):
    return sha256(data).hexdigest() if data is not None else None


def trace_request(phase, reason, items):
    return [f"Phase: {phase.removeprefix('### ')}", f"Reason: {reason}", *(f"Follow-up: {item}" for item in items)]


def trace_recorded(trace, request):
    body = "\n".join(f"- {bullet}" for bullet in request) + "\n"
    return bool(re.search(r"^### \d{4}-\d{2}-\d{2} \d{2}:\d{2} — task reopened\n\n"
                          r"- Reopened by: [^\n]+\n- Previous closure: [^\n]+\n" + re.escape(body)
                          + r"(?=\n|\Z)", trace.decode("utf-8"), re.M))


def reopened_board(board, reason, at, evidence, scheduler):
    event = {"at": at, "fromLane": "Done", "toLane": "Coding", "reason": f"reopened — {reason}",
             "evidence": evidence, "phase": None}
    return {**board, "currentLane": "Coding", "substate": "Reopened", "lastUpdated": at,
                      "ownerSession": None, "scheduler": {**scheduler, "runState": "idle"},
                      "handoffNextAction": NEXT, "handoffEvidence": reason,
                      "transitions": [*board["transitions"], event]}


def matching_board(board, reason):
    if board is None or (board["currentLane"], board["substate"]) != ("Coding", "Reopened"):
        return None
    event = board["transitions"][-1] if board["transitions"] else {}
    if ((event.get("fromLane"), event.get("toLane"), event.get("reason"), event.get("phase"))
            == ("Done", "Coding", f"reopened — {reason}", None)
            and (board["scheduler"] or {}).get("runState") == "idle"):
        return event
    return None


def admit_status(status):
    if status not in (DONE, ACTIVE):
        raise ValueError(f"Only Done tasks may be reopened (found {status}).")


def admit_closure(text, status, closure, *, status_pattern, read_fact):
    if closure is not None:
        start = re.search(status_pattern, text, re.M).end()
        meta = re.split(r"^#{1,2}\s+", text[start:], maxsplit=1, flags=re.M)[0]
        if read_fact(meta) != closure:
            raise ValueError("Closure fields are outside checklist status metadata; restore canonical closure evidence.")
    if status == ACTIVE and closure is not None:
        raise ValueError("In-progress checklist still has a closure fact; reconcile before reopening.")


def admit_board(board, status, active_states, task):
    if board["ownerSession"] is not None or (board["scheduler"] or {}).get("runState") in active_states:
        raise ValueError("Task has an owner or active scheduler; reconcile the worker before reopening.")
    if status == DONE and (board["currentLane"], board["substate"]) != ("Done", "Complete"):
        raise ValueError(f"Kanban close is incomplete. Reconcile with task-finalize {str(task)!r} --close-authorized first.")


def recovery_evidence(board, event, receipt, recorded, original_kanban):
    if board is None and (recorded or (receipt and receipt["kanban"] is None)):
        return receipt["evidence"] if receipt else None, False
    if event is not None:
        return event.get("evidence"), False
    if (receipt and board is not None and (board["currentLane"], board["substate"]) == ("Done", "Complete")
            and receipt["kanban"] == fingerprint(original_kanban)):
        return receipt["evidence"], True
    raise ValueError("In-progress task has no matching reopen transition or pending reopen.")
