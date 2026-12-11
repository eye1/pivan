from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
import re
from typing import Any


SCHEMA_VERSION = 1
TOP_LEVEL_FIELDS = {
    "schemaVersion", "classification", "modeType", "autonomyLevel", "ownerSession", "lastUpdated",
    "allowedActions", "forbiddenActions", "timeBudget", "stopConditions",
    "lanePersona", "hitlGates", "currentLane", "substate", "returnCount",
    "targetReturnLane", "repositories", "guardrails", "handoffNextAction",
    "handoffResumePrompt", "handoffEvidence", "transitions", "pushback",
    "scheduler", "warnings", "historicalExecutionEvidence",
}
TRANSITION_CANONICAL_FIELDS = {"at", "fromLane", "toLane", "reason"}
TRANSITION_METADATA_FIELDS = {"phase", "evidence", "nextAction"}
PR_URL_RE = re.compile(r"https://github\.com/([^/\s;,]+)/([^/\s;,]+)/pull/(\d+)", re.I)
TIMESTAMP_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$")
VALIDATION_PROFILES = {"active", "not-started", "terminal", "strict"}
CORE_HITL_GATES = {"qaManualSmoke", "reviewPr"}
OPTIONAL_HITL_GATES = {"deployRelease"}
CURRENT_LANES = {"Intake", "Coding", "QA", "Review/PR", "Integrate", "Done", "Cancelled"}
SCHEDULER_STATES = {
    None, "idle", "queued", "preflight", "starting", "running", "pausing", "stopping",
    "handoff-writing", "succeeded", "needs-operator", "failed", "blocked", "timeout", "cancelled",
}


class ValidationError(ValueError):
    pass


def profile_for_status(status: str) -> str:
    if status == "🟡 In progress":
        return "active"
    if status in {"🟡 Not started", "🔵 Proposed"}:
        return "not-started"
    if status in {"✅ Done", "❌ Cancelled"}:
        return "terminal"
    return "strict"


