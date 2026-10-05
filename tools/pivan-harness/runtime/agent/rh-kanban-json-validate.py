#!/usr/bin/env python3
"""Validate executable v1 and completed historical Kanban integrity without writes."""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import re
import sys
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 1
TOP_LEVEL_FIELDS = {
    "schemaVersion", "modeType", "autonomyLevel", "ownerSession", "lastUpdated",
    "allowedActions", "forbiddenActions", "timeBudget", "stopConditions",
    "lanePersona", "hitlGates", "currentLane", "substate", "returnCount",
    "targetReturnLane", "repositories", "guardrails", "handoffNextAction",
    "handoffResumePrompt", "handoffEvidence", "transitions", "pushback",
    "scheduler", "warnings", "historicalExecutionEvidence",
}
OPTIONAL_TOP_LEVEL_FIELDS = {"planningSessionCostUsd", "remoteCi", "implementationStartedAt", "successor"}
ACTIVE_REPOSITORY_EXTRA_FIELDS = {
    "path", "repoPath", "worktree", "worktreePath", "baseRef", "baseRefName",
    "baseSha", "headRef", "headRefName", "headSha", "upstream",
}
ACTIVE_PULL_REQUEST_EXTRA_SCALAR_FIELDS = {
    "baseRef", "baseRefName", "baseSha", "headRef", "headRefName", "headSha",
    "mergeCommit", "mergeCommitSha", "commit", "commitSha",
}
ACTIVE_PULL_REQUEST_EXTRA_STRUCTURED_FIELDS = {"checks", "statusCheckRollup"}
TRANSITION_CANONICAL_FIELDS = {"at", "fromLane", "toLane", "reason"}
TRANSITION_METADATA_FIELDS = {"phase", "evidence", "nextAction"}
PR_URL_RE = re.compile(r"https://github\.com/([^/\s;,]+)/([^/\s;,]+)/pull/(\d+)", re.I)
TIMESTAMP_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$")
VALIDATION_PROFILES = {"active", "not-started", "terminal", "strict"}
CORE_HITL_GATES = {"qaManualSmoke", "reviewPr"}
OPTIONAL_HITL_GATES = {"deployRelease"}


class ValidationError(ValueError):
    pass


def checklist_status(kanban_path: Path) -> str:
    """Read the sibling checklist status, returning an empty string on ambiguity."""
    checklist = kanban_path.with_name("checklist.md")
    try:
        lines = checklist.read_text().splitlines()
    except OSError:
        return ""
    statuses = [line[len("## Status:"):].strip() for line in lines if line.startswith("## Status:")]
    return statuses[0] if len(statuses) == 1 else ""


