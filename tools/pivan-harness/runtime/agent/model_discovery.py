from pathlib import Path
import time
import uuid

from creator_channel import origins
from model_catalog import valid_result
from task_channel_io import canonical_channel, channel_value, model_client_lock
import task_channel_records

REQUEST_LIMIT = 256
OUTCOME_LIMIT = 2 * 1024 * 1024
UPGRADE = "Model discovery requires a compatible live Pivan GUI session. Upgrade the app and runtime together if needed."
REVOKED = "Model discovery origin is no longer live. Run pivan-harness models from the current Pivan GUI session."
RETRY = "Model discovery outcome unconfirmed. Retry pivan-harness models; this command only reads the catalog."
TASK_MODELS_UPGRADE = "Recent task model choices require a compatible Pivan app. App default and Other remain available."
RECORD_ERRORS = (OSError, ValueError, TypeError, RecursionError, RuntimeError)


def failure(status, message):
    return {"status": status, "message": message}


def revoked(channel):
    return (channel / "create-revoked.json").exists() or (channel / "models-closed.json").exists()


def exchange(channel, wait, *, recent_task_models=False):
    request = channel / "models-request.json"
    outcome = channel / "models-outcome.json"
    request_id = uuid.uuid4().hex
    if revoked(channel):
        return failure("rejected", REVOKED)
    try:
        for slot in (request, outcome):
            slot.unlink(missing_ok=True)
    except OSError:
        return failure("unavailable", UPGRADE)
    try:
        payload = {"version": 1, "id": request_id}
        if recent_task_models:
            payload["recentTaskModels"] = True
        task_channel_records.publish(request, payload, limit=REQUEST_LIMIT)
        deadline = time.monotonic() + wait
        while True:
            if revoked(channel):
                return failure("rejected", REVOKED)
            if outcome.exists():
                envelope = task_channel_records.read_record(outcome, limit=OUTCOME_LIMIT)
                if not isinstance(envelope, dict) or set(envelope) != {"requestId", "result"}:
                    return failure("unknown", RETRY)
                if envelope["requestId"] == request_id:
                    result = envelope["result"]
                    return result if valid_result(result) else failure("unknown", RETRY)
            if time.monotonic() >= deadline:
                return failure("unknown", RETRY)
            time.sleep(0.1)
    except RECORD_ERRORS:
        return failure("unknown", RETRY)
    finally:
        for slot in (request, outcome):
            try:
                slot.unlink(missing_ok=True)
            except OSError:
                pass


def discover(wait=40, *, recent_task_models=False):
    origin = channel_value("PIVAN_TASK_START_CHANNEL")
    if not origin:
        return failure("unavailable", UPGRADE)
    channel = Path(origin)
    try:
        if not canonical_channel(channel):
            return failure("unavailable", UPGRADE)

        if task_channel_records.read_record(channel / "models-context.json", limit=REQUEST_LIMIT) != {"models": 1}:
            return failure("unavailable", UPGRADE)
        chain, invalidated = origins(channel)
        if invalidated:
            return failure("rejected", REVOKED)
        channel = chain[-1]
        if (channel / "models-closed.json").exists():
            return failure("rejected", REVOKED)
        if task_channel_records.read_record(channel / "models-context.json", limit=REQUEST_LIMIT) != {"models": 1}:
            return failure("unavailable", UPGRADE)
        if recent_task_models:
            try:
                capability = task_channel_records.read_record(channel / "task-models-context.json", limit=REQUEST_LIMIT)
            except RECORD_ERRORS:
                capability = None
            if capability != {"recentTaskModels": 1}:
                return failure("unavailable", TASK_MODELS_UPGRADE)
        with model_client_lock(channel) as acquired:
            if not acquired:
                return failure("unavailable", "Model discovery is already in progress in this session. Try again after it completes.")
            return exchange(channel, wait, recent_task_models=recent_task_models)
    except RECORD_ERRORS:
        return failure("unavailable", UPGRADE)
