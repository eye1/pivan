import json

from task_closure import status, fact
from task_retention_policy import TERMINAL, instant, iso
import task_retention_provenance as provenance

HISTORY = "history unavailable/truncated: restore complete relevant Git history and retry read-only inspection"
MISSING = ("latest actual closure timestamp unavailable; missing closure date: restore dated owner evidence, then separately authorize "
           "task-finalize <task> --close-authorized --resolve-closure; if unrecoverable, separately authorize exact-target manual disposition")
CONFLICT = "lifecycle conflict: closure evidence predates the latest canonical reopen; restore actual current-lifecycle owner evidence"


def events(metadata):
    if metadata is None:
        return []
    if not isinstance(metadata, dict) or metadata.get("schemaVersion") != 1:
        raise ValueError("lifecycle conflict: malformed closure evidence; restore valid owner metadata")
    history = metadata.get("transitions", [])
    if not isinstance(history, list) or any(not isinstance(item, dict) for item in history):
        raise ValueError("lifecycle conflict: malformed closure history; restore valid owner metadata")
    return history


def event_key(item):
    values = item.get("toLane"), item.get("at"), item.get("reason")
    if any(value is not None and not isinstance(value, str) for value in values):
        raise ValueError("lifecycle conflict: malformed close event; restore valid owner evidence")
    return values


def legacy(rows, boundary, wanted, current):
    start = boundary + 1
    if start >= len(rows):
        raise ValueError(HISTORY)
    end = start
    while end + 1 < len(rows) and rows[end + 1][2] not in TERMINAL:
        end += 1
    earlier = events(rows[end][3])
    existing = {event_key(item) for item in earlier}
    if end + 1 < len(rows):
        existing.update(event_key(item) for item in events(rows[end + 1][3]))
    committed = events(rows[0][3])
    current_events = events(current)
    def owned(entries):
        return {event_key(item) for item in entries if item.get("reason") == "finalize helper — task closed"}
    if owned(current_events) != owned(committed):
        raise ValueError("uncommitted lifecycle state: actual close events differ from HEAD; commit or reconcile the owner write")
    dated = {}
    previous = None
    for item in committed:
        at = item.get("at")
        if at is not None:
            try:
                date = instant(at)
            except ValueError as error:
                raise ValueError("missing closure date: malformed dated lifecycle evidence; restore actual zoned owner evidence") from error
            if previous is not None and date < previous:
                raise ValueError("rejected ordering: dated lifecycle events run backwards; reconcile actual owner chronology, not file commit order")
            previous = date
    for index, row in enumerate(rows[:end + 1]):
        for item in events(row[3]):
            key = event_key(item)
            if (item.get("toLane") in ("Done", TERMINAL[wanted])
                    and item.get("reason") == "finalize helper — task closed"
                    and key not in existing):
                dated[key] = (item, index)
    closed = events(rows[boundary][3])
    before = {event_key(item) for item in events(rows[start][3])}
    if (closed and closed[-1].get("toLane") in ("Done", TERMINAL[wanted])
            and event_key(closed[-1]) not in before | existing):
        dated.setdefault(event_key(closed[-1]), (closed[-1], boundary))
    if not dated:
        if any(item.get("reason") == "finalize helper — task closed" for item in committed):
            raise ValueError(CONFLICT)
        raise ValueError(MISSING)
    origins = {key: index for key, (_, index) in dated.items()}
    first = max(origins.values())
    earliest = [key for key, index in origins.items() if index == first]
    if len(earliest) != 1 or any(index > boundary for index in origins.values() if index != first):
        raise ValueError("lifecycle conflict: ambiguous actual close events before canonical closure; reconcile through its owner")
    item = dated[earliest[0]][0]
    if event_key(item) not in {event_key(entry) for entry in committed}:
        raise ValueError("lifecycle conflict: committed actual close evidence was changed/removed; restore original current-lifecycle owner evidence")
    if event_key(item) not in {event_key(entry) for entry in current_events}:
        raise ValueError("uncommitted lifecycle state: actual closure evidence changed; commit or reconcile the owner write before expiry")
    if item.get("at") is None:
        raise ValueError(MISSING)
    return iso(instant(item["at"])), event_key(item)


def resolve(root, task, checklist, metadata, snapshot, *, legacy_only=False):
    relative = str(task.relative_to(root))
    wanted = status(checklist)
    if wanted not in TERMINAL:
        return None, [wanted]
    current_fact = fact(checklist)
    head = snapshot.get("head")
    if not head or snapshot.get("shallow"):
        raise ValueError(HISTORY)
    def read(revision):
        text = provenance.committed_file(root, revision, relative + "/checklist.md")
        raw = provenance.committed_file(root, revision, relative + "/kanban.json")
        if text is None:
            raise ValueError(HISTORY)
        if raw is None and provenance.git(root, "ls-tree", "--name-only", revision, "--", relative + "/kanban.json").strip():
            raise ValueError(HISTORY)
        return text, json.loads(raw) if raw else None
    head_text, head_metadata = read(head)
    if status(head_text) != wanted or fact(head_text) != current_fact:
        raise ValueError("uncommitted lifecycle state: checklist status/closure differs from HEAD; commit or reconcile its owner write")
    rows = []
    boundary = None
    for commit in snapshot["histories"].get(relative, []):
        text, board = read(commit)
        state = status(text)
        rows.append((commit, text, state, board))
        if boundary is None and state != wanted:
            if state in TERMINAL:
                raise ValueError("lifecycle conflict: terminal status changed without an open epoch; reconcile through its owner")
            boundary = len(rows) - 2
        elif boundary is not None and state in TERMINAL:
            break
    if boundary is None or boundary < 0:
        if (not current_fact and not events(head_metadata)
                and relative not in snapshot.get("truncated", set())):
            raise ValueError(MISSING)
        raise ValueError(HISTORY)
    if relative in snapshot.get("truncated", set()) and rows[-1][2] not in TERMINAL:
        raise ValueError(HISTORY)
    if current_fact and not legacy_only:
        at, identity = current_fact
        if fact(rows[boundary][1]) == current_fact:
            if any(fact(row[1]) == current_fact for row in rows[boundary + 1:]):
                raise ValueError(CONFLICT)
        else:
            _, legacy_proof = resolve(root, task, checklist, metadata, snapshot, legacy_only=True)
            if legacy_proof[1] != at:
                raise ValueError("lifecycle conflict: resolved closure date disagrees with committed owner evidence")
        closure = (at, identity)
    else:
        at, identity = legacy(rows, boundary, wanted, metadata)
        closure = (at, identity)
    projected = {"schemaVersion": 1, "currentLane": TERMINAL[wanted],
                 "transitions": [{"toLane": TERMINAL[wanted], "at": closure[0]}]}
    return projected, [rows[boundary][0], closure[0], closure[1]]
