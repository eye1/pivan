import re
from uuid import uuid4
from datetime import datetime, timezone

from task_retention_policy import instant, iso, TERMINAL

STATUS = r"^(?:## Status:|\*\*Status:\*\*)\s*(.+)$"
FIELDS = ("Closed at", "Closure ID")


def status(text):
    values = re.findall(STATUS, text, re.M)
    if len(values) != 1:
        raise ValueError("lifecycle conflict: ambiguous checklist status; repair canonical status through its owner")
    return values[0].strip()


def fact(text):
    fields = [re.findall(r"^\*\*" + label + r":\*\*\s*(.*?)\s*$", text, re.M) for label in FIELDS]
    if not any(fields):
        return None
    if any(len(values) != 1 for values in fields):
        raise ValueError("lifecycle conflict: incomplete/duplicate closure fact; restore owner-written checklist evidence")
    at, identity = (values[0] for values in fields)
    try:
        at = iso(instant(at))
    except ValueError as error:
        raise ValueError("missing closure date: malformed Closed at instant; restore actual zoned owner evidence") from error
    if not re.fullmatch(r"[a-f0-9]{32}", identity):
        raise ValueError("lifecycle conflict: malformed Closure ID; restore owner-written checklist evidence")
    return at, identity


def remove(text):
    for label in FIELDS:
        text = re.sub(r"^\*\*" + label + r":\*\*[^\n]*\n?", "", text, flags=re.M)
    return text


def record(text, closure=None):
    at, identity = closure or (iso(datetime.now(timezone.utc).replace(microsecond=0)), uuid4().hex)
    text = remove(text)
    match = re.search(STATUS, text, re.M)
    if match is None:
        raise ValueError("missing canonical checklist status")
    return text[:match.end()] + f"\n**Closed at:** {at}\n**Closure ID:** {identity}" + text[match.end():]


def closing(text, new_text):
    if status(text) in TERMINAL and fact(text) is not None:
        return new_text
    return record(new_text)


def resolve_legacy(root, task, text, metadata):
    from task_retention_provenance import snapshot
    from task_scratch_closure import resolve
    if status(text) not in TERMINAL:
        raise ValueError("closure resolution requires an already-terminal canonical task; no lifecycle change performed")
    _, proof = resolve(root, task, text, metadata, snapshot(root, [task], scratch=True))
    if instant(proof[1]) > datetime.now(timezone.utc):
        raise ValueError("future actual closure timestamp; reconcile owner evidence before resolution")
    return text if fact(text) else record(text, (proof[1], uuid4().hex))
