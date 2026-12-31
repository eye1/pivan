from __future__ import annotations

from datetime import datetime
import json
import re
import shlex

DONE_STATUS = "✅ Done"
CANCELLED_STATUS = "❌ Cancelled"
BLOCKED_STATUS = "🔴 Blocked"
NOT_STARTED_STATUS = "🟡 Not started"
BLOCKED_BY_LINE_RE = re.compile(r"^Blocked by:\s+(E\d{4})/(T(?!0000)[0-9]{4})\s+[—–-]\s+.+$")
KANBAN_CLOSE_REASON = "finalize helper — task closed"
CAPABILITY = {
    "protocol": "pivan-task-completion",
    "version": 1,
    "judgment": "caller-attributed",
    "nextAction": "caller-supplied",
    "cancel": True,
    "evidenceAdmission": False,
    "workerOutcomeMutation": False,
}


class FinalizeError(RuntimeError):
    pass


def epic_ref(epic_slug: str) -> str:
    match = re.match(r"^(E\d{4})-", epic_slug)
    if not match:
        raise FinalizeError(f"could not derive epic reference from {epic_slug}")
    return match.group(1)


def task_ref(epic_slug: str, task_id: str) -> str:
    return f"{epic_ref(epic_slug)}/{task_id}"


def prior_completion(checklist: bytes | None, *, cancel: bool = False) -> tuple[bool, str | None, str | None]:
    text = (checklist or b"").decode("utf-8")
    terminal = CANCELLED_STATUS if cancel else DONE_STATUS
    if not re.search(r"^(?:## Status:|\*\*Status:\*\*)\s+" + terminal + r"\s*$", text, re.MULTILINE):
        return False, None, None
    kind = "cancellation" if cancel else "completion"
    attributions = re.findall(rf"^Task {kind} accepted by (.+?)\.(?: Judgment: (.*))?$", text, re.MULTILINE)
    actor, judgment = attributions[-1] if attributions else ("prior lifecycle (attribution unavailable)", None)
    return True, actor, judgment


def checklist_terminal_status(text: str, path: str, *, cancel: bool = False) -> str:
    terminal = CANCELLED_STATUS if cancel else DONE_STATUS
    match = re.search(r"^(## Status:|\*\*Status:\*\*)[ \t]+(.+)$", text, re.MULTILINE)
    if match is None:
        raise FinalizeError(f"missing Status line in {path}")
    status = match[2].strip()
    if status == terminal:
        return text
    if status in {DONE_STATUS, CANCELLED_STATUS}:
        raise FinalizeError(f"Cannot replace terminal checklist status {status} with {terminal}.")
    return text[:match.start()] + f"{match[1]} {terminal}" + text[match.end():]


def checklist_attribution(text: str, new_text: str, actor: str | None, judgment: str | None, *, cancel: bool = False) -> str:
    if new_text != text and actor:
        kind = "cancellation" if cancel else "completion"
        attribution = f"Task {kind} accepted by {actor}."
        if judgment:
            attribution += " Judgment: " + " ".join(judgment.split())
        if not re.search(r"^##[ \t]+Notes?\b", new_text, re.MULTILINE | re.IGNORECASE):
            new_text += ("\n" if new_text.endswith("\n") else "\n\n") + "## Notes\n"
        new_text += ("\n" if new_text.endswith("\n") else "\n\n") + attribution + "\n"
    return new_text


def append_evidence_note(existing: str | None, note: str) -> str:
    existing = " ".join((existing or "").split())
    if not existing or existing == "pending":
        return note
    if note in existing:
        return existing
    return f"{existing}; {note}"


def parse_kanban_close(text: str, path: str) -> dict:
    metadata = json.loads(text) if text.strip() else {}
    if not isinstance(metadata, dict):
        raise FinalizeError(f"invalid kanban.json object at {path}")
    if metadata.get("schemaVersion") != 1:
        raise FinalizeError(f"kanban.json must use schemaVersion 1 before finalization: {path}")
    transitions = metadata.get("transitions")
    if not isinstance(transitions, list):
        raise FinalizeError(f"kanban.json transitions must be an array before finalization: {path}")
    return metadata


