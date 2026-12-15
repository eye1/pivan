import hashlib
import re

REFUSALS = {
    "origin-channel-missing": ("origin", "inspect-kanban", "Missing guided-creator handoff channel; do not use this operation to reauthorize an already-started worker. This refusal alone does not determine worker authority. Inspect the exact existing session and current controls; use manual Kanban Start only if no worker exists."),
    "origin-channel-unavailable": ("origin", "inspect-kanban", "Originating app channel is unavailable or malformed; inspect recorded session evidence before normal Kanban recovery."),
    "capability-unavailable": ("capability", "upgrade-app-runtime", "Guided autostart capability is unavailable; upgrade app/runtime together or inspect session evidence for normal Kanban recovery."),
    "capability-unsupported": ("capability", "upgrade-app-runtime", "Guided autostart capability is unsupported; upgrade app/runtime together, never use another launch API."),
    "autostart-disabled": ("capability", "inspect-kanban", "Guided autostart was not enabled for this origin; inspect session evidence and use normal Kanban Start if no worker exists."),
    "publication-missing": ("publication", "inspect-kanban", "No matching originating-session publication receipt; a persisted ticket alone is not consent. Inspect session evidence before normal Kanban recovery; do not republish to force launch."),
    "publication-ambiguous": ("publication", "inspect-kanban", "Originating-session publication is ambiguous; preserve receipts and inspect session evidence before normal Kanban recovery."),
    "publication-invalid": ("publication", "inspect-kanban", "Originating publication evidence is invalid or unavailable; preserve it and inspect session evidence before normal Kanban recovery."),
    "target-rejected": ("target", "inspect-kanban", "Guided handoff target is unavailable, unsafe or ineligible; inspect canonical task and session evidence before normal Kanban recovery."),
    "sync-failed": ("sync", "inspect-kanban", "Creator progress synchronization failed; inspect task/session evidence before normal Kanban recovery. No launch request was submitted by this call."),
    "handoff-busy": ("handoff", "inspect-session", "Another creator handoff is in progress. This call submitted no request. Inspect the session and Kanban before manual recovery; do not republish."),
    "handoff-unavailable": ("handoff", "inspect-session", "Guided handoff transport or outcome is unavailable; inspect recorded Kanban/session evidence. A request may be retained; never blindly retry."),
    "unclassified-failure": ("handoff", "inspect-session", "Guided handoff failed for an unclassified reason; inspect recorded Kanban/session evidence. A request may be retained; never blindly retry."),
}


class Refusal(ValueError):
    def __init__(self, reason):
        self.reason = reason
        super().__init__(REFUSALS[reason][2])


def rejection(error):
    reason = error.reason if isinstance(error, Refusal) else "unclassified-failure"
    stage, recovery, message = REFUSALS[reason]
    return {"status": "rejected", "message": message, "reason": reason,
            "stage": stage, "recovery": recovery}


def validate_target_path(canonical_in_workspace):
    if not canonical_in_workspace:
        raise ValueError("task path must be canonical inside the originating workspace")


def validate_target_parts(parts):
    if len(parts) != 3 or parts[0] != "epics" or not re.fullmatch(r"E\d{4}-.+", parts[1]) or not re.fullmatch(r"T\d{4}-.+", parts[2]):
        raise ValueError("invalid canonical task path")


def validate_checklist(checklist, *, require_finalized=False):
    if require_finalized and re.findall(r"^\*\*Task creation state:\*\*[ \t]*(.+)$", checklist, re.M) != ["finalized"]:
        raise ValueError("idle start requires explicit creation finalization")
    if re.search(r"^\*\*Task creation state:\*\* creating\s*$", checklist, re.M):
        raise ValueError("task creation transaction is still in progress")
    if re.search(r"^## Status: (?:🔵 Proposed|❌ Cancelled|✅ Done)\s*$", checklist, re.M):
        raise ValueError("worker start requires an unfinished approved ticket")


def validate_kanban(metadata):
    if (not isinstance(metadata, dict) or type(metadata.get("schemaVersion")) is not int
            or metadata["schemaVersion"] != 1):
        raise ValueError("unsupported Kanban mutation representation; raw inspection remains available")


def target_digest(task, device, inode):
    binding = f"task-target-v1\0{task}\0{device}:{inode}"
    return hashlib.sha256(binding.encode()).hexdigest()


def validate_context(context):
    if not all(isinstance(context.get(key), str) and context[key] for key in ("workspaceRoot", "origin")):
        raise Refusal("origin-channel-unavailable")


def require_capability(capability):
    if (type(capability.get("taskReady")) is not int or capability["taskReady"] != 1
            or type(capability.get("enabled")) is not bool
            or set(capability) != {"taskReady", "enabled"}):
        raise Refusal("capability-unsupported")
    if not capability["enabled"]:
        raise Refusal("autostart-disabled")


def publication_event(receipts, relative, origin):
    if any(not all(isinstance(r.get(key), str) for key in ("taskPath", "origin", "eventId")) for r in receipts):
        raise Refusal("publication-invalid")
    matches = [r for r in receipts if r["taskPath"] == relative and r["origin"] == origin]
    if not matches:
        raise Refusal("publication-missing")
    if len(matches) != 1:
        raise Refusal("publication-ambiguous")
    event = matches[0]["eventId"]
    if not re.fullmatch(r"[0-9a-fA-F]{40}|[0-9a-fA-F]{64}", event):
        raise Refusal("publication-invalid")
    return event
