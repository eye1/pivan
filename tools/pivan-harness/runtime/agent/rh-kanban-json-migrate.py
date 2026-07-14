#!/usr/bin/env python3
"""Validate or migrate Pivan kanban.json files to schemaVersion 1.

The migration is deterministic and idempotent. Legacy repository/branch/PR
values that cannot be associated without guessing are retained verbatim in
historicalExecutionEvidence rather than silently discarded.
"""
from __future__ import annotations

import argparse
import json
import re
from copy import deepcopy
from dataclasses import dataclass
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 1
LEGACY_EXECUTION_FIELDS = (
    "repos", "baseBranch", "featureBranch", "pr", "prNumber", "prUrl",
    "prState", "prCi", "prTaskLink", "deployTarget",
)
TOP_LEVEL_FIELDS = {
    "schemaVersion", "modeType", "autonomyLevel", "ownerSession", "lastUpdated",
    "allowedActions", "forbiddenActions", "timeBudget", "stopConditions",
    "lanePersona", "hitlGates", "currentLane", "substate", "returnCount",
    "targetReturnLane", "repositories", "guardrails", "handoffNextAction",
    "handoffResumePrompt", "handoffEvidence", "transitions", "pushback",
    "scheduler", "warnings", "historicalExecutionEvidence",
}
SENTINELS = {"", "none", "n/a", "na", "pending", "not applicable", "unknown"}
PR_URL_RE = re.compile(r"https://github\.com/([^/\s;,]+)/([^/\s;,]+)/pull/(\d+)", re.I)
TIMESTAMP_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$")
VALIDATION_PROFILES = {"active", "not-started", "terminal", "strict"}
CORE_HITL_GATES = {"qaManualSmoke", "reviewPr"}
OPTIONAL_HITL_GATES = {"deployRelease"}


class MigrationError(ValueError):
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


def nullable(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, str) and value.strip().lower() in SENTINELS:
        return None
    return value.strip() if isinstance(value, str) else value


def timestamp(value: Any) -> str | None:
    value = nullable(value)
    if value is None:
        return None
    text = str(value).strip()
    if TIMESTAMP_RE.fullmatch(text):
        return text
    if re.fullmatch(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}", text):
        return text.replace(" ", "T") + ":00Z"
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return text + "T00:00:00Z"
    raise MigrationError(f"timestamp is not machine-safe or migratable: {value!r}")


def boolean(value: Any) -> bool | None:
    value = nullable(value)
    if value is None:
        return None
    if isinstance(value, bool):
        return value
    normalized = str(value).strip().lower()
    if normalized in {"yes", "true", "selected", "requested", "1"}:
        return True
    if normalized in {"no", "false", "not selected", "0"}:
        return False
    raise MigrationError(f"boolean field has unsupported value: {value!r}")


def repo_name(value: str) -> str | None:
    text = value.replace("`", "").strip()
    lowered = text.lower()
    if lowered.startswith(("n/a", "none", "pending", "no source", "no product")):
        return None
    match = PR_URL_RE.search(text)
    if match:
        return match.group(2)
    match = re.search(r"(?:^|[\s/(])(?:repos/)?_worktrees/([A-Za-z0-9_.-]+)(?:/|$)", text)
    if match:
        return match.group(1)
    match = re.search(r"(?:^|[\s/(])repos/([A-Za-z0-9_.-]+)(?=$|[\s)`:,/@])", text)
    if match:
        return match.group(1)
    match = re.search(r"(?:^|[\s(`])([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)(?=$|[\s)`:,/@])", text)
    if match and match.group(1).lower() not in {"tmp", "v1", "v2"}:
        return match.group(2)
    match = re.match(r"([A-Za-z0-9_.-]+)(?=$|[\s(`:,])", text)
    if not match:
        return None
    candidate = match.group(1)
    if candidate.isdigit() or candidate.lower() in {
        "task", "worktree", "primary", "canonical", "none", "pending",
        "no", "merged", "all", "cloned", "read-only", "audit-only",
    }:
        return None
    return candidate


def split_parts(value: Any) -> list[str]:
    value = nullable(value)
    if not isinstance(value, str):
        return []
    return [part.strip() for part in re.split(r"\s*;\s*", value) if part.strip()]


def evidence(entries: list[dict[str, Any]], field: str, value: Any, reason: str) -> None:
    if nullable(value) is not None:
        entries.append({"field": field, "value": deepcopy(value), "reason": reason})


