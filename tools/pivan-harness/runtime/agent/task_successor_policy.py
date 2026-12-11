FIELDS = {"schemaVersion", "workspaceRoot", "predecessor", "successor", "revision", "requestId", "predecessorIdentity", "successorIdentity", "runId", "rpcSessionId", "sessionPath"}


def same_directory(saved, current):
    try:
        values = [int(part) for part in (*saved.split(":"), *current.split(":"))]
    except (AttributeError, ValueError):
        return False
    return len(values) == 4 and values[1] == values[3]


def validate_context(context):
    if set(context) != FIELDS or context["schemaVersion"] != 1:
        raise ValueError("incompatible successor protocol; upgrade app/runtime together")
    if any(not isinstance(context[key], str) or not context[key] for key in FIELDS - {"schemaVersion"}):
        raise ValueError("invalid successor context")


def validate_run(metadata, context, *, completed):
    scheduler = metadata.get("scheduler", {})
    if scheduler.get("runId") != context["runId"] or scheduler.get("piSessionPath") != context["sessionPath"]:
        raise ValueError("predecessor run/session changed")
    if scheduler.get("pauseRequested") or scheduler.get("stopRequested"):
        raise ValueError("predecessor continuation was paused or stopped")
    if completed:
        if metadata.get("currentLane") != "Done" or metadata.get("substate") != "Complete":
            raise ValueError("predecessor finalization/ownership release is incomplete")
    elif scheduler.get("runState") not in {"running", "succeeded"}:
        raise ValueError("predecessor is not an active successful run")
