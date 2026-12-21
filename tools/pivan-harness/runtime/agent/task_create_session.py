import os
from pathlib import Path
import time

from creator_channel import RECORD_ERRORS, origins
from creator_slug import SLUG_ERROR, valid_slug
from epic_creation_io import workspace_root
from model_discovery import discover
from task_channel_io import canonical_channel, channel_value, request_count
import task_channel_records
from task_create_input import EPIC_ERROR, LIMIT, LocalError, model_refs, request_payload, resolve_model_refs, validate_request_input

RECONCILE = "Reconcile this exact request ID and unchanged input; inspect its retained outcome/session before any new request. Never blindly retry with a new ID."
UNAVAILABLE = ("Delegation unavailable: this conversation's identity changed (fork/new/switch) and the app has not "
               "confirmed a fresh capability. Nothing was published by this invocation. Wait for the app to confirm "
               "the resulting conversation, then request again; or use New AI Session → Create task. Upgrade app and "
               "runtime together if this persists.")


def matching_epic_folder(selection, epic_id):
    folder = None
    try:
        with os.scandir(workspace_root() / "epics") as entries:
            for index, entry in enumerate(entries):
                if index == 1024:
                    return False
                if not entry.name.startswith(epic_id + "-"):
                    continue
                if folder is not None or not entry.is_dir(follow_symlinks=False):
                    return False
                folder = entry.name
    except (OSError, ValueError, RuntimeError):
        return False
    return folder is not None and selection in (epic_id, folder)


def require_hint_support(value, context):
    if "slug" in value and context.get("slugHint") != 1:
        raise LocalError("Creator slug hints unavailable; upgrade app/runtime together or omit slug. Nothing was submitted.")
    if "brief" in value and context.get("briefHint") != 1:
        raise LocalError("Creator briefs unavailable; upgrade app/runtime together or omit brief. Nothing was submitted.")


def creator_watch_opt_out(channel, requested):
    if not requested:
        return False
    try:
        context = task_channel_records.read_record(channel / "create-context.json", limit=LIMIT)
        if not isinstance(context, dict):
            raise ValueError()
        return context.get("watchHint") == 1
    except RECORD_ERRORS:
        raise LocalError("Cannot confirm the creator subscription opt-out; no new request submitted.") from None


def request(value, request_id, wait=15, observe=False, no_subscribe=False):
    normalized = validate_request_input(value, request_id, valid_slug=valid_slug, slug_error=SLUG_ERROR)
    if not matching_epic_folder(value["epicId"], normalized["epicId"]):
        raise LocalError("Local input validation failed: " + EPIC_ERROR)
    refs = dict(model_refs(normalized))
    if refs:
        catalog = discover()
        if catalog["status"] != "ok":
            raise LocalError("Local model catalog unavailable; verify the model or use a known {provider, id} selection. No request submitted by this invocation.")
        normalized = resolve_model_refs(normalized, refs, catalog["models"])
    value = normalized
    root = channel_value("PIVAN_TASK_START_CHANNEL")
    if not root:
        raise LocalError("Creator request unavailable: upgrade app/runtime together or use New AI Session → Create task")
    channel = Path(root)
    try:
        canonical = canonical_channel(channel)
    except (OSError, ValueError, RuntimeError):
        raise LocalError("Local creator channel access failed; inspect channel availability and app/runtime compatibility") from None
    if not canonical:
        raise LocalError("Invalid creator channel; use manual Create")
    try:
        context = task_channel_records.read_record(channel / "create-context.json", limit=LIMIT)
        if not isinstance(context, dict):
            raise ValueError()
    except RECORD_ERRORS:
        raise LocalError("Local creator channel context read failed; inspect private records and app/runtime compatibility, not caller JSON") from None
    if context.get("taskCreateSession") != 1:
        raise LocalError("Unsupported creator capability; upgrade app/runtime together or use manual Create")
    chain, revoked = origins(channel)
    existing = [origin for origin in chain if (origin / f"create-request-{request_id}.json").exists()]
    if existing:
        channel = existing[0]
    elif observe:
        return {"status": "not-found", "requestId": request_id, "message": "No request with this ID in this conversation's creator origins; nothing was submitted. Check the ID, or the session that originally sent it."}
    elif revoked:
        return {"status": "unavailable", "requestId": request_id, "message": UNAVAILABLE}
    else:
        channel = chain[-1]
        try:
            fresh = task_channel_records.read_record(channel / "create-context.json", limit=LIMIT)
        except RECORD_ERRORS:
            raise LocalError("Local creator channel context read failed; inspect private records and app/runtime compatibility, not caller JSON") from None
        if not isinstance(fresh, dict) or fresh.get("taskCreateSession") != 1:
            raise LocalError("Unsupported creator capability; upgrade app/runtime together or use manual Create")
        require_hint_support(value, fresh)
    payload = request_payload(value, request_id, no_subscribe=creator_watch_opt_out(channel, no_subscribe))
    path = channel / f"create-request-{request_id}.json"
    if observe:
        try:
            if task_channel_records.read_record(path, limit=LIMIT) != payload:
                raise LocalError("Retained request differs from this input; reconcile with the exact original input. Nothing was submitted.")
        except LocalError:
            raise
        except RECORD_ERRORS:
            raise LocalError("Local creator request read failed; nothing was submitted. " + RECONCILE) from None
        wait = 0
    try:
        if not path.exists():
            if request_count(channel) >= 64:
                raise LocalError("Creator request capacity exhausted (64 per origin); inspect retained sessions and use manual Create")
    except OSError:
        raise LocalError("Local creator channel request inspection failed; inspect channel availability and retained requests") from None
    try:
        if not observe:
            task_channel_records.publish(path, payload, limit=LIMIT)
    except RECORD_ERRORS:
        raise LocalError("Local creator request publication failed or conflicts with a retained request; publication may have occurred. " + RECONCILE) from None
    outcome = channel / f"create-outcome-{request_id}.json"
    deadline = time.monotonic() + wait
    while True:
        try:
            if outcome.exists():
                result = task_channel_records.read_record(outcome, limit=LIMIT)
                if not isinstance(result, dict):
                    raise ValueError()
                if result.get("requestId") != request_id:
                    raise LocalError("Uncorrelated creator outcome; request publication occurred. " + RECONCILE)
                if result.get("status") not in {"claimed", "launching"}:
                    return result
        except LocalError:
            raise
        except RECORD_ERRORS:
            raise LocalError("Local creator outcome read failed; request publication occurred, startup is unconfirmed. " + RECONCILE) from None
        if time.monotonic() >= deadline:
            message = "Request retained, not proof of startup. Reconcile this exact request ID; inspect its creator session before any new request. Manual recovery: New AI Session → Create task."
            if (channel / "create-revoked.json").exists():
                message = ("Request retained in a revoked origin (conversation identity changed); no outcome yet. Startup is "
                           "unconfirmed, not refused. Observe with --observe and this exact ID; do not resubmit it from another "
                           "conversation.")
            return {"status": "unknown", "requestId": request_id, "message": message}
        time.sleep(0.1)
