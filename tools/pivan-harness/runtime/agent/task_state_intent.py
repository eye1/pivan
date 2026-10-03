"""Small, explicit task-state intents; persistence and policy have existing owners."""
from datetime import datetime, timezone
import re

from checklist_progress import visible_lines
from kanban_checkpoint_policy import CHECKPOINT_LANES, status_of


class IntentRefused(ValueError):
    def __init__(self, cause, recovery=None):
        super().__init__(cause)
        self.recovery = recovery


def complete_items(content, labels, section=None):
    lines = content.splitlines(keepends=True)
    visible = list(visible_lines(content))
    headings = []
    items = []
    for index, line in enumerate(visible):
        heading = re.match(r"^(#{1,6})\s+(.+?)\s*$", line)
        if heading:
            depth = len(heading[1])
            headings = [(level, text) for level, text in headings if level < depth]
            headings.append((depth, heading[2]))
        item = re.match(r"^(\s*- \[)([ xX-])(\]\s+)(.+?)\s*$", line)
        if item and (section is None or any(text == section for _, text in headings)):
            items.append((index, item))
    changed = False
    for label in labels:
        matches = [(index, match) for index, match in items if match[4] == label]
        if len(matches) != 1:
            candidates = [f"line {index + 1}: {match[4][:160]}" for index, match in (matches or items)[:8]]
            raise ValueError(f"Item target {label[:160]!r}: {'ambiguous' if matches else 'missing'}; "
                             f"qualify with --section; candidates: {candidates}")
        index, match = matches[0]
        if match[2] == "-":
            raise ValueError(f"Item conflict: {label[:160]!r} is cancelled")
        prefix = match[1].replace("\t", "    ")
        indent = len(prefix) - len(prefix.lstrip())
        for raw in visible[index + 1:]:
            raw = raw.replace("\t", "    ")
            if re.match(r"^#{1,6}\s", raw):
                break
            bullet = re.match(r"^(\s*)(?:[-*+]|\d+[.)])\s+", raw)
            if not bullet:
                continue
            if len(bullet[1]) <= indent:
                break
            if re.match(r"^\s*[-*+]\s+\[ \]", raw):
                raise ValueError(f"Item conflict: {label[:160]!r} has unfinished descendants")
        if match[2] == " ":
            start = match.start(2)
            lines[index] = lines[index][:start] + "x" + lines[index][start + 1:]
            visible[index] = lines[index].rstrip("\r\n")
            changed = True
    return "".join(lines), changed


def apply_intent(content, metadata, intent):
    scheduler = metadata.get("scheduler") or {}
    if metadata.get("schemaVersion") != 3 or (metadata.get("localValidation") or {}).get("version") != 2:
        raise ValueError("Intent updates require schema3/journal2; no automatic migration")
    if status_of(content) not in {"🟡 In progress", "🔴 Blocked"} or scheduler.get("runState") == "cancelled":
        raise ValueError("Intent update requires an active nonterminal task")
    phase = intent.get("phase")
    condition = intent.get("condition")
    if condition is not None and phase is None:
        raise ValueError("--condition requires explicit --phase")
    stopped = scheduler.get("stopRequested") or scheduler.get("pauseRequested")
    if stopped and (intent.get("complete") or not phase or condition not in {"blocked", "needs-operator"}):
        raise ValueError("Stop/pause requested; only an explicit observational non-working declaration is allowed")
    for key, actual in (("expect_next_action", metadata.get("handoffNextAction")),
                        ("expect_phase", metadata.get("currentLane"))):
        expected = intent.get(key)
        if expected is not None:
            expected = CHECKPOINT_LANES[expected] if key == "expect_phase" else expected
            if expected != actual:
                raise ValueError(f"Field conflict: {key.removeprefix('expect_')} is {actual!r}, expected {expected!r}")
    candidate, changed = complete_items(content, intent.get("complete") or [], intent.get("section"))
    next_action = intent.get("next_action")
    if next_action is not None:
        if not next_action.strip():
            raise ValueError("--next-action must be nonempty")
        if metadata.get("handoffNextAction") != next_action:
            metadata["handoffNextAction"] = next_action
            metadata["lastUpdated"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
            changed = True
    if phase and not (intent.get("evidence") or "").strip():
        raise ValueError("Explicit phase declaration requires --evidence; bookkeeping does not")
    return candidate, changed
