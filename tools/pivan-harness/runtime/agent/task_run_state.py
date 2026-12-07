from datetime import datetime, timedelta, timezone
import re

ACTIVE_DISPATCHER_STATES = (
    "queued", "preflight", "starting", "running", "pausing", "stopping", "handoff-writing",
)
TERMINAL_HEARTBEAT_WINDOW = timedelta(hours=6)


def checklist_status(checklist):
    statuses = re.findall(r"^(?:## Status:|\*\*Status:\*\*)[^\S\n]*([^\n]*)$", checklist, re.M)
    return statuses[0] if len(statuses) == 1 else None


def session_protects(metadata, checklist, *, now=None):
    scheduler = metadata.get("scheduler") or {}
    state = scheduler.get("runState")
    if checklist_status(checklist) not in ("✅ Done", "❌ Cancelled"):
        return bool(metadata.get("ownerSession")) or state not in (None, "succeeded", "stopped", "cancelled")
    heartbeat = scheduler.get("lastHeartbeat")
    if state not in ACTIVE_DISPATCHER_STATES or not isinstance(heartbeat, str):
        return False
    try:
        at = datetime.fromisoformat(heartbeat.replace("Z", "+00:00"))
    except ValueError:
        return False
    return at.tzinfo is not None and at >= (now or datetime.now(timezone.utc)) - TERMINAL_HEARTBEAT_WINDOW
