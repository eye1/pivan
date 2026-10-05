"""Read-only integrity checks for retired Kanban shapes, never execution authority.

Contracts come from the producers immediately before the v1 restoration. No
command, source path, approval effect, journal outcome or worker is acted on.
"""
from __future__ import annotations

import re
from datetime import datetime
from typing import Any

ARCHIVE_FIELDS = {"localValidation", "phaseDeclaredAt", "operatorOverrides"}
OBSERVATION_FIELDS = {
    "requestId", "requirementId", "taskPath", "runId", "rpcSessionId", "sessionPath",
    "worktree", "revision", "logPath", "observedAt", "failureGeneration", "outcome",
    "provenance", "supersedesLegacy",
}
DURABLE_FIELDS = {"sequence", "logDigest", "executionId", "environment"}
ENVIRONMENT_FIELDS = {
    "NODE_ENV", "PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV", "RUSTFLAGS",
    "CARGO_ENCODED_RUSTFLAGS", "CC", "CXX", "SDKROOT",
}
OVERRIDE_GATES = {
    "local-validation.final": (
        {"allow-publication", "allow-terminal-close"}, {"taskPath", "repository", "revision"},
        {"failed-check", "diagnosis", "focused-proof", "operator-approval"},
    ),
    "hosted-ci.failed": (
        {"allow-terminal-close"}, {"taskPath", "repository", "pr"},
        {"failed-check", "local-proof", "operator-approval"},
    ),
    "live-continuation.needs-operator": (
        {"allow-continuation"}, {"taskPath", "runId", "rpcSessionId", "sessionPath"},
        {"gate-state", "operator-approval"},
    ),
}


def require(condition: bool, path: str, reason: str) -> None:
    if not condition:
        raise ValueError(f"{path}: {reason}")


def object_fields(value: Any, fields: set[str], path: str, optional: set[str] | None = None) -> dict:
    require(isinstance(value, dict), path, "must be an object")
    require(fields <= set(value) and not set(value) - fields - (optional or set()), path, "schema drift")
    return value


def text(value: Any, path: str, pattern: str | None = None, limit: int = 4096) -> None:
    require(isinstance(value, str) and bool(value.strip()) and len(value) <= limit and "\0" not in value,
            path, "must be a bounded non-empty string")
    if pattern:
        require(bool(re.fullmatch(pattern, value)), path, "invalid identity")


def integer(value: Any, path: str, minimum: int = 0) -> None:
    require(type(value) is int and value >= minimum, path, "invalid integer")


def timestamp(value: Any, path: str) -> None:
    text(value, path, limit=80)
    try:
        require(datetime.fromisoformat(value.replace("Z", "+00:00")).tzinfo is not None, path, "timezone required")
    except ValueError as error:
        raise ValueError(f"{path}: invalid timestamp") from error


def array(value: Any, path: str, limit: int, minimum: int = 0) -> list:
    require(isinstance(value, list) and minimum <= len(value) <= limit, path, "invalid bounded array")
    return value


def choices(value: Any, allowed: set[str], path: str) -> None:
    require(isinstance(value, str) and value in allowed, path, "unsupported value")


def string_choices(value: Any, allowed: set[str], path: str, minimum: int = 1) -> set[str]:
    items = array(value, path, len(allowed), minimum)
    for item in items:
        choices(item, allowed, path)
    require(len(set(items)) == len(items), path, "duplicates")
    return set(items)