def validate(
    data: Any,
    *,
    profile: str = "strict",
    classify: Callable[[object], str | None],
    validate_merge_delegation: Callable[[object], None],
    diagnostics: list[str] | None = None,
    local_check_noise_policy: bool = False,
) -> None:
    if profile not in VALIDATION_PROFILES:
        raise ValidationError(f"unsupported validation profile: {profile!r}")
    if diagnostics is None:
        diagnostics = []

    def required_object(value: Any, keys: set[str], path: str) -> dict[str, Any]:
        if not isinstance(value, dict) or not keys <= set(value):
            actual = set(value) if isinstance(value, dict) else set()
            raise ValidationError(
                f"{path} schema drift: missing={sorted(keys-actual)}, extra={sorted(actual-keys)}"
            )
        return value

    def nullable_string(value: Any, path: str) -> None:
        if value is not None and not isinstance(value, str):
            raise ValidationError(f"{path} must be a string or null")

    def string_array(value: Any, path: str) -> list[str]:
        if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
            raise ValidationError(f"{path} must be an array of strings")
        return value

    def nullable_timestamp(value: Any, path: str) -> None:
        if value is not None and (
            not isinstance(value, str) or not TIMESTAMP_RE.fullmatch(value)
        ):
            raise ValidationError(f"{path} must be an ISO-8601 timestamp with timezone or null")

    def non_empty_string(value: Any, path: str) -> None:
        if not isinstance(value, str) or not value.strip():
            raise ValidationError(f"{path} must be a non-empty string")
        if path.endswith(".taskId") and not re.fullmatch(r"T(?!0000)[0-9]{4}", value):
            raise ValidationError(f"{path}: task ID migration required; use T0001–T9999")

    def nullable_non_negative_int(value: Any, path: str) -> None:
        if value is not None and (
            isinstance(value, bool) or not isinstance(value, int) or value < 0
        ):
            raise ValidationError(f"{path} must be a non-negative integer or null")

    def nullable_non_negative_number(value: Any, path: str) -> None:
        if value is not None and (
            isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0
        ):
            raise ValidationError(f"{path} must be a non-negative number or null")

    def remote_ci_repository(value: Any, path: str) -> None:
        item = required_object(value, {"label", "owner", "name"}, path)
        nullable_string(item["label"], f"{path}.label")
        non_empty_string(item["owner"], f"{path}.owner")
        non_empty_string(item["name"], f"{path}.name")

    def remote_ci_workflow(value: Any, path: str) -> None:
        item = required_object(value, {"name", "path", "id"}, path)
        for key in ("name", "path", "id"):
            nullable_string(item[key], f"{path}.{key}")
        if not any(isinstance(item[key], str) and item[key].strip() for key in ("name", "path", "id")):
            raise ValidationError(f"{path} must identify at least one workflow name, path, or id")

    def remote_ci_check(value: Any, path: str) -> None:
        item = required_object(value, {"name", "status", "conclusion", "detailsUrl"}, path)
        non_empty_string(item["name"], f"{path}.name")
        for key in ("status", "conclusion", "detailsUrl"):
            nullable_string(item[key], f"{path}.{key}")

    def remote_ci_observation(value: Any, path: str) -> None:
        item = required_object(value, {"runId", "runUrl", "branch", "headSha", "status", "conclusion", "observedAt", "error", "checks"}, path)
        nullable_non_negative_int(item["runId"], f"{path}.runId")
        for key in ("runUrl", "branch", "headSha", "status", "conclusion", "error"):
            nullable_string(item[key], f"{path}.{key}")
        nullable_timestamp(item["observedAt"], f"{path}.observedAt")
        if not isinstance(item["checks"], list):
            raise ValidationError(f"{path}.checks must be an array")
        for index, check in enumerate(item["checks"]):
            remote_ci_check(check, f"{path}.checks[{index}]")

    def remote_ci_enrollment_identity(value: Any, path: str) -> dict[str, Any]:
        identity = required_object(value, {"version", "repository", "workflow", "requiredChecks"}, path)
        if type(identity["version"]) is not int or identity["version"] != 1:
            raise ValidationError(f"{path}.version must be 1")
        remote_ci_repository(identity["repository"], f"{path}.repository")
        remote_ci_workflow(identity["workflow"], f"{path}.workflow")
        string_array(identity["requiredChecks"], f"{path}.requiredChecks")
        return identity

    def validate_remote_ci(value: Any) -> None:
        item = required_object(value, {"activeRequests", "runHistory"}, "remoteCi")
        if not isinstance(item["activeRequests"], list):
            raise ValidationError("remoteCi.activeRequests must be an array")
        if not isinstance(item["runHistory"], list):
            raise ValidationError("remoteCi.runHistory must be an array")
        seen_request_ids: set[str] = set()
        for index, request in enumerate(item["activeRequests"]):
            path = f"remoteCi.activeRequests[{index}]"
            req = required_object(request, {"requestId", "epicId", "epicPath", "taskId", "taskPath", "repository", "kind", "workflow", "requiredChecks", "targetBranch", "targetRef", "requiredSha", "pullRequest", "registeredAt", "state", "lastObservation"} | ({"mergeDelegation"} if isinstance(request, dict) and "mergeDelegation" in request else set()), path)
            if "mergeDelegation" in req:
                try:
                    validate_merge_delegation(req["mergeDelegation"])
                except ValueError as exc:
                    raise ValidationError(f"{path}: {exc}") from exc
            for key in ("requestId", "epicId", "epicPath", "taskId", "taskPath", "targetRef", "requiredSha"):
                non_empty_string(req[key], f"{path}.{key}")
            if req["requestId"] in seen_request_ids:
                raise ValidationError(f"duplicate remote CI requestId: {req['requestId']}")
            seen_request_ids.add(req["requestId"])
            if req["kind"] not in {"feature", "base"}:
                raise ValidationError(f"{path}.kind must be feature or base")
            if req["state"] not in {"pending", "merge-pending", "failed", "unavailable"}:
                raise ValidationError(f"{path}.state is invalid")
            remote_ci_repository(req["repository"], f"{path}.repository")
            remote_ci_workflow(req["workflow"], f"{path}.workflow")
            string_array(req["requiredChecks"], f"{path}.requiredChecks")
            if "enrollmentIdentity" in req:
                identity_path = f"{path}.enrollmentIdentity"
                identity = remote_ci_enrollment_identity(req["enrollmentIdentity"], identity_path)
                if req["kind"] != "base":
                    raise ValidationError(f"{identity_path} requires a base request")
                if (any(identity["repository"][key] != req["repository"][key] for key in ("owner", "name"))
                        or not set(identity["requiredChecks"]) <= set(req["requiredChecks"])
                        or any((key not in req["workflow"] or req["workflow"][key] != value)
                               for key, value in identity["workflow"].items()
                               if key not in {"name", "path", "id"} or value)):
                    raise ValidationError(f"{identity_path} conflicts with effective enrollment")
            nullable_string(req["targetBranch"], f"{path}.targetBranch")
            nullable_timestamp(req["registeredAt"], f"{path}.registeredAt")
            if req["registeredAt"] is None:
                raise ValidationError(f"{path}.registeredAt must be an ISO-8601 timestamp")
            if req["pullRequest"] is not None:
                pr = required_object(req["pullRequest"], {"number", "url"}, f"{path}.pullRequest")
                if pr["number"] is not None and (isinstance(pr["number"], bool) or not isinstance(pr["number"], int) or pr["number"] < 1):
                    raise ValidationError(f"{path}.pullRequest.number must be a positive integer or null")
                nullable_string(pr["url"], f"{path}.pullRequest.url")
            if req["lastObservation"] is not None:
                remote_ci_observation(req["lastObservation"], f"{path}.lastObservation")
        for index, history in enumerate(item["runHistory"]):
            path = f"remoteCi.runHistory[{index}]"
            keys = {"runId", "attempt", "runUrl", "repository", "workflow", "branch", "headSha", "status", "conclusion", "observedAt", "requestIds", "epicId", "taskId", "checks"}
            run = required_object(history, keys | ({"coverage"} if isinstance(history, dict) and "coverage" in history else set())
                               | ({"mergeDelegation"} if isinstance(history, dict) and "mergeDelegation" in history else set())
                               | ({"mergeError"} if isinstance(history, dict) and "mergeError" in history else set()), path)
            if "enrollmentIdentity" in run:
                remote_ci_enrollment_identity(run["enrollmentIdentity"], f"{path}.enrollmentIdentity")
            if "mergeError" in run:
                non_empty_string(run["mergeError"], f"{path}.mergeError")
            if "mergeDelegation" in run:
                try:
                    validate_merge_delegation(run["mergeDelegation"])
                except ValueError as exc:
                    raise ValidationError(f"{path}: {exc}") from exc
            if "coverage" in run:
                coverage_keys = {"version", "requiredSha", "createdAt", "requiredChecks"}
                value = run["coverage"]
                coverage = required_object(value, coverage_keys | ({"merge"} if isinstance(value, dict) and "merge" in value else set()), f"{path}.coverage")
                if type(coverage["version"]) is not int or coverage["version"] != 1:
                    raise ValidationError(f"{path}.coverage.version must be 1")
                non_empty_string(coverage["requiredSha"], f"{path}.coverage.requiredSha")
                nullable_timestamp(coverage["createdAt"], f"{path}.coverage.createdAt")
                if coverage["createdAt"] is None:
                    raise ValidationError(f"{path}.coverage.createdAt is required")
                try:
                    datetime.fromisoformat(coverage["createdAt"].replace("Z", "+00:00"))
                except ValueError as error:
                    raise ValidationError(f"{path}.coverage.createdAt must be a valid calendar instant") from error
                string_array(coverage["requiredChecks"], f"{path}.coverage.requiredChecks")
                if "merge" in coverage:
                    merge = required_object(coverage["merge"], {"featureRequestId", "featureSha", "featureBranch", "mergeSha", "prUrl"}, f"{path}.coverage.merge")
                    for key in ("featureRequestId", "featureSha", "featureBranch", "mergeSha", "prUrl"):
                        non_empty_string(merge[key], f"{path}.coverage.merge.{key}")
                    if not PR_URL_RE.fullmatch(merge["prUrl"]):
                        raise ValidationError(f"{path}.coverage.merge.prUrl must be a pull-request URL")
            nullable_non_negative_int(run["runId"], f"{path}.runId")
            nullable_non_negative_int(run["attempt"], f"{path}.attempt")
            for key in ("runUrl", "branch", "headSha", "status", "conclusion"):
                nullable_string(run[key], f"{path}.{key}")
            nullable_timestamp(run["observedAt"], f"{path}.observedAt")
            if run["observedAt"] is None:
                raise ValidationError(f"{path}.observedAt must be an ISO-8601 timestamp")
            string_array(run["requestIds"], f"{path}.requestIds")
            non_empty_string(run["epicId"], f"{path}.epicId")
            non_empty_string(run["taskId"], f"{path}.taskId")
            remote_ci_repository(run["repository"], f"{path}.repository")
            remote_ci_workflow(run["workflow"], f"{path}.workflow")
            if not isinstance(run["checks"], list):
                raise ValidationError(f"{path}.checks must be an array")
            for check_index, check in enumerate(run["checks"]):
                remote_ci_check(check, f"{path}.checks[{check_index}]")

    if isinstance(data, dict) and type(data.get("schemaVersion")) is int and data["schemaVersion"] == SCHEMA_VERSION:
        issue = classify(data.get("classification"))
        if issue:
            raise ValidationError(f"{issue}; see docs/kanban-workflows.md#classify-existing-tasks")
    data = required_object(data, TOP_LEVEL_FIELDS, "top-level")
    active_local_check = local_check_noise_policy and profile == "active"

    for key in ("createdWithPivanVersion", "firstImplementationPivanVersion"):
        if key in data:
            nullable_string(data[key], key)
    if "plannerModel" in data:
        model = data["plannerModel"]
        if model is not None and (not isinstance(model, str) or not re.fullmatch(r"[\x21-\x2e\x30-\x7e]+/[\x21-\x7e]+", model)):
            raise ValidationError("plannerModel must be a provider/model identity or null")
    if "implementationStartedAt" in data:
        start = data["implementationStartedAt"]
        nullable_timestamp(start, "implementationStartedAt")
        if start is not None:
            try:
                datetime.fromisoformat(start.replace("Z", "+00:00"))
            except ValueError as error:
                raise ValidationError("implementationStartedAt must be a valid calendar instant") from error
    if "successor" in data:
        reference = data["successor"]
        if not isinstance(reference, str) or "/T0000-" in reference or not re.fullmatch(r"epics/E[0-9]{4}-[a-z0-9]+(?:-[a-z0-9]+)*/T[0-9]{4}-[a-z0-9]+(?:-[a-z0-9]+)*", reference):
            raise ValidationError("successor must be a canonical workspace-relative task path")
    if "planningSessionCostUsd" in data:
        nullable_non_negative_number(data["planningSessionCostUsd"], "planningSessionCostUsd")
    if "remoteCi" in data:
        validate_remote_ci(data["remoteCi"])

    if type(data["schemaVersion"]) is not int or data["schemaVersion"] != SCHEMA_VERSION:
        raise ValidationError("schemaVersion must be 1")
    for key in (
        "modeType", "autonomyLevel", "ownerSession", "timeBudget", "lanePersona",
        "targetReturnLane", "handoffNextAction", "handoffResumePrompt", "handoffEvidence",
    ):
        nullable_string(data[key], key)
    nullable_timestamp(data["lastUpdated"], "lastUpdated")
    for key in ("allowedActions", "forbiddenActions", "stopConditions"):
        string_array(data[key], key)
    if string_array(data["warnings"], "warnings"):
        diagnostics.append("stored warnings is non-empty; free-text notes belong in trace.md")
    if data["currentLane"] not in CURRENT_LANES:
        raise ValidationError(f"unsupported currentLane: {data['currentLane']!r}")
    if not isinstance(data["substate"], str) or not data["substate"]:
        raise ValidationError("substate must be a non-empty string")
    if data["returnCount"] is not None and (
        isinstance(data["returnCount"], bool)
        or not isinstance(data["returnCount"], int)
        or data["returnCount"] < 0
    ):
        raise ValidationError("returnCount must be a non-negative integer or null")

    hitl = data["hitlGates"]
    if hitl is not None:
        if not isinstance(hitl, dict):
            raise ValidationError("hitlGates must be an object or null")
        actual = set(hitl)
        missing = CORE_HITL_GATES - actual
        if missing:
            raise ValidationError(f"hitlGates schema drift: missing={sorted(missing)}")
        if any(not isinstance(hitl[key], bool) for key in
               (CORE_HITL_GATES | OPTIONAL_HITL_GATES) & actual):
            raise ValidationError("hitlGates values must be booleans")

    if not isinstance(data["repositories"], list):
        raise ValidationError("repositories must be an array")
    for index, repo in enumerate(data["repositories"]):
        path = f"repositories[{index}]"
        repo_keys = {"name", "baseBranch", "featureBranch", "deployTarget", "pullRequests"}
        repo = required_object(repo, repo_keys, path)
        if not isinstance(repo["name"], str) or not repo["name"].strip():
            raise ValidationError(f"{path}.name must be a non-empty string")
        for key in ("baseBranch", "featureBranch", "deployTarget"):
            nullable_string(repo[key], f"{path}.{key}")
        if not isinstance(repo["pullRequests"], list):
            raise ValidationError(f"{path}.pullRequests must be an array")
        for pr_index, pr in enumerate(repo["pullRequests"]):
            pr_path = f"{path}.pullRequests[{pr_index}]"
            pr_keys = {"number", "url", "state", "ci", "taskLink"}
            pr = required_object(pr, pr_keys, pr_path)
            if pr["number"] is not None and (
                isinstance(pr["number"], bool)
                or not isinstance(pr["number"], int)
                or pr["number"] < 1
            ):
                raise ValidationError(f"{pr_path}.number must be a positive integer or null")
            disposition = pr.get("deliveryDisposition")
            if disposition is not None:
                disposition_path = f"{pr_path}.deliveryDisposition"
                disposition = required_object(disposition, {"kind", "reason"}, disposition_path)
                if disposition["kind"] != "accepted-unmerged":
                    raise ValidationError(f"{disposition_path}.kind must be accepted-unmerged")
                if not isinstance(disposition["reason"], str) or not disposition["reason"].strip():
                    raise ValidationError(f"{disposition_path}.reason must be a non-empty string")
            for key in ("url", "state", "taskLink"):
                nullable_string(pr[key], f"{pr_path}.{key}")
            if active_local_check and isinstance(pr["ci"], (dict, list)):
                diagnostics.append(
                    f"local-check active {pr_path}.ci contains warning-only structured CI metadata; "
                    "terminal validation remains strict"
                )
            else:
                nullable_string(pr["ci"], f"{pr_path}.ci")
            if pr["url"] is not None and not PR_URL_RE.fullmatch(pr["url"]):
                raise ValidationError(f"invalid pull-request URL: {pr['url']!r}")

    if not isinstance(data["guardrails"], list):
        raise ValidationError("guardrails must be an array")
    guardrail_keys = {"label", "checked", "status", "group", "evidence", "reason", "command"}
    guardrail_statuses = {
        None, "not-required", "not-started", "running", "passed", "failed", "skipped",
        "needs-operator",
    }
    for index, guardrail in enumerate(data["guardrails"]):
        path = f"guardrails[{index}]"
        guardrail = required_object(guardrail, guardrail_keys, path)
        if not isinstance(guardrail["label"], str) or not guardrail["label"]:
            raise ValidationError(f"{path}.label must be a non-empty string")
        if not isinstance(guardrail["checked"], bool):
            raise ValidationError(f"{path}.checked must be boolean")
        if guardrail["status"] not in guardrail_statuses:
            raise ValidationError(f"{path}.status is invalid")
        for key in ("group", "evidence", "reason", "command"):
            nullable_string(guardrail[key], f"{path}.{key}")

    if not isinstance(data["transitions"], list):
        raise ValidationError("transitions must be an array")
    for index, transition in enumerate(data["transitions"]):
        path = f"transitions[{index}]"
        if not isinstance(transition, dict):
            raise ValidationError(
                f"{path} schema drift: missing={sorted(TRANSITION_CANONICAL_FIELDS)}, extra=[]"
            )
        actual = set(transition)
        missing_required = {"at"} - actual
        if missing_required:
            raise ValidationError(f"{path} schema drift: missing={sorted(missing_required)}")
        canonical_present = {"fromLane", "toLane", "reason"} <= actual
        metadata_evidence_present = any(
            isinstance(transition.get(key), str) and bool(transition[key].strip())
            for key in TRANSITION_METADATA_FIELDS
        )
        if not canonical_present and not metadata_evidence_present:
            raise ValidationError(
                f"{path} transition metadata must preserve phase/evidence/nextAction when "
                "canonical lane/reason fields are missing"
            )
        nullable_timestamp(transition["at"], f"{path}.at")
        for key in ("fromLane", "toLane"):
            if key in transition:
                nullable_string(transition[key], f"{path}.{key}")
        if "reason" in transition and not isinstance(transition["reason"], str):
            raise ValidationError(f"{path}.reason must be a string")
        for key in sorted(TRANSITION_METADATA_FIELDS):
            if key in transition:
                nullable_string(transition[key], f"{path}.{key}")

    pushback = data["pushback"]
    pushback_keys = {"failedCheck", "observed", "expected", "repro", "evidence", "returnCriteria"}
    if pushback is not None:
        pushback = required_object(pushback, pushback_keys, "pushback")
        for key in pushback_keys:
            nullable_string(pushback[key], f"pushback.{key}")

    scheduler = data["scheduler"]
    scheduler_keys = {
        "runState", "runId", "attempt", "controller", "taskPath", "version", "piSession",
        "piSessionName", "piSessionPath", "continuationOf", "executionModel", "sessionCostUsd",
        "started", "lastHeartbeat", "pauseRequested", "stopRequested", "stopReason",
        "lastOutcome",
    }
    if scheduler is not None:
        scheduler = required_object(scheduler, scheduler_keys, "scheduler")
        if scheduler["runState"] not in SCHEDULER_STATES:
            raise ValidationError("scheduler.runState is invalid")
        for key in (
            "runId", "controller", "taskPath", "version", "piSession", "piSessionName",
            "piSessionPath", "continuationOf", "executionModel", "stopReason", "lastOutcome",
        ):
            nullable_string(scheduler[key], f"scheduler.{key}")
        if scheduler["attempt"] is not None and (
            isinstance(scheduler["attempt"], bool)
            or not isinstance(scheduler["attempt"], int)
            or scheduler["attempt"] < 0
        ):
            raise ValidationError("scheduler.attempt must be a non-negative integer or null")
        nullable_non_negative_number(scheduler["sessionCostUsd"], "scheduler.sessionCostUsd")
        for key in ("started", "lastHeartbeat"):
            nullable_timestamp(scheduler[key], f"scheduler.{key}")
        for key in ("pauseRequested", "stopRequested"):
            if scheduler[key] is not None and not isinstance(scheduler[key], bool):
                raise ValidationError(f"scheduler.{key} must be boolean or null")

    if not isinstance(data["historicalExecutionEvidence"], list):
        raise ValidationError("historicalExecutionEvidence must be an array")
    for index, item in enumerate(data["historicalExecutionEvidence"]):
        path = f"historicalExecutionEvidence[{index}]"
        item = required_object(item, {"field", "value", "reason"}, path)
        if not isinstance(item["field"], str) or not isinstance(item["reason"], str):
            raise ValidationError(f"{path}.field and reason must be strings")


