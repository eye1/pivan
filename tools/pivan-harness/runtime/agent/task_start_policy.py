import hashlib
import json
import re

THINKING_LEVELS = ("off", "minimal", "low", "medium", "high", "xhigh", "max")
REVIEW_REQUEST_LIMIT = 8192
TASK_PATH = re.compile(r"epics/E[0-9]{4}-[a-z0-9]+(?:-[a-z0-9]+)*/T(?!0000)[0-9]{4}-[a-z0-9]+(?:-[a-z0-9]+)*")


class SelectionCapabilityUnavailable(ValueError):
    pass


class SelectionError(ValueError):
    pass


def parse_selection(model, thinking_level, chain_action):
    selection = {}
    if model is not None:
        provider, separator, identifier = model.partition("/")
        if not separator or not re.fullmatch(r"[A-Za-z0-9._:@+-]{1,128}", provider) or not re.fullmatch(r"[A-Za-z0-9._/:@+-]{1,256}", identifier):
            raise SelectionError("Use a nonempty provider/model identity with no whitespace.")
        selection["model"] = {"provider": provider, "id": identifier}
    if thinking_level is not None:
        if thinking_level not in THINKING_LEVELS:
            raise SelectionError("Choose a Pi thinking level: " + ", ".join(THINKING_LEVELS) + ".")
        selection["thinkingLevel"] = thinking_level
    if selection and chain_action:
        raise SelectionError("Model and thinking choices apply to Start and Resume, not chain actions.")
    return selection


def check_selection_capability(binding, selection, *, delegated=False):
    if selection is None:
        return
    keys = ("startSelection", "coordinatorSelection") if delegated else ("startSelection",)
    if any(type(binding.get(key)) is not int or binding[key] != 1 for key in keys):
        raise SelectionCapabilityUnavailable("Task-start choices require a coordinated app/runtime upgrade")


def read_review_request(stream):
    raw = stream.read(REVIEW_REQUEST_LIMIT + 1)
    try:
        text = raw.decode("utf-8")
    except UnicodeError:
        raise SelectionError("The original request must be valid UTF-8; no request was published.") from None
    if not text.strip() or len(raw) > REVIEW_REQUEST_LIMIT:
        raise SelectionError(f"Pass the operator's original request on stdin (1 to {REVIEW_REQUEST_LIMIT} bytes); no request was published.")
    return text


def check_review_capability(binding):
    if type(binding.get("review")) is not int or binding["review"] != 1:
        raise SelectionCapabilityUnavailable("Review requires a coordinated app/runtime upgrade")


def validate_task_reference(relative):
    if not TASK_PATH.fullmatch(relative):
        raise ValueError("Use a canonical same-workspace task path")


def check_snapshot_visit(nodes, task_path):
    if len(nodes) >= 128 or any(node["taskPath"] == task_path for node in nodes):
        raise ValueError("Successor chain is cyclic or exceeds 128 tasks")


def successor_reference(metadata):
    reference = metadata.get("successor")
    if "successor" in metadata and (not isinstance(reference, str) or not TASK_PATH.fullmatch(reference)):
        raise ValueError("Invalid successor declaration")
    return reference


def validate_operator_message(message):
    if not isinstance(message, str) or not re.fullmatch(r"[0-9a-f]{64}", message):
        raise ValueError("Cite a native-recorded operator message; generated prompts are not consent")


def start_request(task_path, identity, message, action, snapshot, selection, no_subscribe=False, *, grant_id=None, nonce=None, review_request=None):
    payload = {"taskStart": 1, "target": task_path, "targetIdentity": identity,
               "action": action, "snapshot": snapshot}
    if grant_id is None:
        payload["operatorMessageId"] = message
    else:
        payload["coordinatorGrantId"] = grant_id
    if selection is not None:
        payload["selection"] = selection
    if no_subscribe:
        payload["noSubscribe"] = True
    if review_request is not None:
        payload["reviewRequest"] = review_request
    identity_input = json.dumps(payload, sort_keys=True) + (nonce or "")
    payload["id"] = hashlib.sha256(identity_input.encode()).hexdigest()
    return payload


def delegation_grant(outcome):
    grant = outcome.get("grantId")
    if outcome.get("status") == "ok" and outcome.get("enabled") is True and isinstance(grant, str) and re.fullmatch(r"[0-9a-f]{32}", grant):
        return grant
    return None


def finalizer_released_run(metadata, binding):
    scheduler = metadata.get("scheduler") or {}
    return (metadata.get("currentLane") == "Done" and metadata.get("substate") == "Complete"
            and scheduler.get("runId") == binding["runId"] and scheduler.get("piSessionPath") == binding["sessionPath"]
            and not scheduler.get("pauseRequested") and not scheduler.get("stopRequested"))