def _event_instant(item):
    try:
        at = datetime.fromisoformat(item["at"].replace("Z", "+00:00"))
        return at if at.tzinfo is not None else None
    except (KeyError, TypeError, AttributeError, ValueError):
        return None


def kanban_close_recorded(metadata, closed_at=None, *, lane="Done"):
    if metadata.get("currentLane") != lane:
        return False
    transitions = metadata["transitions"]
    closes = [
        (index, item) for index, item in enumerate(transitions) if isinstance(item, dict)
        and item.get("reason") == KANBAN_CLOSE_REASON and item.get("toLane") == lane
    ]
    if closed_at is not None:
        return any(item.get("at") == closed_at for _, item in closes)
    latest_close, close_index = max(
        ((at, index) for index, item in closes if (at := _event_instant(item)) is not None),
        default=(None, -1),
    )
    if latest_close is None:
        return False
    for index, item in enumerate(transitions):
        if isinstance(item, dict) and item.get("toLane") not in (None, lane):
            at = _event_instant(item)
            if (at is None and index > close_index) or (at is not None and at > latest_close):
                return False
    return True


def close_evidence_note(actor: str, judgment: str | None, *, cancel: bool = False) -> str:
    kind = "cancellation" if cancel else "completion"
    note = f"Task {kind} accepted by {actor}; independent worker, validation and delivery observations are unchanged."
    return append_evidence_note(note, "Judgment: " + " ".join(judgment.split())) if judgment else note


def apply_kanban_close(metadata: dict, note: str, now: str | None, active_states: tuple[str, ...],
                       next_action: str | None = None, *, lane: str = "Done") -> str:
    if now is not None:
        from_lane = metadata.get("currentLane")
        transition = {
            "at": now,
            "fromLane": from_lane if isinstance(from_lane, str) else None,
            "toLane": lane,
            "reason": KANBAN_CLOSE_REASON,
            "evidence": note,
        }
        if next_action is not None:
            transition["nextAction"] = next_action
        metadata["transitions"].append(transition)
        metadata["lastUpdated"] = now
        metadata["handoffEvidence"] = append_evidence_note(metadata.get("handoffEvidence"), note)
    if next_action is not None:
        metadata["handoffNextAction"] = next_action
    metadata["currentLane"] = lane
    metadata["substate"] = "Cancelled" if lane == "Cancelled" else "Complete"
    settle_kanban_run(metadata, active_states)
    return json.dumps(metadata, indent=2, ensure_ascii=False) + "\n"


def settle_kanban_run(metadata: dict, active_states: tuple[str, ...]) -> None:
    scheduler = metadata.get("scheduler")
    if isinstance(scheduler, dict) and scheduler.get("runState") in active_states:
        entry = {
            "field": "scheduler",
            "value": scheduler,
            "reason": "Active worker observation retained at task closure; not a worker outcome.",
        }
        evidence = metadata.get("historicalExecutionEvidence", [])
        if entry not in evidence:
            metadata["historicalExecutionEvidence"] = [*evidence, entry]
        metadata["scheduler"] = {**scheduler, "runState": "idle"}
    metadata["ownerSession"] = None


def close_delta_only(before: dict, current: dict, active_states: tuple[str, ...]) -> bool:
    if current.get("currentLane") != "Done" or current.get("substate") != "Complete":
        return False
    expected = dict(before, currentLane="Done", substate="Complete")
    settle_kanban_run(expected, active_states)
    old_events, events = before.get("transitions"), current.get("transitions")
    if not isinstance(old_events, list) or not isinstance(events, list):
        return False
    if events != old_events:
        if len(events) != len(old_events) + 1 or events[:-1] != old_events:
            return False
        event = events[-1]
        if (not isinstance(event, dict) or set(event) - {"nextAction"} != {"at", "fromLane", "toLane", "reason", "evidence"}
                or event["fromLane"] != before.get("currentLane") or event["toLane"] != "Done"
                or event["reason"] != KANBAN_CLOSE_REASON
                or not isinstance(event["evidence"], str)
                or not event["evidence"].startswith("Task completion accepted by ")):
            return False
        expected["transitions"] = events
        expected["lastUpdated"] = event["at"]
        expected["handoffEvidence"] = append_evidence_note(before.get("handoffEvidence"), event["evidence"])
        if "nextAction" in event:
            next_action = event["nextAction"]
            if not isinstance(next_action, str) or not next_action.strip():
                return False
            expected["handoffNextAction"] = next_action
    return current == expected