def validate_journal(journal: Any, path: str = "localValidation") -> None:
    journal = object_fields(journal, {"version", "legacyFailure", "requirements", "observations"}, path,
                            {"exceptions", "legacyJournal"})
    version = journal["version"]
    require(type(version) is int and version in (1, 2), path, "unsupported journal version")
    if journal["legacyFailure"] is not None:
        text(journal["legacyFailure"], path + ".legacyFailure", r"[0-9a-fA-F]{64}")
    definitions = {}
    for definition in array(journal["requirements"], path + ".requirements", 64):
        object_fields(definition, {"id", "kind", "repository", "argv"}, path + ".requirements[]")
        for key in ("id", "repository"):
            text(definition[key], path + ".requirements[]." + key, r"[a-zA-Z0-9_-]{1,80}")
        require(definition["id"] not in definitions, path, "duplicate requirement")
        choices(definition["kind"], {"focused", "final-validation", "smoke"}, path + ".requirements[].kind")
        for arg in array(definition["argv"], path + ".requirements[].argv", 64, 1):
            text(arg, path + ".requirements[].argv[]")
        definitions[definition["id"]] = definition
    observations = array(journal["observations"], path + ".observations", 1024)
    executions = {}
    ids = set()
    for sequence, observation in enumerate(observations, 1):
        label = f"{path}.observations[{sequence - 1}]"
        object_fields(observation, OBSERVATION_FIELDS | (DURABLE_FIELDS if version == 2 else set()), label)
        for key, size in (("requestId", 64), ("revision", 40)):
            text(observation[key], label + "." + key, rf"[0-9a-fA-F]{{{size}}}")
        text(observation["requirementId"], label + ".requirementId")
        require(observation["requirementId"] in definitions, label, "foreign requirement")
        for key in ("taskPath", "runId", "rpcSessionId", "sessionPath", "worktree", "logPath"):
            text(observation[key], label + "." + key)
        choices(observation["outcome"], {"incomplete", "failed", "passed"}, label + ".outcome")
        choices(observation["provenance"], {"native-execution", "worker-report"} | ({"helper-execution"} if version == 2 else set()), label + ".provenance")
        integer(observation["failureGeneration"], label + ".failureGeneration")
        timestamp(observation["observedAt"], label + ".observedAt")
        require(observation["supersedesLegacy"] is None or observation["supersedesLegacy"] == journal["legacyFailure"], label, "foreign legacy supersession")
        if version == 2:
            integer(observation["sequence"], label + ".sequence", 1)
            require(observation["sequence"] == sequence, label, "nonsequential observation")
            for key in ("logDigest", "executionId"):
                text(observation[key], label + "." + key, r"[0-9a-f]{64}")
            require(observation["requestId"] not in ids, label, "duplicate observation")
            ids.add(observation["requestId"])
            environment = object_fields(observation["environment"], set(), label + ".environment", ENVIRONMENT_FIELDS)
            for value in environment.values():
                require(isinstance(value, str) and len(value) <= 4096 and "\0" not in value, label, "invalid environment")
            previous = executions.get(observation["executionId"])
            if previous:
                bindings = {"requirementId", "taskPath", "worktree", "revision", "logPath", "runId", "rpcSessionId", "sessionPath", "provenance", "environment"}
                require(previous["outcome"] == "incomplete" and previous["provenance"] == "helper-execution"
                        and all(previous[key] == observation[key] for key in bindings), label, "contradictory execution completion")
            else:
                require(observation["executionId"] == observation["requestId"], label, "missing original execution")
            executions[observation["executionId"]] = observation
    seen = set()
    for exception in array(journal.get("exceptions", []), path + ".exceptions", 64):
        validate_exception(exception, definitions, observations, path + ".exceptions[]")
        require(exception["id"] not in seen, path, "duplicate exception")
        seen.add(exception["id"])
    if "legacyJournal" in journal:
        require(version == 2 and isinstance(journal["legacyJournal"], dict)
                and type(journal["legacyJournal"].get("version")) is int
                and journal["legacyJournal"]["version"] == 1, path, "legacyJournal requires journal2 with retained journal1")
        validate_journal(journal["legacyJournal"], path + ".legacyJournal")


def validate_exception(item: Any, definitions: dict, observations: list, path: str) -> None:
    object_fields(item, {"version", "id", "kind", "repository", "requirementId", "revision", "reason", "failedObservation", "operatorApproval", "supportingEvidence", "allowedScopes"}, path)
    require(type(item["version"]) is int and item["version"] == 1, path, "unsupported exception version")
    for key in ("id", "repository", "requirementId"):
        text(item[key], path + "." + key, r"[a-zA-Z0-9_-]{1,80}")
    text(item["revision"], path + ".revision", r"[0-9a-fA-F]{40}")
    text(item["failedObservation"], path + ".failedObservation", r"[0-9a-fA-F]{64}")
    require(item["kind"] == "operator-approved-final-validation-exception"
            and item["reason"] == "deterministic-validation-environment-failure", path, "unsupported exception")
    approval = object_fields(item["operatorApproval"], {"source", "summary", "recordedAt"}, path + ".operatorApproval")
    choices(approval["source"], {"operator-message", "task-state", "trace", "kanban"}, path + ".source")
    text(approval["summary"], path + ".summary")
    timestamp(approval["recordedAt"], path + ".recordedAt")
    string_choices(item["allowedScopes"], {"publication", "merge-close"}, path + ".allowedScopes")
    kinds = set()
    for support in array(item["supportingEvidence"], path + ".supportingEvidence", 16, 1):
        object_fields(support, {"kind", "path", "summary"}, path + ".supportingEvidence[]")
        choices(support["kind"], {"focused-repeat", "diagnostic-log", "tool-selection-proof"}, path + ".supportingEvidence[].kind")
        for key in ("path", "summary"):
            text(support[key], path + ".supportingEvidence[]." + key)
        kinds.add(support["kind"])
    require({"focused-repeat", "tool-selection-proof"} <= kinds, path, "missing supporting evidence")
    definition = definitions.get(item["requirementId"])
    failed = next((o for o in observations if o["requestId"] == item["failedObservation"]), None)
    require(bool(definition) and definition["repository"] == item["repository"] and definition["kind"] == "final-validation"
            and bool(failed) and failed["requirementId"] == item["requirementId"]
            and failed["revision"] == item["revision"] and failed["outcome"] in {"failed", "incomplete"}, path, "foreign exception association")