def normalize_transition(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict) and set(raw) == {"at", "fromLane", "toLane", "reason"}:
        return {**raw, "at": timestamp(raw.get("at"))}
    text = str(raw.get("raw") if isinstance(raw, dict) else raw).strip()
    match = re.match(r"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}) — (.*?) → (.*?) — (.*)$", text)
    if match:
        return {"at": timestamp(match.group(1)), "fromLane": nullable(match.group(2)), "toLane": nullable(match.group(3)), "reason": match.group(4).strip()}
    return {"at": None, "fromLane": None, "toLane": None, "reason": text}


def new_pr(number: int | None = None, url: str | None = None) -> dict[str, Any]:
    return {"number": number, "url": url, "state": None, "ci": None, "taskLink": None}


def migrate_repositories(raw: dict[str, Any], historical: list[dict[str, Any]]) -> list[dict[str, Any]]:
    repositories: list[dict[str, Any]] = []
    by_name: dict[str, dict[str, Any]] = {}

    def ensure(name: str) -> dict[str, Any]:
        key = name.lower()
        if key not in by_name:
            record = {"name": name, "baseBranch": None, "featureBranch": None, "deployTarget": None, "pullRequests": []}
            repositories.append(record)
            by_name[key] = record
        return by_name[key]

    for item in raw.get("repos") or []:
        if not isinstance(item, str):
            evidence(historical, "repos", item, "non-string legacy repository entry retained verbatim")
            continue
        name = repo_name(item)
        if name:
            ensure(name)
            normalized_item = item.strip().replace("`", "")
            if normalized_item not in {name, f"repos/{name}"} and not re.fullmatch(rf"[^/\s]+/{re.escape(name)}", normalized_item):
                evidence(historical, "repos", item, f"repository name normalized to {name}")
        else:
            evidence(historical, "repos", item, "legacy prose was not a repository identity")

    urls: list[tuple[str, str, int]] = []
    for field in ("prUrl", "pr"):
        value = raw.get(field)
        if isinstance(value, str):
            for match in PR_URL_RE.finditer(value):
                url = match.group(0)
                if all(existing[0] != url for existing in urls):
                    urls.append((url, match.group(2), int(match.group(3))))
    for url, name, number in urls:
        record = ensure(name)
        if not any(pr["url"] == url for pr in record["pullRequests"]):
            record["pullRequests"].append(new_pr(number, url))

    def assign_repo_field(field: str) -> None:
        value = nullable(raw.get(field))
        if value is None:
            return
        parts = split_parts(value)
        assigned = 0
        if len(repositories) == 1:
            repositories[0][field] = str(value)
            return
        if len(repositories) > 1 and str(value).strip().lower() in {"main", "origin/main", "main (both)", "origin/main (both)"}:
            normalized = str(value).split()[0]
            for repo in repositories:
                repo[field] = normalized
            return
        for part in parts:
            matches = [repo for repo in repositories if repo["name"].lower() in part.lower()]
            if len(matches) == 1:
                candidate = re.sub(rf"^.*?{re.escape(matches[0]['name'])}\s*[:/]\s*", "", part, flags=re.I).strip()
                matches[0][field] = candidate or part
                assigned += 1
        if assigned != len(parts):
            evidence(historical, field, value, "repository association was not uniquely derivable")

    assign_repo_field("baseBranch")
    assign_repo_field("featureBranch")
    assign_repo_field("deployTarget")

    if not urls:
        numbers = [int(number) for number in re.findall(r"(?<![A-Za-z0-9])#?(\d+)(?![A-Za-z0-9])", str(nullable(raw.get("prNumber")) or ""))]
        if len(repositories) == 1 and numbers:
            repositories[0]["pullRequests"] = [new_pr(number) for number in numbers]
        elif numbers:
            evidence(historical, "prNumber", raw.get("prNumber"), "PR numbers lacked a unique repository association")

    prs = [pr for repo in repositories for pr in repo["pullRequests"]]
    for field, target in (("prState", "state"), ("prCi", "ci"), ("prTaskLink", "taskLink")):
        value = nullable(raw.get(field))
        if value is None or not prs:
            if value is not None:
                evidence(historical, field, raw.get(field), "no pull request identity was available")
            continue
        parts = split_parts(value)
        if len(prs) == 1:
            prs[0][target] = str(value)
        elif len(parts) == len(prs):
            for pr, part in zip(prs, parts):
                pr[target] = part
        elif len(parts) == 1 and re.search(r"\b(all|both|merged|green|passed|open)\b", parts[0], re.I):
            for pr in prs:
                pr[target] = parts[0]
        else:
            evidence(historical, field, raw.get(field), "per-PR association was not uniquely derivable")

    pr_text = nullable(raw.get("pr"))
    if pr_text is not None and not PR_URL_RE.search(str(pr_text)):
        evidence(historical, "pr", raw.get("pr"), "redundant freeform PR summary retained as historical evidence")
    return repositories


