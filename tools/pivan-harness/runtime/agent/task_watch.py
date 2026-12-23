from pathlib import Path
import time
import uuid

from creator_channel import RECORD_ERRORS, origins
from task_channel_io import canonical_channel, channel_value
from task_channel_records import publish, read_record
from task_start_policy import delegation_grant

TEXT_LIMIT = 8192
REQUEST_LIMIT = 65536
OUTCOME_LIMIT = 1048576
UNAVAILABLE = "Task session commands need a live Pivan conversation with a matching app/runtime. Reopen the session or upgrade app and runtime together."


def inbox():
    value = channel_value("PIVAN_TASK_START_CHANNEL")
    if not value:
        raise ValueError(UNAVAILABLE)
    try:
        channel = Path(value)
        if not canonical_channel(channel):
            raise ValueError()
        chain, revoked = origins(channel)
        if revoked:
            raise ValueError()
        directory = chain[-1] / "session-watch-v1"
        if not canonical_channel(directory) or read_record(directory / "capability.json") != {"taskSessionWatch": 1}:
            raise ValueError()
        return directory
    except RECORD_ERRORS:
        raise ValueError(UNAVAILABLE) from None


def request_selection_message(payload):
    directory = inbox()
    try:
        supported = read_record(directory / "message-selection.json") == {"taskMessageSelection": 1}
    except RECORD_ERRORS:
        supported = False
    if not supported:
        raise ValueError("Message choices need a matching app/runtime upgrade; no message was sent.")
    grant = delegation_grant(request({"action": "delegation"}, directory=directory))
    if grant is None:
        raise ValueError("Coordinator mode is off; ask the operator to turn it on in this session. No message was sent.")
    return request({**payload, "coordinatorGrantId": grant}, wait=24, directory=directory)


def request(payload, wait=10, *, directory=None):
    directory = directory if directory is not None else inbox()
    closing = payload.get("action") == "close"
    notifying = payload.get("action") == "notify"
    if notifying:
        try:
            supported = read_record(directory / "notify.json") == {"sessionNotify": 1}
        except RECORD_ERRORS:
            supported = False
        if not supported:
            raise ValueError("Notifications need a matching app/runtime upgrade; no notification was sent.")
    if closing:
        try:
            supported = read_record(directory / "session-close.json") == {"sessionClose": 1}
        except RECORD_ERRORS:
            supported = False
        if not supported:
            raise ValueError("Task session closing needs a matching app/runtime upgrade.")
    if "creatorRequestId" in payload:
        try:
            supported = read_record(directory / "creator-message.json") == {"creatorMessage": 1}
        except RECORD_ERRORS:
            supported = False
        if not supported:
            raise ValueError("Creator messaging needs a matching app/runtime upgrade.")
    request_id = uuid.uuid4().hex
    path = directory / f"request-{request_id}.json"
    outcome = directory / f"outcome-{request_id}.json"
    claim = directory / f"claim-{request_id}.json"
    try:
        publish(path, payload, limit=REQUEST_LIMIT)
        deadline = time.monotonic() + wait
        while time.monotonic() < deadline:
            if outcome.exists():
                result = read_record(outcome, limit=OUTCOME_LIMIT)
                statuses = ("closed", "refused", "unknown", "rejected") if closing else ("ok", "rejected")
                if notifying:
                    statuses = ("delivered", "suppressed", "not-permitted", "unknown", "rejected")
                if not isinstance(result, dict) or result.get("status") not in statuses:
                    raise ValueError()
                if notifying:
                    if not isinstance(result.get("message"), str):
                        raise ValueError()
                    result = {"status": result["status"], "message": result["message"]}
                for record in (claim, outcome):
                    try:
                        record.unlink(missing_ok=True)
                    except OSError:
                        pass
                return result
            time.sleep(0.1)
    except RECORD_ERRORS:
        pass
    if notifying:
        return {"status": "unknown", "message": "Notification outcome could not be confirmed; do not retry automatically."}
    if closing:
        return {"status": "unknown", "requestId": request_id,
                "reason": "Close could not be confirmed. Inspect the tab and retained request before trying again."}
    return {"status": "unknown", "requestId": request_id,
            "message": "Task session request outcome is unknown. Check the conversation and retained request before sending a new message."}