def lifecycle_profile(kanban_path: Path) -> str:
    """Derive validation strictness from the sibling checklist, failing safe."""
    status = checklist_status(kanban_path)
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
    diagnostics: list[str] | None = None,
    local_check_noise_policy: bool = False,
) -> None:
    if profile not in VALIDATION_PROFILES:
        raise ValidationError(f"unsupported validation profile: {profile!r}")
    if diagnostics is None:
        diagnostics = []

    def exact_object(value: Any, keys: set[str], path: str) -> dict[str, Any]:
        if not isinstance(value, dict) or set(value) != keys:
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
        item = exact_object(value, {"label", "owner", "name"}, path)
        nullable_string(item["label"], f"{path}.label")
        non_empty_string(item["owner"], f"{path}.owner")
        non_empty_string(item["name"], f"{path}.name")

    def remote_ci_workflow(value: Any, path: str) -> None:
        item = exact_object(value, {"name", "path", "id"}, path)
        for key in ("name", "path", "id"):
            nullable_string(item[key], f"{path}.{key}")
        if not any(isinstance(item[key], str) and item[key].strip() for key in ("name", "path", "id")):
            raise ValidationError(f"{path} must identify at least one workflow name, path, or id")

    def remote_ci_check(value: Any, path: str) -> None:
        item = exact_object(value, {"name", "status", "conclusion", "detailsUrl"}, path)
        non_empty_string(item["name"], f"{path}.name")
        for key in ("status", "conclusion", "detailsUrl"):
            nullable_string(item[key], f"{path}.{key}")

    def remote_ci_observation(value: Any, path: str) -> None:
        item = exact_object(value, {"runId", "runUrl", "branch", "headSha", "status", "conclusion", "observedAt", "error", "checks"}, path)
        nullable_non_negative_int(item["runId"], f"{path}.runId")
        for key in ("runUrl", "branch", "headSha", "status", "conclusion", "error"):
            nullable_string(item[key], f"{path}.{key}")
        nullable_timestamp(item["observedAt"], f"{path}.observedAt")
        if not isinstance(item["checks"], list):
            raise ValidationError(f"{path}.checks must be an array")
        for index, check in enumerate(item["checks"]):
            remote_ci_check(check, f"{path}.checks[{index}]")

    def validate_remote_ci(value: Any) -> None:
        item = exact_object(value, {"activeRequests", "runHistory"}, "remoteCi")
        if not isinstance(item["activeRequests"], list):
            raise ValidationError("remoteCi.activeRequests must be an array")
        if not isinstance(item["runHistory"], list):
            raise ValidationError("remoteCi.runHistory must be an array")
        seen_request_ids: set[str] = set()
        for index, request in enumerate(item["activeRequests"]):
            path = f"remoteCi.activeRequests[{index}]"
            req = exact_object(request, {"requestId", "epicId", "epicPath", "taskId", "taskPath", "repository", "kind", "workflow", "requiredChecks", "targetBranch", "targetRef", "requiredSha", "pullRequest", "registeredAt", "state", "lastObservation"}, path)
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
            nullable_string(req["targetBranch"], f"{path}.targetBranch")
            nullable_timestamp(req["registeredAt"], f"{path}.registeredAt")
            if req["registeredAt"] is None:
                raise ValidationError(f"{path}.registeredAt must be an ISO-8601 timestamp")
            if req["pullRequest"] is not None:
                pr = exact_object(req["pullRequest"], {"number", "url"}, f"{path}.pullRequest")
                if pr["number"] is not None and (isinstance(pr["number"], bool) or not isinstance(pr["number"], int) or pr["number"] < 1):
                    raise ValidationError(f"{path}.pullRequest.number must be a positive integer or null")
                nullable_string(pr["url"], f"{path}.pullRequest.url")
            if req["lastObservation"] is not None:
                remote_ci_observation(req["lastObservation"], f"{path}.lastObservation")
        for index, history in enumerate(item["runHistory"]):
            path = f"remoteCi.runHistory[{index}]"
            keys = {"runId", "attempt", "runUrl", "repository", "workflow", "branch", "headSha", "status", "conclusion", "observedAt", "requestIds", "epicId", "taskId", "checks"}
            run = exact_object(history, keys | ({"coverage"} if isinstance(history, dict) and "coverage" in history else set()), path)
            if "coverage" in run:
                coverage_keys = {"version", "requiredSha", "createdAt", "requiredChecks"}
                value = run["coverage"]
                coverage = exact_object(value, coverage_keys | ({"merge"} if isinstance(value, dict) and "merge" in value else set()), f"{path}.coverage")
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
                    merge = exact_object(coverage["merge"], {"featureRequestId", "featureSha", "featureBranch", "mergeSha", "prUrl"}, f"{path}.coverage.merge")
                    for key, value in merge.items():
                        non_empty_string(value, f"{path}.coverage.merge.{key}")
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

    if not isinstance(data, dict):
        data = exact_object(data, TOP_LEVEL_FIELDS, "top-level")
    else:
        actual_top = set(data)
        missing_top = TOP_LEVEL_FIELDS - actual_top
        extra_top = actual_top - TOP_LEVEL_FIELDS - OPTIONAL_TOP_LEVEL_FIELDS
        if missing_top or extra_top:
            raise ValidationError(
                f"top-level schema drift: missing={sorted(missing_top)}, extra={sorted(extra_top)}"
            )
    active_local_check = local_check_noise_policy and profile == "active"

    def active_extra_fields(
        actual_extra: set[str],
        allowed: set[str],
        path: str,
    ) -> set[str]:
        if not actual_extra:
            return set()
        unknown = actual_extra - allowed
        if unknown or not active_local_check:
            return actual_extra
        diagnostics.append(
            f"local-check active {path} contains warning-only field(s): "
            + ", ".join(sorted(actual_extra))
            + "; terminal validation remains strict"
        )
        return set()

    def active_nullable_string(value: Any, path: str) -> None:
        if value is not None and not isinstance(value, str):
            raise ValidationError(f"{path} active warning field must be a string or null")

    def active_json_object_or_array(value: Any, path: str) -> None:
        if not isinstance(value, (dict, list)):
            raise ValidationError(f"{path} active warning field must be an object or array")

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
    for key in ("allowedActions", "forbiddenActions", "stopConditions", "warnings"):
        string_array(data[key], key)
    if data["currentLane"] not in {
        "Intake", "Coding", "QA", "Review/PR", "Integrate", "Done", "Cancelled",
    }:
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
        unknown = actual - CORE_HITL_GATES - OPTIONAL_HITL_GATES
        if missing or (unknown and profile != "active"):
            raise ValidationError(
                f"hitlGates schema drift: missing={sorted(missing)}, extra={sorted(unknown)}"
            )
        if any(not isinstance(value, bool) for value in hitl.values()):
            raise ValidationError("hitlGates values must be booleans")
        if unknown:
            diagnostics.append(
                "active hitlGates contains forward-compatible boolean gate(s): "
                + ", ".join(sorted(unknown))
            )

    if not isinstance(data["repositories"], list):
        raise ValidationError("repositories must be an array")
    for index, repo in enumerate(data["repositories"]):
        path = f"repositories[{index}]"
        repo_keys = {"name", "baseBranch", "featureBranch", "deployTarget", "pullRequests"}
        if not isinstance(repo, dict):
            repo = exact_object(repo, repo_keys, path)
        else:
            actual = set(repo)
            missing = repo_keys - actual
            extra = active_extra_fields(actual - repo_keys, ACTIVE_REPOSITORY_EXTRA_FIELDS, path)
            if missing or extra:
                raise ValidationError(
                    f"{path} schema drift: missing={sorted(missing)}, extra={sorted(extra)}"
                )
            for key in sorted((actual - repo_keys) & ACTIVE_REPOSITORY_EXTRA_FIELDS):
                active_nullable_string(repo[key], f"{path}.{key}")
        if not isinstance(repo["name"], str) or not repo["name"].strip():
            raise ValidationError(f"{path}.name must be a non-empty string")
        for key in ("baseBranch", "featureBranch", "deployTarget"):
            nullable_string(repo[key], f"{path}.{key}")
        if not isinstance(repo["pullRequests"], list):
            raise ValidationError(f"{path}.pullRequests must be an array")
        for pr_index, pr in enumerate(repo["pullRequests"]):
            pr_path = f"{path}.pullRequests[{pr_index}]"
            pr_keys = {"number", "url", "state", "ci", "taskLink"}
            if not isinstance(pr, dict):
                pr = exact_object(pr, pr_keys, pr_path)
            else:
                actual = set(pr)
                allowed_pr_extra = ACTIVE_PULL_REQUEST_EXTRA_SCALAR_FIELDS | ACTIVE_PULL_REQUEST_EXTRA_STRUCTURED_FIELDS
                missing = pr_keys - actual
                extra = active_extra_fields(actual - pr_keys, allowed_pr_extra, pr_path)
                if missing or extra:
                    raise ValidationError(
                        f"{pr_path} schema drift: missing={sorted(missing)}, extra={sorted(extra)}"
                    )
                for key in sorted((actual - pr_keys) & ACTIVE_PULL_REQUEST_EXTRA_SCALAR_FIELDS):
                    active_nullable_string(pr[key], f"{pr_path}.{key}")
                for key in sorted((actual - pr_keys) & ACTIVE_PULL_REQUEST_EXTRA_STRUCTURED_FIELDS):
                    active_json_object_or_array(pr[key], f"{pr_path}.{key}")
            if pr["number"] is not None and (
                isinstance(pr["number"], bool)
                or not isinstance(pr["number"], int)
                or pr["number"] < 1
            ):
                raise ValidationError(f"{pr_path}.number must be a positive integer or null")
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
        guardrail = exact_object(guardrail, guardrail_keys, path)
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
        allowed = TRANSITION_CANONICAL_FIELDS | TRANSITION_METADATA_FIELDS
        missing_required = {"at"} - actual
        extra = actual - allowed
        if missing_required or extra:
            raise ValidationError(
                f"{path} schema drift: missing={sorted(missing_required)}, extra={sorted(extra)}"
            )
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
        pushback = exact_object(pushback, pushback_keys, "pushback")
        for key in pushback_keys:
            nullable_string(pushback[key], f"pushback.{key}")

    scheduler = data["scheduler"]
    scheduler_keys = {
        "runState", "runId", "attempt", "controller", "taskPath", "version", "piSession",
        "piSessionName", "piSessionPath", "continuationOf", "executionModel", "sessionCostUsd",
        "started", "lastHeartbeat", "pauseRequested", "stopRequested", "stopReason",
        "lastOutcome",
    }
    scheduler_states = {
        None, "idle", "queued", "preflight", "starting", "running", "pausing", "stopping",
        "handoff-writing", "succeeded", "needs-operator", "failed", "blocked", "timeout",
        "cancelled",
    }
    if scheduler is not None:
        # Legacy task deadlines accept any JSON value but never affect validation or execution.
        if isinstance(scheduler, dict):
            scheduler = {key: value for key, value in scheduler.items() if key != "deadline"}
        scheduler = exact_object(scheduler, scheduler_keys, "scheduler")
        if scheduler["runState"] not in scheduler_states:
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
        item = exact_object(item, {"field", "value", "reason"}, path)
        if not isinstance(item["field"], str) or not isinstance(item["reason"], str):
            raise ValidationError(f"{path}.field and reason must be strings")