def display_lane(value: str) -> str:
    return "Implementation" if value == "Coding" else (value or "missing")


SUCCESSFUL_CHECK_CONCLUSIONS = {"success", "skipped", "neutral"}
PENDING_CHECK_STATUSES = {"queued", "requested", "waiting", "pending", "in_progress", "in progress"}
ACTIONS_RUN_RE = re.compile(r"/actions/runs/(\d+)(?:/|$)")


@dataclass(frozen=True)
class CheckRunRef:
    name: str
    run_id: str | None = None
    conclusion: str | None = None


@dataclass
class PrState:
    number: str | None = None
    state: str | None = None
    merged: bool | None = None
    body: str = ""
    url: str = ""
    checks_failed: list[str] = field(default_factory=list)
    checks_pending: list[str] = field(default_factory=list)
    failed_check_runs: list[CheckRunRef] = field(default_factory=list)
    pending_check_runs: list[CheckRunRef] = field(default_factory=list)


def parse_actions_run_id(value):
    match = ACTIONS_RUN_RE.search(str(value or ""))
    return match.group(1) if match else None


def parse_pr_item(item: dict[str, Any]) -> PrState:
    pr = PrState(
        number=str(item.get("number")) if item.get("number") is not None else None,
        state=str(item.get("state")) if item.get("state") is not None else None,
        merged=item.get("merged") if isinstance(item.get("merged"), bool) else None,
        body=str(item.get("body") or ""),
        url=str(item.get("url") or ""),
    )
    if pr.merged is None:
        if item.get("mergedAt") or item.get("mergeCommit") or item.get("mergeCommitOid") or pr.state == "MERGED":
            pr.merged = True
        elif pr.state == "OPEN":
            pr.merged = False
    checks = item.get("statusCheckRollup") or item.get("checks") or []
    if isinstance(checks, dict):
        checks = checks.get("nodes", [])
    for check in checks if isinstance(checks, list) else []:
        if not isinstance(check, dict):
            continue
        name = str(check.get("name") or check.get("context") or check.get("workflowName") or "check")
        conclusion = str(check.get("conclusion") or "").lower()
        status = str(check.get("status") or check.get("state") or "").lower()
        run_id = parse_actions_run_id(check.get("detailsUrl") or check.get("detailsURL") or check.get("url"))
        if conclusion and conclusion not in SUCCESSFUL_CHECK_CONCLUSIONS:
            pr.checks_failed.append(name)
            pr.failed_check_runs.append(CheckRunRef(name, run_id, conclusion))
        elif status in PENDING_CHECK_STATUSES or not conclusion:
            pr.checks_pending.append(name)
            pr.pending_check_runs.append(CheckRunRef(name, run_id))
    return pr


def kanban_requires_hosted_ci_gate(raw: dict[str, Any]) -> bool:
    tokens = {"hosted-ci", "hosted-ci-gate", "hosted ci", "hosted ci gate"}
    if any(str(value or "").strip().lower() in tokens for value in raw.get("stopConditions") or []):
        return True
    return any(isinstance(guard, dict) and str(guard.get("label") or "").strip().lower() in tokens
               and str(guard.get("status") or "").lower() not in {"not-required", "skipped"}
               for guard in raw.get("guardrails") or [])
