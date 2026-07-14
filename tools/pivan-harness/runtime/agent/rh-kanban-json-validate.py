#!/usr/bin/env python3
"""Validate canonical Pivan schemaVersion 1 kanban.json files without writing them."""
from __future__ import annotations

import argparse
import json
import re
from dataclasses import dataclass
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
PR_URL_RE = re.compile(r"https://github\.com/([^/\s;,]+)/([^/\s;,]+)/pull/(\d+)", re.I)
TIMESTAMP_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$")
VALIDATION_PROFILES = {"active", "not-started", "terminal", "strict"}
CORE_HITL_GATES = {"qaManualSmoke", "reviewPr"}
OPTIONAL_HITL_GATES = {"deployRelease"}


class ValidationError(ValueError):
    pass


def lifecycle_profile(kanban_path: Path) -> str:
    """Derive validation strictness from the sibling checklist, failing safe."""
    checklist = kanban_path.with_name("checklist.md")
    try:
        lines = checklist.read_text().splitlines()
    except OSError:
        return "strict"
    status = next(
        (line[len("## Status:") :].strip() for line in lines if line.startswith("## Status:")),
        "",
    )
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

    data = exact_object(data, TOP_LEVEL_FIELDS, "top-level")
    if data["schemaVersion"] != SCHEMA_VERSION:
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
        repo = exact_object(
            repo, {"name", "baseBranch", "featureBranch", "deployTarget", "pullRequests"}, path
        )
        if not isinstance(repo["name"], str) or not repo["name"].strip():
            raise ValidationError(f"{path}.name must be a non-empty string")
        for key in ("baseBranch", "featureBranch", "deployTarget"):
            nullable_string(repo[key], f"{path}.{key}")
        if not isinstance(repo["pullRequests"], list):
            raise ValidationError(f"{path}.pullRequests must be an array")
        for pr_index, pr in enumerate(repo["pullRequests"]):
            pr_path = f"{path}.pullRequests[{pr_index}]"
            pr = exact_object(pr, {"number", "url", "state", "ci", "taskLink"}, pr_path)
            if pr["number"] is not None and (
                isinstance(pr["number"], bool)
                or not isinstance(pr["number"], int)
                or pr["number"] < 1
            ):
                raise ValidationError(f"{pr_path}.number must be a positive integer or null")
            for key in ("url", "state", "ci", "taskLink"):
                nullable_string(pr[key], f"{pr_path}.{key}")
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
        transition = exact_object(transition, {"at", "fromLane", "toLane", "reason"}, path)
        nullable_timestamp(transition["at"], f"{path}.at")
        nullable_string(transition["fromLane"], f"{path}.fromLane")
        nullable_string(transition["toLane"], f"{path}.toLane")
        if not isinstance(transition["reason"], str):
            raise ValidationError(f"{path}.reason must be a string")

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
        "started", "deadline", "lastHeartbeat", "pauseRequested", "stopRequested", "stopReason",
        "lastOutcome",
    }
    scheduler_states = {
        None, "idle", "queued", "preflight", "starting", "running", "pausing", "stopping",
        "handoff-writing", "succeeded", "needs-operator", "failed", "blocked", "timeout",
        "cancelled",
    }
    if scheduler is not None:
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
        if scheduler["sessionCostUsd"] is not None and (
            isinstance(scheduler["sessionCostUsd"], bool)
            or not isinstance(scheduler["sessionCostUsd"], (int, float))
            or scheduler["sessionCostUsd"] < 0
        ):
            raise ValidationError("scheduler.sessionCostUsd must be a non-negative number or null")
        for key in ("started", "deadline", "lastHeartbeat"):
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


def paths_for(root: Path) -> list[Path]:
    if root.is_file():
        return [root]
    pattern = "epics/**/v*/kanban.json" if (root / "epics").is_dir() else "**/kanban.json"
    return sorted(root.glob(pattern))


def run(path: Path) -> Result:
    data = json.loads(path.read_text())
    diagnostics: list[str] = []
    validate(data, profile=lifecycle_profile(path), diagnostics=diagnostics)
    return Result(path, tuple(diagnostics))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    args = parser.parse_args()
    paths = paths_for(args.root.resolve())
    failures: list[str] = []
    results: list[Result] = []
    for path in paths:
        try:
            results.append(run(path))
        except (OSError, json.JSONDecodeError, ValidationError, TypeError) as exc:
            failures.append(f"{path}: {exc}")
    warnings = [
        f"{result.path}: {warning}"
        for result in results
        for warning in result.warnings
    ]
    print(f"files: {len(paths)}")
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