def migrate(
    raw: dict[str, Any],
    *,
    profile: str = "strict",
    diagnostics: list[str] | None = None,
) -> dict[str, Any]:
    if raw.get("schemaVersion") == SCHEMA_VERSION:
        validate(raw, profile=profile, diagnostics=diagnostics)
        return deepcopy(raw)
    unknown = set(raw) - (TOP_LEVEL_FIELDS - {"schemaVersion", "repositories", "historicalExecutionEvidence"}) - set(LEGACY_EXECUTION_FIELDS)
    if unknown:
        raise MigrationError(f"unknown legacy top-level fields: {sorted(unknown)}")
    historical: list[dict[str, Any]] = []
    scheduler = deepcopy(raw.get("scheduler")) if isinstance(raw.get("scheduler"), dict) else None
    if scheduler is not None:
        scheduler_keys = ["runState", "runId", "attempt", "controller", "taskPath", "version", "piSession", "piSessionName", "piSessionPath", "continuationOf", "executionModel", "sessionCostUsd", "started", "deadline", "lastHeartbeat", "pauseRequested", "stopRequested", "stopReason", "lastOutcome"]
        scheduler = {key: scheduler.get(key) for key in scheduler_keys}
        for key in ("started", "deadline", "lastHeartbeat"):
            scheduler[key] = timestamp(scheduler.get(key))
        for key in ("pauseRequested", "stopRequested"):
            scheduler[key] = boolean(scheduler.get(key))
        for key in ("runId", "controller", "taskPath", "version", "piSession", "piSessionName", "piSessionPath", "continuationOf", "executionModel", "stopReason", "lastOutcome"):
            scheduler[key] = nullable(scheduler.get(key))
        scheduler["runState"] = nullable(scheduler.get("runState"))
    lane = raw.get("currentLane")
    lane = "Done" if str(lane).lower() == "done" else lane
    for warning in raw.get("warnings") or []:
        evidence(
            historical,
            "warnings",
            warning,
            "legacy conversion diagnostic retained as historical evidence",
        )
    result = {
        "schemaVersion": SCHEMA_VERSION,
        "modeType": nullable(raw.get("modeType")),
        "autonomyLevel": nullable(raw.get("autonomyLevel")),
        "ownerSession": nullable(raw.get("ownerSession")),
        "lastUpdated": timestamp(raw.get("lastUpdated")),
        "allowedActions": list(raw.get("allowedActions") or []),
        "forbiddenActions": list(raw.get("forbiddenActions") or []),
        "timeBudget": nullable(raw.get("timeBudget")),
        "stopConditions": list(raw.get("stopConditions") or []),
        "lanePersona": nullable(raw.get("lanePersona")),
        "hitlGates": deepcopy(raw.get("hitlGates")) if isinstance(raw.get("hitlGates"), dict) else None,
        "currentLane": lane,
        "substate": str(raw.get("substate") or "Ready"),
        "returnCount": raw.get("returnCount") if isinstance(raw.get("returnCount"), int) else None,
        "targetReturnLane": nullable(raw.get("targetReturnLane")),
        "repositories": migrate_repositories(raw, historical),
        "guardrails": deepcopy(raw.get("guardrails") or []),
        "handoffNextAction": nullable(raw.get("handoffNextAction")),
        "handoffResumePrompt": nullable(raw.get("handoffResumePrompt")),
        "handoffEvidence": nullable(raw.get("handoffEvidence")),
        "transitions": [normalize_transition(item) for item in raw.get("transitions") or []],
        "pushback": deepcopy(raw.get("pushback")) if isinstance(raw.get("pushback"), dict) else None,
        "scheduler": scheduler,
        "warnings": [],
        "historicalExecutionEvidence": historical,
    }
    validate(result, profile=profile, diagnostics=diagnostics)
    return result