def same_close(before, current):
    def protected(board):
        data = {k: v for k, v in board.items() if k != "remoteCi"}
        if "repositories" in data:
            data["repositories"] = [
                {**repo, "pullRequests": [{k: v for k, v in pr.items() if k != "changeSize"}
                                           for pr in repo.get("pullRequests", [])]}
                for repo in data["repositories"]
            ]
        return data

    return protected(before) == protected(current)


def pr_metadata_has_merged_pr(raw: object) -> bool:
    items = raw if isinstance(raw, list) else [raw]
    for item in items:
        if not isinstance(item, dict):
            continue
        state = str(item.get("state") or "").upper()
        if item.get("merged") is True or item.get("mergedAt") or item.get("mergeCommit") or state == "MERGED":
            return True
    return False


def busy_enrollment_payload(returncode: int, stdout: str, stderr: str) -> object:
    try:
        return json.loads(stdout) if returncode == 2 and not stderr.strip() else None
    except ValueError:
        return None


def busy_enrollment_lock(diagnostic: dict, kanban_path: str) -> str | None:
    if diagnostic == {
        "outcome": "busy", "reason": "remote-ci-lock-held", "kanban": kanban_path,
        "lock": diagnostic.get("lock"),
    } and isinstance(diagnostic["lock"], str) and diagnostic["lock"] in {"remote-ci-operation.lock", "remote-ci-control.lock"}:
        return diagnostic["lock"]
    return None


def without_completed_blockers(text: str, completed_ref: str) -> tuple[str, int, int, bool] | None:
    lines = text.splitlines(keepends=True)
    next_lines: list[str] = []
    removed_count = 0
    remaining_blocker_count = 0
    for line in lines:
        content = line.rstrip("\r\n")
        match = BLOCKED_BY_LINE_RE.match(content)
        if match and f"{match.group(1)}/{match.group(2)}" == completed_ref:
            removed_count += 1
            continue
        if match:
            remaining_blocker_count += 1
        next_lines.append(line)

    if removed_count == 0:
        return None

    status_changed = False
    if remaining_blocker_count == 0:
        for index, line in enumerate(next_lines):
            content = line.rstrip("\r\n")
            newline = line[len(content) :]
            if content == f"## Status: {BLOCKED_STATUS}":
                next_lines[index] = f"## Status: {NOT_STARTED_STATUS}{newline}"
                status_changed = True
                break

    next_text = "".join(next_lines)
    return next_text, removed_count, remaining_blocker_count, status_changed


def next_action_refusal(next_action: str, resolve_closure: bool, has_kanban: bool) -> str | None:
    if not next_action.strip():
        return "--next-action must not be empty or whitespace-only."
    if resolve_closure:
        return "--next-action cannot be used with --resolve-closure."
    if not has_kanban:
        return "--next-action requires a task with kanban.json."
    return None


def refusal_outcome(lifecycle_persisted: bool, otherwise: str) -> str:
    return "finalized-partial" if lifecycle_persisted else otherwise


def recovery_next_action(next_action: str | None, pending_tail: str | None, task_dir: str,
                         resolve_closure: bool, pr_json: str | None, next_action_text: str | None,
                         *, cancel: bool = False) -> str:
    recovery = f"pivan-harness task-finalize {shlex.quote(task_dir)} --close-authorized"
    if resolve_closure:
        recovery += " --resolve-closure"
    if cancel:
        recovery += " --cancel"
    if pr_json is not None:
        recovery += f" --pr-json {shlex.quote(pr_json)}"
    if next_action_text is not None:
        recovery += f" --next-action={shlex.quote(next_action_text)}"
    return (next_action or "Inspect the reported refusal.") + (
        f" After resolving {pending_tail or 'the named tail'} under current ownership/controls, "
        f"reconcile with {recovery}. Prior acceptance is retained; no native binding is fabricated.")