@dataclass
class Result:
    path: Path
    warnings: tuple[str, ...]


def is_scratch_kanban_path(path: Path) -> bool:
    """Return true for task-local scratch/smoke kanban files outside canonical state."""
    if path.name != "kanban.json":
        return False
    parts = path.parts
    for index, part in enumerate(parts):
        if part not in {"tmp", "smoke-workspace"}:
            continue
        if any(re.fullmatch(r"T(?!0000)[0-9]{4}(?:-.+)?", ancestor) for ancestor in parts[:index]):
            return True
    return False


def paths_for(root: Path) -> list[Path]:
    if root.is_file():
        return [] if is_scratch_kanban_path(root) else [root]
    pattern = "epics/*/T*/kanban.json" if (root / "epics").is_dir() else "**/kanban.json"
    return sorted(path for path in root.glob(pattern) if not is_scratch_kanban_path(path))


def ignored_scratch_paths_for(root: Path) -> list[Path]:
    if root.is_file():
        return [root] if is_scratch_kanban_path(root) else []
    pattern = "epics/**/kanban.json" if (root / "epics").is_dir() else "**/kanban.json"
    return sorted(path for path in root.glob(pattern) if is_scratch_kanban_path(path))


_terminal_state_module: Any | None = None


def terminal_state_module() -> Any:
    """Load the read-only terminal verifier without importing a hyphenated module by name."""
    global _terminal_state_module
    if _terminal_state_module is not None:
        return _terminal_state_module
    runtime_root = Path(os.environ.get("PIVAN_HARNESS_RUNTIME_ROOT", Path(__file__).resolve().parents[1]))
    module_path = runtime_root / "agent" / "rh-kanban-terminal-state.py"
    spec = importlib.util.spec_from_file_location("rh_kanban_terminal_state_for_lock_validation", module_path)
    if spec is None or spec.loader is None:
        raise ValidationError(f"could not load terminal verifier at {module_path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    _terminal_state_module = module
    return module


def task_dir_for_kanban(path: Path) -> Path | None:
    if path.name != "kanban.json":
        return None
    task_dir = path.parent
    if not re.match(r"^T(?!0000)[0-9]{4}-", task_dir.name):
        return None
    if not re.match(r"^E\d{4}-", task_dir.parent.name):
        return None
    if task_dir.parent.parent.name != "epics":
        return None
    return task_dir


def task_label(task_dir: Path) -> str:
    task_id = task_dir.name.split("-", 1)[0]
    epic = task_dir.parent.name.split("-", 1)[0]
    return f"{epic}/{task_id}"


def _path_is_relative_to(path: Path, base: Path) -> bool:
    try:
        path.relative_to(base)
    except ValueError:
        return False
    return True


def scope_roots_for_values(root: Path, scope_values: list[str]) -> list[Path]:
    """Normalize CLI scope values to workspace paths using path-boundary matching."""
    scope_roots: list[Path] = []
    for value in scope_values:
        if not value:
            continue
        candidate = Path(value)
        if not candidate.is_absolute():
            if re.match(r"^E\d{4}-", value):
                candidate = root / "epics" / value
            else:
                candidate = root / value
        if candidate.name in {"kanban.json", "checklist.md", ".lock"}:
            candidate = candidate.parent
        scope_roots.append(candidate.resolve(strict=False))
    return scope_roots


def task_in_scope(task_dir: Path, scope_roots: list[Path] | None) -> bool:
    if scope_roots is None:
        return True
    task_path = task_dir.resolve(strict=False)
    return any(_path_is_relative_to(task_path, scope_root) for scope_root in scope_roots)


def lock_details(lock_path: Path) -> tuple[str, str]:
    try:
        raw = json.loads(lock_path.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        raise ValidationError(f"malformed task lock at {lock_path}: {exc}") from exc
    if not isinstance(raw, dict):
        raise ValidationError(f"malformed task lock at {lock_path}: expected object")
    owner = raw.get("owner")
    started = raw.get("started")
    if not isinstance(owner, str) or not owner.strip():
        raise ValidationError(f"malformed task lock at {lock_path}: missing owner")
    if not isinstance(started, str) or not started.strip():
        raise ValidationError(f"malformed task lock at {lock_path}: missing started")
    return owner.strip(), started.strip()


ACTIVE_LOCK_RUN_STATES = {"queued", "preflight", "starting", "running", "pausing", "stopping", "handoff-writing", "needs-operator"}
ACTIVE_LOCK_LANES = {"Intake", "Coding", "QA", "Review/PR", "Integrate"}


def display_lane(value: str) -> str:
    return "Implementation" if value == "Coding" else (value or "missing")


def lock_lifecycle_diagnostics(
    path: Path,
    data: Any,
    *,
    profile: str = "strict",
    local_check_noise_policy: bool = False,
    scope_roots: list[Path] | None = None,
) -> list[str]:
    task_dir = task_dir_for_kanban(path)
    if task_dir is None:
        return []
    lock_path = task_dir / ".lock"
    if not lock_path.exists():
        return []

    label = task_label(task_dir)
    rel_lock = lock_path.relative_to(path.parents[4]) if len(path.parents) > 4 else lock_path
    if not task_in_scope(task_dir, scope_roots):
        try:
            owner, started = lock_details(lock_path)
            lock_summary = f"owner={owner} started={started}"
        except ValidationError as exc:
            lock_summary = f"malformed lock ({exc})"
        return [
            f"out-of-scope task lock ignored: {label} {lock_summary}; "
            f"scoped validation is not blocked by {rel_lock}; unscoped validation remains strict"
        ]

    owner, started = lock_details(lock_path)
    status = checklist_status(path)
    lane = str(data.get("currentLane") or "") if isinstance(data, dict) else ""
    substate = str(data.get("substate") or "") if isinstance(data, dict) else ""
    scheduler = data.get("scheduler") if isinstance(data, dict) and isinstance(data.get("scheduler"), dict) else {}
    run_state = str(scheduler.get("runState") or "")

    if status.startswith("✅ Done"):
        return [
            f"stale task lock: {label} owner={owner} started={started} status={status}; "
            f"next: remove stale Done lock after confirming finalization: rm {rel_lock}"
        ]

    if "done evidence pending" in substate.lower():
        verifier = terminal_state_module()
        terminal = verifier.verify(path, path.with_name("checklist.md"))
        if terminal.outcome == "close-eligible":
            return [
                f"close-eligible task lock: {label} owner={owner} started={started} "
                f"lane={display_lane(lane)} substate={substate}; next: run terminal verifier then task-finalize --close-authorized"
            ]
        finding_text = "; ".join(f"{finding.severity}: {finding.message}" for finding in terminal.findings) or terminal.outcome
        raise ValidationError(f"unsafe Done evidence pending task lock at {lock_path}: terminal verifier returned {terminal.outcome} ({finding_text})")

    executing_or_waiting = (
        profile == "active"
        and status == "🟡 In progress"
        and run_state in ACTIVE_LOCK_RUN_STATES
    )
    blocked_operator_wait = status == "🔴 Blocked" and run_state == "needs-operator"
    if lane in ACTIVE_LOCK_LANES and (executing_or_waiting or blocked_operator_wait):
        return [
            f"active-task-lock-warning: {label} owner={owner} started={started} "
            f"status={status} lane={display_lane(lane)} substate={substate or 'missing'} runState={run_state}; "
            "normal retained task activity (execution or operator wait); no lock action required; terminal validation remains strict"
        ]

    raise ValidationError(
        f"unsafe active task lock at {lock_path}: owner={owner}, started={started}, "
        f"status={status or 'missing'}, lane={display_lane(lane)}, substate={substate or 'missing'}, runState={run_state or 'missing'}"
    )


_historical_module: Any | None = None


def historical_module() -> Any:
    """Load only the adjacent read-only contract; no removed execution dependencies."""
    global _historical_module
    if _historical_module is None:
        spec = importlib.util.spec_from_file_location(
            "historical_kanban_integrity", Path(__file__).with_name("historical_kanban.py")
        )
        if spec is None or spec.loader is None:
            raise ValidationError("historical Kanban integrity contract is unavailable")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        _historical_module = module
    return _historical_module


def run(
    path: Path,
    *,
    local_check_noise_policy: bool = False,
    scope_roots: list[Path] | None = None,
) -> Result:
    data = json.loads(path.read_text())
    diagnostics: list[str] = []
    profile = lifecycle_profile(path)
    validation_data = data
    if isinstance(data, dict) and type(data.get("schemaVersion")) is int and data["schemaVersion"] in (2, 3):
        try:
            validation_data = historical_module().validate_archive(
                data, status=checklist_status(path),
                has_lock=path.with_name(".lock").exists() or path.with_name(".lock").is_symlink()
            )
        except ValueError as error:
            raise ValidationError(str(error)) from error
        diagnostics.append(
            f"read-only historical integrity: schema{data['schemaVersion']}, Done/Complete, unlocked, no owner; "
            "retained scheduler/journal/approval facts are archival, not current execution or delivery evidence"
        )
    validate(
        validation_data,
        profile=profile,
        diagnostics=diagnostics,
        local_check_noise_policy=local_check_noise_policy,
    )
    diagnostics.extend(
        lock_lifecycle_diagnostics(
            path,
            data,
            profile=profile,
            local_check_noise_policy=local_check_noise_policy,
            scope_roots=scope_roots,
        )
    )
    return Result(path, tuple(diagnostics))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--local-check-noise-policy",
        action="store_true",
        help="demote only bounded active-task local Check noise while preserving strict terminal validation",
    )
    parser.add_argument("root", type=Path)
    parser.add_argument(
        "--scope",
        action="append",
        nargs="*",
        help="workspace-relative epic/task scope(s); out-of-scope task-lock findings become non-blocking warnings",
    )
    args = parser.parse_args()
    root = args.root.resolve()
    scope_values = None if args.scope is None else [item for group in args.scope for item in group]
    scope_roots = None if scope_values is None else scope_roots_for_values(root, scope_values)
    paths = paths_for(root)
    ignored_scratch = ignored_scratch_paths_for(root)
    failures: list[str] = []
    results: list[Result] = []
    for path in paths:
        try:
            results.append(run(path, local_check_noise_policy=args.local_check_noise_policy, scope_roots=scope_roots))
        except (OSError, json.JSONDecodeError, ValidationError, TypeError) as exc:
            failures.append(f"{path}: {exc}")
    warnings = [
        f"{result.path}: {warning}"
        for result in results
        for warning in result.warnings
    ]
    print(f"files: {len(paths)}")
    print(f"ignored scratch: {len(ignored_scratch)}")
    print(f"valid: {len(results)}")
    print(f"warnings: {len(warnings)}")
    for warning in warnings[:100]:
        print(f"WARN: {warning}")
    print(f"failures: {len(failures)}")
    for failure in failures[:100]:
        print(f"ERROR: {failure}")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