def validate(
    data: Any,
    *,
    profile: str = "strict",
    diagnostics: list[str] | None = None,
) -> None:
    if profile not in VALIDATION_PROFILES:
        raise MigrationError(f"unsupported validation profile: {profile!r}")
    if diagnostics is None:
        diagnostics = []
    def exact_object(value: Any, keys: set[str], path: str) -> dict[str, Any]:
        if not isinstance(value, dict) or set(value) != keys:
            actual = set(value) if isinstance(value, dict) else set()
            raise MigrationError(
                f"{path} schema drift: missing={sorted(keys-actual)}, extra={sorted(actual-keys)}"
            )
        return value

    def nullable_string(value: Any, path: str) -> None:
        if value is not None and not isinstance(value, str):
            raise MigrationError(f"{path} must be a string or null")

    def string_array(value: Any, path: str) -> list[str]:
        if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
            raise MigrationError(f"{path} must be an array of strings")
        return value

    def nullable_timestamp(value: Any, path: str) -> None:
        if value is not None and (
            not isinstance(value, str) or not TIMESTAMP_RE.fullmatch(value)
        ):
            raise MigrationError(f"{path} must be an ISO-8601 timestamp with timezone or null")

    data = exact_object(data, TOP_LEVEL_FIELDS, "top-level")
    if data["schemaVersion"] != SCHEMA_VERSION:
        raise MigrationError("schemaVersion must be 1")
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
        raise MigrationError(f"unsupported currentLane: {data['currentLane']!r}")
    if not isinstance(data["substate"], str) or not data["substate"]:
        raise MigrationError("substate must be a non-empty string")
    if data["returnCount"] is not None and (
        isinstance(data["returnCount"], bool)
        or not isinstance(data["returnCount"], int)
        or data["returnCount"] < 0
    ):
        raise MigrationError("returnCount must be a non-negative integer or null")

    hitl = data["hitlGates"]
    if hitl is not None:
        if not isinstance(hitl, dict):
            raise MigrationError("hitlGates must be an object or null")
        actual = set(hitl)
        missing = CORE_HITL_GATES - actual
        unknown = actual - CORE_HITL_GATES - OPTIONAL_HITL_GATES
        if missing or (unknown and profile != "active"):
            raise MigrationError(
                f"hitlGates schema drift: missing={sorted(missing)}, extra={sorted(unknown)}"
            )
        if any(not isinstance(value, bool) for value in hitl.values()):
            raise MigrationError("hitlGates values must be booleans")
        if unknown:
            diagnostics.append(
                "active hitlGates contains forward-compatible boolean gate(s): "
                + ", ".join(sorted(unknown))
            )

    if not isinstance(data["repositories"], list):
        raise MigrationError("repositories must be an array")
    for index, repo in enumerate(data["repositories"]):
        path = f"repositories[{index}]"
        repo = exact_object(
            repo, {"name", "baseBranch", "featureBranch", "deployTarget", "pullRequests"}, path
        )
        if not isinstance(repo["name"], str) or not repo["name"].strip():
            raise MigrationError(f"{path}.name must be a non-empty string")
        for key in ("baseBranch", "featureBranch", "deployTarget"):
            nullable_string(repo[key], f"{path}.{key}")
        if not isinstance(repo["pullRequests"], list):
            raise MigrationError(f"{path}.pullRequests must be an array")
        for pr_index, pr in enumerate(repo["pullRequests"]):
            pr_path = f"{path}.pullRequests[{pr_index}]"
            pr = exact_object(pr, {"number", "url", "state", "ci", "taskLink"}, pr_path)
            if pr["number"] is not None and (
                isinstance(pr["number"], bool)
                or not isinstance(pr["number"], int)
                or pr["number"] < 1
            ):
                raise MigrationError(f"{pr_path}.number must be a positive integer or null")
            for key in ("url", "state", "ci", "taskLink"):
                nullable_string(pr[key], f"{pr_path}.{key}")
            if pr["url"] is not None and not PR_URL_RE.fullmatch(pr["url"]):
                raise MigrationError(f"invalid pull-request URL: {pr['url']!r}")

    if not isinstance(data["guardrails"], list):
        raise MigrationError("guardrails must be an array")
    guardrail_keys = {"label", "checked", "status", "group", "evidence", "reason", "command"}
    guardrail_statuses = {
        None, "not-required", "not-started", "running", "passed", "failed", "skipped",
        "needs-operator",
    }
    for index, guardrail in enumerate(data["guardrails"]):
        path = f"guardrails[{index}]"
        guardrail = exact_object(guardrail, guardrail_keys, path)
        if not isinstance(guardrail["label"], str) or not guardrail["label"]:
            raise MigrationError(f"{path}.label must be a non-empty string")
        if not isinstance(guardrail["checked"], bool):
            raise MigrationError(f"{path}.checked must be boolean")
        if guardrail["status"] not in guardrail_statuses:
            raise MigrationError(f"{path}.status is invalid")
        for key in ("group", "evidence", "reason", "command"):
            nullable_string(guardrail[key], f"{path}.{key}")

    if not isinstance(data["transitions"], list):
        raise MigrationError("transitions must be an array")
    for index, transition in enumerate(data["transitions"]):
        path = f"transitions[{index}]"
        transition = exact_object(transition, {"at", "fromLane", "toLane", "reason"}, path)
        nullable_timestamp(transition["at"], f"{path}.at")
        nullable_string(transition["fromLane"], f"{path}.fromLane")
        nullable_string(transition["toLane"], f"{path}.toLane")
        if not isinstance(transition["reason"], str):
            raise MigrationError(f"{path}.reason must be a string")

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
            raise MigrationError("scheduler.runState is invalid")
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
            raise MigrationError("scheduler.attempt must be a non-negative integer or null")
        if scheduler["sessionCostUsd"] is not None and (
            isinstance(scheduler["sessionCostUsd"], bool)
            or not isinstance(scheduler["sessionCostUsd"], (int, float))
            or scheduler["sessionCostUsd"] < 0
        ):
            raise MigrationError("scheduler.sessionCostUsd must be a non-negative number or null")
        for key in ("started", "deadline", "lastHeartbeat"):
            nullable_timestamp(scheduler[key], f"scheduler.{key}")
        for key in ("pauseRequested", "stopRequested"):
            if scheduler[key] is not None and not isinstance(scheduler[key], bool):
                raise MigrationError(f"scheduler.{key} must be boolean or null")

    if not isinstance(data["historicalExecutionEvidence"], list):
        raise MigrationError("historicalExecutionEvidence must be an array")
    for index, item in enumerate(data["historicalExecutionEvidence"]):
        path = f"historicalExecutionEvidence[{index}]"
        item = exact_object(item, {"field", "value", "reason"}, path)
        if not isinstance(item["field"], str) or not isinstance(item["reason"], str):
            raise MigrationError(f"{path}.field and reason must be strings")