def validate_overrides(records: Any) -> None:
    seen = set()
    for item in array(records, "operatorOverrides", 64):
        path = "operatorOverrides[]"
        object_fields(item, {"schemaVersion", "id", "gate", "state", "effects", "target", "operator", "evidence", "expires", "consumedBy"}, path)
        require(type(item["schemaVersion"]) is int and item["schemaVersion"] == 1, path, "unsupported override version")
        text(item["id"], path + ".id", r"[0-9a-fA-F]{64}")
        require(item["id"] not in seen, path, "duplicate override")
        seen.add(item["id"])
        choices(item["gate"], set(OVERRIDE_GATES), path + ".gate")
        require(item["state"] == "accepted", path, "unsupported override state")
        effects, required, evidence_kinds = OVERRIDE_GATES[item["gate"]]
        string_choices(item["effects"], effects, path + ".effects")
        target = object_fields(item["target"], required, path + ".target",
                               {"taskPath", "runId", "rpcSessionId", "sessionPath", "repository", "revision", "pr", "checkRunId", "failureGeneration"})
        for key, value in target.items():
            if key in {"pr", "failureGeneration"}:
                integer(value, path + ".target." + key, 1 if key == "pr" else 0)
            else:
                text(value, path + ".target." + key, r"[0-9a-fA-F]{40}" if key == "revision" else None)
        operator = object_fields(item["operator"], {"provenance", "messageId", "summary", "recordedAt"}, path + ".operator")
        choices(operator["provenance"], {"native-operator-message", "task-trace-explicit", "creation-contract"}, path + ".operator.provenance")
        if operator["messageId"] is not None or operator["provenance"] == "native-operator-message":
            text(operator["messageId"], path + ".operator.messageId", r"[0-9a-fA-F]{64}")
        text(operator["summary"], path + ".operator.summary", limit=1000)
        timestamp(operator["recordedAt"], path + ".operator.recordedAt")
        kinds = set()
        for evidence in array(item["evidence"], path + ".evidence", 16, 1):
            object_fields(evidence, {"kind", "ref", "summary"}, path + ".evidence[]")
            text(evidence["kind"], path + ".evidence[].kind", r"[a-zA-Z0-9_.:-]{1,120}")
            text(evidence["ref"], path + ".evidence[].ref")
            text(evidence["summary"], path + ".evidence[].summary", limit=1000)
            kinds.add(evidence["kind"])
        require(evidence_kinds <= kinds, path, "missing override evidence kinds")
        expiry = object_fields(item["expires"], {"mode"}, path + ".expires")
        choices(expiry["mode"], {"on-target-change", "on-consumption", "session-end"}, path + ".expires.mode")
        for consumed in array(item["consumedBy"], path + ".consumedBy", 32):
            text(consumed, path + ".consumedBy[]")
        # Consumption is archived, not authority to continue or reuse the effect.


def validate_archive(data: dict, *, status: str, has_lock: bool) -> dict:
    """Return a non-persisted v1 projection for common structural validation."""
    require(type(data.get("schemaVersion")) is int and data["schemaVersion"] in (2, 3), "schemaVersion", "unsupported archive version")
    require(status == "✅ Done" and not has_lock, "historical Kanban", "requires an exact Done checklist and no task lock")
    require(data.get("currentLane") == "Done" and data.get("substate") == "Complete"
            and data.get("ownerSession") is None, "historical Kanban", "requires Done/Complete and no live owner")
    require(data.get("pushback") is None and data.get("targetReturnLane") is None
            and data.get("stopConditions") == [], "historical Kanban", "unresolved return/pushback/stop conditions")
    scheduler = data.get("scheduler")
    if isinstance(scheduler, dict):
        choices(scheduler.get("runState"), {"succeeded", "running", "blocked"}, "scheduler.runState")
        for key in ("pauseRequested", "stopRequested"):
            require(scheduler.get(key) is None or scheduler.get(key) is False, "scheduler." + key, "unresolved Stop/Pause")
    if data["schemaVersion"] == 3:
        timestamp(data.get("phaseDeclaredAt"), "phaseDeclaredAt")
    else:
        require("phaseDeclaredAt" not in data, "phaseDeclaredAt", "requires schema3")
    validate_journal(data.get("localValidation"))
    require(data["localValidation"]["version"] != 2 or data["schemaVersion"] == 3, "localValidation", "journal2 requires schema3")
    if "operatorOverrides" in data:
        validate_overrides(data["operatorOverrides"])
    return {**{key: value for key, value in data.items() if key not in ARCHIVE_FIELDS}, "schemaVersion": 1}
