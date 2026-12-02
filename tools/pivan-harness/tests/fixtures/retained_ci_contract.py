from typing import Any


def retained_contract_passed(reader, metadata: dict[str, Any], request: dict[str, Any]) -> bool:
    if request.get("requestId") != reader.deterministic_request_id(request):
        return False
    history = (metadata.get("remoteCi") or {}).get("runHistory") or []
    rid = request["requestId"]
    failures = [(i, item) for i, item in enumerate(history) if rid in (item.get("requestIds") or [])
                and reader.receipt_is_adverse(item)]
    for index, entry in enumerate(history):
        if (rid not in (entry.get("requestIds") or []) or entry.get("epicId") != request.get("epicId")
                or entry.get("taskId") != request.get("taskId")
                or not reader.repository_equal(request.get("repository"), entry.get("repository"))
                or not reader.workflow_equal(request.get("workflow"), entry.get("workflow"))):
            continue
        same_revision = entry.get("headSha") == request.get("requiredSha")
        if entry.get("branch") != reader.request_target_branch(request) or not same_revision:
            if request.get("kind") == "feature" and reader.success_history_supersedes_feature(
                metadata, request, history
            ):
                return True
            coverage = entry.get("coverage") or {}
            if (entry.get("branch") != reader.request_target_branch(request)
                    or coverage.get("requiredSha") != request.get("requiredSha")):
                continue
        scoped = reader.scoped_retained_failures(request, entry, failures)
        if not reader.alarm_outcome_passed(request, entry, entry.get("checks") or [], [item for _, item in scoped])[0]:
            continue
        if all(i < index and reader.history_success_covers_failure(item, entry, {rid},
               {entry.get("branch")}, request.get("requiredChecks") or [],
               witnesses=[item for _, item in scoped]) for i, item in scoped):
            return True
    return False
