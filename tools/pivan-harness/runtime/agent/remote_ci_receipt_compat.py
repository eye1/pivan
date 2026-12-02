import hashlib
import json
from typing import Any


def deterministic_request_id(payload: dict[str, Any]) -> str:
    stable = {
        "epicId": payload["epicId"],
        "taskId": payload["taskId"],
        "repository": payload["repository"],
        "kind": payload["kind"],
        "workflow": payload["workflow"],
        "requiredChecks": payload["requiredChecks"],
        "targetRef": payload["targetRef"],
        "requiredSha": payload["requiredSha"],
        "pullRequest": payload["pullRequest"],
    }
    identity = payload.get("enrollmentIdentity")
    if identity is not None:
        stable.update({key: identity[key] for key in ("repository", "workflow", "requiredChecks")})
    digest = hashlib.sha256(json.dumps(stable, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()[:16]
    return f"{payload['epicId']}-{payload['taskId']}-{payload['repository']['owner']}-{payload['repository']['name']}-{payload['kind']}-{digest}"


def repository_equal(left: dict[str, Any] | None, right: dict[str, Any] | None) -> bool:
    return bool(
        isinstance(left, dict)
        and isinstance(right, dict)
        and left.get("owner") and left.get("name")
        and left.get("owner") == right.get("owner")
        and left.get("name") == right.get("name")
    )


def workflow_equal(left: dict[str, Any] | None, right: dict[str, Any] | None) -> bool:
    if not isinstance(left, dict) or not isinstance(right, dict):
        return False
    keys = ("path", "name", "id")
    return (not any(left.get(key) and right.get(key) and left[key] != right[key] for key in keys)
            and any(left.get(key) and left.get(key) == right.get(key) for key in keys))


def retired_request_identity(request, entry, history, enrollment_workflow):
    for original in history:
        if (original.get("epicId") != request.get("epicId") or original.get("taskId") != request.get("taskId")
            or not repository_equal(original.get("repository"), request.get("repository"))
            or not workflow_equal(original.get("workflow"), request.get("workflow"))):
            continue
        candidate = {**request, "repository": original["repository"], "workflow": original["workflow"]}
        if request.get("kind") == "base" and original.get("enrollmentIdentity") is not None:
            scope = entry.get("coverage") or {}
            if (scope.get("requiredSha") != request.get("requiredSha")
                    or not set(request.get("requiredChecks") or []) <= set(scope.get("requiredChecks") or [])):
                continue
            candidate["enrollmentIdentity"] = original["enrollmentIdentity"]
        rid = deterministic_request_id(candidate)
        if rid not in (entry.get("requestIds") or []):
            continue
        if (request.get("kind") == "base"
                and enrollment_workflow(original["workflow"], request["workflow"], request["repository"]) is None):
            continue
        return {**candidate, "requestId": rid}
    return None