@dataclass
class Result:
    path: Path
    changed: bool
    evidence: int
    warnings: tuple[str, ...]


def paths_for(root: Path) -> list[Path]:
    if root.is_file():
        return [root]
    if root.name == "kanban.json":
        return [root]
    pattern = "epics/**/v*/kanban.json" if (root / "epics").is_dir() else "**/kanban.json"
    return sorted(root.glob(pattern))


def run(path: Path, write: bool) -> Result:
    raw = json.loads(path.read_text())
    profile = lifecycle_profile(path)
    diagnostics: list[str] = []
    migrated = migrate(raw, profile=profile, diagnostics=diagnostics)
    rendered = json.dumps(migrated, indent=2, ensure_ascii=False) + "\n"
    changed = rendered != path.read_text()
    if write and changed:
        path.write_text(rendered)
        validate(json.loads(path.read_text()), profile=profile)
    return Result(
        path,
        changed,
        len(migrated["historicalExecutionEvidence"]),
        tuple(diagnostics),
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--check", action="store_true", help="fail when files need migration")
    args = parser.parse_args()
    paths = paths_for(args.root.resolve())
    failures: list[str] = []
    results: list[Result] = []
    for path in paths:
        try:
            results.append(run(path, args.write))
        except (OSError, json.JSONDecodeError, MigrationError, TypeError) as exc:
            failures.append(f"{path}: {exc}")
    changed = sum(result.changed for result in results)
    retained = sum(result.evidence for result in results)
    warnings = [
        f"{result.path}: {warning}"
        for result in results
        for warning in result.warnings
    ]
    print(f"files: {len(paths)}")
    print(f"valid: {len(results)}")
    print(f"would change: {changed}")
    print(f"written: {changed if args.write else 0}")
    print(f"retained historical execution evidence: {retained}")
    print(f"warnings: {len(warnings)}")
    for warning in warnings[:100]:
        print(f"WARN: {warning}")
    print(f"failures: {len(failures)}")
    for failure in failures[:100]:
        print(f"ERROR: {failure}")
    return 1 if failures or (args.check and changed and not args.write) else 0


if __name__ == "__main__":
    raise SystemExit(main())
