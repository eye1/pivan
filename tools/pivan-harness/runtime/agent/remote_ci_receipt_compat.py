from __future__ import annotations

from collections.abc import Callable, Iterator
import copy
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
from typing import Any

AttemptOrder = Callable[[dict[str, Any], dict[str, Any]], bool]


SUCCESS_CONCLUSIONS = {"success", "skipped", "neutral"}
FAILURE_CONCLUSIONS = {"failure", "failed", "timed_out", "cancelled", "action_required", "error"}
PENDING_STATUSES = {"queued", "requested", "waiting", "pending", "in_progress", "in progress"}


def first_nonempty(*values: Any) -> str | None:
    for value in values:
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def is_delegated_request(request: dict[str, Any]) -> bool:
    if request.get("kind") == "feature" and request.get("mergeDelegation"):
        return True
    observation = request.get("lastObservation") or {}
    return request.get("state") == "merge-pending" or str(observation.get("status") or "").startswith("merge-")


def workflow_selector(workflow: dict[str, Any]) -> str | None:
    return first_nonempty(workflow.get("path"), workflow.get("name"), workflow.get("id"))


def run_head_sha(run: dict[str, Any]) -> str | None:
    return first_nonempty(run.get("headSha"), run.get("head_sha"))


def run_id(run: dict[str, Any]) -> int | None:
    value = run.get("databaseId") or run.get("runNumber") or run.get("number")
    return value if isinstance(value, int) else None


def run_url(run: dict[str, Any]) -> str | None:
    return first_nonempty(run.get("url"), run.get("htmlUrl"))


def run_branch(run: dict[str, Any]) -> str | None:
    return first_nonempty(run.get("headBranch"), run.get("branch"))


def run_sort_key(run: dict[str, Any]) -> tuple[str, str, int]:
    updated_at = first_nonempty(run.get("updatedAt"), run.get("updated_at")) or ""
    created_at = first_nonempty(run.get("createdAt"), run.get("created_at")) or ""
    return (str(created_at), str(updated_at), run_id(run) or -1)


def run_terminal_success(run: dict[str, Any]) -> bool:
    status = str(run.get("status") or "").lower()
    conclusion = str(run.get("conclusion") or "").lower()
    return status == "completed" and conclusion in SUCCESS_CONCLUSIONS


def run_terminal_failure(run: dict[str, Any]) -> bool:
    status = str(run.get("status") or "").lower()
    conclusion = str(run.get("conclusion") or "").lower()
    return status == "completed" and conclusion in FAILURE_CONCLUSIONS


def run_pending(run: dict[str, Any]) -> bool:
    status = str(run.get("status") or "").lower()
    return status in PENDING_STATUSES


def request_target_branch(request: dict[str, Any]) -> str | None:
    target_branch = first_nonempty(request.get("targetBranch"))
    if target_branch:
        return target_branch
    target_ref = first_nonempty(request.get("targetRef"))
    if target_ref:
        return target_ref.removeprefix("refs/heads/")
    return None


def history_from_observation(request: dict[str, Any], observation: dict[str, Any], *, run: dict[str, Any] | None = None,
                             run_attempt: int | None = None) -> dict[str, Any]:
    coverage = None
    created = first_nonempty((run or {}).get("createdAt"), (run or {}).get("created_at"))
    if created and run_id(run) == observation.get("runId"):
        try:
            dated = datetime.fromisoformat(created.replace("Z", "+00:00"))
            if dated.tzinfo is not None:
                coverage = {"version": 1, "requiredSha": request["requiredSha"],
                            "requiredChecks": list(request.get("requiredChecks") or []), "createdAt": created}
        except ValueError:
            pass
    return {
        **({"coverage": coverage} if coverage is not None else {}),
        **({"enrollmentIdentity": copy.deepcopy(request["enrollmentIdentity"])} if request.get("enrollmentIdentity") else {}),
        **({"mergeDelegation": copy.deepcopy(request["mergeDelegation"])} if request.get("mergeDelegation") else {}),
        **({"mergeError": observation["error"]} if is_delegated_request(request) and observation.get("error") else {}),
        "runId": observation["runId"],
        "attempt": run_attempt,
        "runUrl": observation["runUrl"],
        "repository": request["repository"],
        "workflow": request["workflow"],
        "branch": observation["branch"],
        "headSha": observation["headSha"],
        "status": observation["status"],
        "conclusion": observation["conclusion"],
        "observedAt": observation["observedAt"],
        "requestIds": [request["requestId"]],
        "epicId": request["epicId"],
        "taskId": request["taskId"],
        "checks": observation["checks"],
    }


def receipt_is_adverse(receipt: dict[str, Any]) -> bool:
    return receipt.get("conclusion") in FAILURE_CONCLUSIONS or required_check_failed(receipt.get("checks") or [])


def uncorroborated_adverse(receipts: list[dict[str, Any]], witnesses: list[dict[str, Any]] = (),
                           context: dict[str, Any] | None = None, runs: list[dict[str, Any]] = (), *,
                         attempt: Callable[[dict[str, Any]], int | None],
                         partial_jobs_match: Callable[[dict[str, Any], list[dict[str, Any]]], bool]) -> list[dict[str, Any]]:
    return [receipt for receipt in receipts if not (
        receipt.get("status") in PENDING_STATUSES
        and not any(run_id(run) == receipt.get("runId") and (attempt(run) or 1) > 1 for run in runs)
        and any(
            other.get("runId") == receipt.get("runId") and other.get("headSha") == receipt.get("headSha")
            and other.get("branch") == receipt.get("branch") and other.get("status") == "completed"
            and other.get("conclusion") in FAILURE_CONCLUSIONS
            and (receipt.get("attempt") is None or attempt(receipt) == attempt(other) is not None)
            and repository_equal(other.get("repository"), receipt.get("repository") or (context or {}).get("repository"))
            and workflow_equal(other.get("workflow"), receipt.get("workflow") or (context or {}).get("workflow"))
            and partial_jobs_match(receipt, other.get("checks") or [])
            for other in [*receipts, *witnesses]))]


def required_check_failed(checks: list[dict[str, Any]]) -> bool:
    return any(str(check.get("conclusion") or "").lower() in FAILURE_CONCLUSIONS for check in checks)


def provider_success_is_newer(failed: dict[str, Any], success: dict[str, Any], *,
                              same_run_precedes: AttemptOrder) -> bool:
    return bool(run_terminal_failure(failed) and run_terminal_success(success)
                and provider_creation_precedes(failed, success, same_run_precedes=same_run_precedes))


def provider_creation_precedes(older_run: dict[str, Any], newer_run: dict[str, Any], *,
                               same_run_precedes: AttemptOrder) -> bool:
    if run_id(older_run) is None or run_id(newer_run) is None:
        return False
    if run_id(older_run) == run_id(newer_run):
        return same_run_precedes(older_run, newer_run)
    return run_created_before(older_run, newer_run)


def replacement_run_identity_matches(request: dict[str, Any], run: dict[str, Any]) -> bool:
    repository = request["repository"]
    expected_url = f"https://github.com/{repository['owner']}/{repository['name']}/actions/runs/"
    return bool(
        request.get("requestId") == deterministic_request_id(request)
        and run_id(run) is not None
        and run.get("event") not in {"pull_request_target"}
        and run_url(run) == expected_url + str(run_id(run))
        and run_branch(run) == request_target_branch(request)
        and (not request["workflow"].get("id") or run.get("workflowDatabaseId") is None
             or str(run["workflowDatabaseId"]) == str(request["workflow"]["id"]))
    )


def pending_replacement_candidate(
    cancelled: dict[str, Any], pending: dict[str, Any],
    pending_checks: list[dict[str, Any]], cancelled_checks: list[dict[str, Any]],
) -> bool:
    if not (run_terminal_failure(cancelled) and str(cancelled.get("conclusion") or "").lower() == "cancelled"):
        return False
    if not run_pending(pending) or required_check_failed(pending_checks):
        return False
    if any(str(check.get("conclusion") or "").lower() in FAILURE_CONCLUSIONS - {"cancelled"} for check in cancelled_checks):
        return False
    if run_id(cancelled) == run_id(pending):
        return False
    return True


def run_created_before(older_run: dict[str, Any], newer_run: dict[str, Any]) -> bool:
    try:
        older = datetime.fromisoformat(str(older_run.get("createdAt") or "").replace("Z", "+00:00"))
        newer = datetime.fromisoformat(str(newer_run.get("createdAt") or "").replace("Z", "+00:00"))
        return older.utcoffset() is not None and newer.utcoffset() is not None and newer > older
    except (ValueError, TypeError):
        return False


PR_URL_RE = re.compile(r"^https://github\.com/([^/]+)/([^/]+)/pull/(\d+)$")
WORKFLOW_KEYS = ("name", "path", "id")


class RecordRefusal(Exception):
    pass


def workflow_name_from_pr(item: dict[str, Any]) -> str | None:
    names = {name for check in check_items(item)
             if (name := first_nonempty(check.get("workflowName"), check.get("workflow")))}
    if len(names) > 1:
        raise RecordRefusal("multiple PR workflow identities require explicit per-workflow enrollment")
    return next(iter(names), None)


def feature_enrollment(active: list[dict[str, Any]], request: dict[str, Any]) -> dict[str, Any]:
    for existing in active:
        if semantic_request_equal(existing, request):
            return existing
    active.append(request)
    return request


def feature_superseded_by_enrollment(feature: dict[str, Any], base_requests: list[dict[str, Any]]) -> bool:
    observation = feature.get("lastObservation") or {}
    if feature.get("state") == "pending" and str(observation.get("status") or "").lower() in PENDING_STATUSES:
        return False
    if feature.get("state") == "failed":
        return False
    return any(feature_superseded_by_base(feature, base) for base in base_requests)


def successful_receipt_candidate(metadata: dict[str, Any], feature: dict[str, Any], history: list[dict[str, Any]]):
    if feature.get("kind") != "feature" or not pr_record_merged(metadata, feature):
        return None
    base_branch = request_base_branch(metadata, feature) or "main"
    previous = feature.get("lastObservation") or {}
    failed_history = [(index, entry) for index, entry in enumerate(history) if isinstance(entry, dict)
                      and feature.get("requestId") in (entry.get("requestIds") or [])
                      and receipt_is_adverse(entry)]
    if receipt_is_adverse(previous) and not any(
        entry.get("runId") == previous.get("runId") and entry.get("headSha") == previous.get("headSha")
        for _, entry in failed_history
    ):
        return None
    return base_branch, failed_history


def successful_feature_receipt(entry: Any, feature: dict[str, Any], base_branch: str) -> bool:
    return (isinstance(entry, dict) and str(entry.get("conclusion") or "").lower() == "success"
            and entry.get("status") == "completed"
            and entry.get("epicId") == feature.get("epicId") and entry.get("taskId") == feature.get("taskId")
            and feature.get("requestId") in (entry.get("requestIds") or [])
            and first_nonempty(entry.get("branch")) == base_branch
            and repository_equal(feature.get("repository"), entry.get("repository"))
            and workflow_equal(feature.get("workflow"), entry.get("workflow")))


def can_order_receipts(failed: dict[str, Any], success: dict[str, Any]) -> bool:
    return (success.get("status") == "completed" and success.get("conclusion") == "success"
            and success.get("runId") is not None and failed.get("runId") is not None)


def success_matches_contract(failed: dict[str, Any], success: dict[str, Any], contracts: set[str], branches: set[str]) -> bool:
    return bool(success.get("headSha")
                and success.get("epicId") == failed.get("epicId") and success.get("taskId") == failed.get("taskId")
                and repository_equal(success.get("repository"), failed.get("repository"))
                and workflow_equal(success.get("workflow"), failed.get("workflow"))
                and contracts & set(success.get("requestIds") or []) and success.get("branch") in branches)


def can_scope_retained_failures(request: dict[str, Any], success: dict[str, Any]) -> bool:
    coverage = success.get("coverage") or {}
    return request.get("kind") == "base" and coverage.get("requiredSha") == request.get("requiredSha")


def unrelated_retained_failure(request: dict[str, Any], failed: dict[str, Any], witness: dict[str, Any] | None,
                               provider: dict[str, Any], *, same_run_precedes: AttemptOrder) -> bool:
    return (failed.get("headSha") != request["requiredSha"] and witness is not None
            and run_terminal_failure(witness) and provider_creation_precedes(provider, witness, same_run_precedes=same_run_precedes))


def task_identity(kanban_path: Path) -> tuple[str, str, str, str]:
    task_dir = kanban_path.parent
    epic_dir = task_dir.parent
    task_id = task_dir.name.split("-", 1)[0]
    epic_id = epic_dir.name.split("-", 1)[0]
    if not re.fullmatch(r"T(?!0000)[0-9]{4}", task_id) or not re.fullmatch(r"E[0-9]{4}", epic_id):
        raise RecordRefusal(f"could not derive epic/task identity from {kanban_path}")
    return epic_id, str(epic_dir), task_id, str(task_dir)


def split_repository(value: str) -> tuple[str, str]:
    parts = value.strip().split("/")
    if len(parts) != 2 or not all(parts):
        raise RecordRefusal("--repository must be owner/name")
    return parts[0], parts[1]


def repository_from_pr_url(url: str | None) -> tuple[str, str]:
    match = PR_URL_RE.fullmatch((url or "").strip())
    if not match:
        raise RecordRefusal(f"PR URL is required to derive repository identity: {url!r}")
    return match.group(1), match.group(2)


def build_request(
    *,
    kanban_path: Path,
    owner: str,
    name: str,
    repo_label: str | None,
    kind: str,
    workflow: dict[str, str | None],
    required_checks: list[str],
    target_branch: str | None,
    target_ref: str,
    required_sha: str,
    pull_request: dict[str, Any] | None,
    registered_at: str,
    state: str = "pending",
) -> dict[str, Any]:
    epic_id, epic_path, task_id, task_path = task_identity(kanban_path)
    if not any(workflow.values()):
        raise RecordRefusal("at least one workflow identity field is required")
    if not required_sha.strip():
        raise RecordRefusal("required SHA is missing; refusing to invent remote-CI coverage identity")
    request = {
        "requestId": "pending",
        "epicId": epic_id,
        "epicPath": epic_path,
        "taskId": task_id,
        "taskPath": task_path,
        "repository": {"label": repo_label, "owner": owner, "name": name},
        "kind": kind,
        "workflow": workflow,
        "requiredChecks": sorted(set(required_checks)),
        "targetBranch": target_branch,
        "targetRef": target_ref,
        "requiredSha": required_sha,
        "pullRequest": pull_request,
        "registeredAt": registered_at,
        "state": state,
        "lastObservation": None,
    }
    request["requestId"] = deterministic_request_id(request)
    return request


def semantic_request_equal(left: dict[str, Any], right: dict[str, Any]) -> bool:
    return bool(all(left.get(key) == right.get(key) for key in
                    ("epicId", "taskId", "kind", "targetRef", "requiredSha"))
                and set(left.get("requiredChecks") or []) == set(right.get("requiredChecks") or [])
                and repository_equal(left.get("repository"), right.get("repository"))
                and workflow_equal(left.get("workflow"), right.get("workflow"))
                and (left.get("pullRequest") == right.get("pullRequest")
                     or pull_request_equal(left.get("pullRequest"), right.get("pullRequest")))
                and request_target_branch(left) == request_target_branch(right))


def check_items(item: dict[str, Any]) -> list[dict[str, Any]]:
    raw = item.get("statusCheckRollup") or item.get("checks") or []
    if isinstance(raw, dict):
        raw = raw.get("nodes", [])
    return [check for check in raw if isinstance(check, dict)] if isinstance(raw, list) else []


def required_checks_from_pr(item: dict[str, Any]) -> list[str]:
    names = []
    for check in check_items(item):
        name = first_nonempty(check.get("name"), check.get("context"), check.get("title"), check.get("workflowName"))
        if name:
            names.append(name)
    return sorted(set(names))


def merge_commit_sha(item: dict[str, Any]) -> str | None:
    merge_commit = item.get("mergeCommit") or item.get("mergeCommitOid")
    if isinstance(merge_commit, dict):
        return first_nonempty(merge_commit.get("oid"), merge_commit.get("commitSha"), merge_commit.get("sha"))
    return first_nonempty(merge_commit)


def pull_request_equal(left: dict[str, Any] | None, right: dict[str, Any] | None) -> bool:
    if not isinstance(left, dict) or not isinstance(right, dict):
        return False
    if any(left.get(key) is not None and right.get(key) is not None and left[key] != right[key]
           for key in ("number", "url")):
        return False
    left_number = left.get("number")
    right_number = right.get("number")
    if left_number is not None and right_number is not None:
        return left_number == right_number
    left_url = first_nonempty(left.get("url"))
    right_url = first_nonempty(right.get("url"))
    return bool(left_url and right_url and left_url == right_url)


def feature_superseded_by_base(feature: dict[str, Any], base: dict[str, Any]) -> bool:
    return bool(
        feature.get("kind") == "feature"
        and base.get("kind") == "base"
        and feature.get("epicId") == base.get("epicId")
        and feature.get("taskId") == base.get("taskId")
        and repository_equal(feature.get("repository"), base.get("repository"))
        and workflow_equal(feature.get("workflow"), base.get("workflow"))
        and pull_request_equal(feature.get("pullRequest"), base.get("pullRequest"))
    )


def matching_pr_record(metadata: dict[str, Any], request: dict[str, Any]) -> dict[str, Any] | None:
    pull_request = request.get("pullRequest")
    repositories = metadata.get("repositories") if isinstance(metadata, dict) else None
    identity = request.get("repository") or {}
    for repository in repositories if isinstance(repositories, list) else []:
        if not isinstance(repository, dict) or repository.get("name") not in {identity.get("name"), identity.get("label")}:
            continue
        requests = repository.get("pullRequests")
        for item in requests if isinstance(requests, list) else []:
            if isinstance(item, dict) and pull_request_equal(pull_request, item):
                return item
    return None


def request_base_branch(metadata: dict[str, Any], request: dict[str, Any]) -> str | None:
    label = (request.get("repository") or {}).get("label") if isinstance(request.get("repository"), dict) else None
    repo_name = (request.get("repository") or {}).get("name") if isinstance(request.get("repository"), dict) else None
    repositories = metadata.get("repositories") if isinstance(metadata, dict) else None
    matching = [row for row in repositories if isinstance(row, dict)
                and row.get("name") in {label, repo_name}] if isinstance(repositories, list) else []
    if len(matching) > 1:
        branch = request.get("targetBranch") if request.get("kind") == "feature" else None
        matching = [row for row in matching if branch and row.get("featureBranch") == branch]
        if len(matching) != 1:
            raise RecordRefusal("ambiguous PR allocation base; reconcile the exact repository/feature branch")
    return first_nonempty(matching[0].get("baseBranch")) if matching else None


def pr_record_merged(metadata: dict[str, Any], request: dict[str, Any]) -> bool:
    item = matching_pr_record(metadata, request)
    state = str(item.get("state") or "").lower() if isinstance(item, dict) else ""
    return "merged" in state


def merge_workflow_identity(left: dict[str, Any], right: dict[str, Any]) -> tuple[dict[str, Any] | None, bool]:
    if any(left.get(key) and right.get(key) and left[key] != right[key] for key in WORKFLOW_KEYS):
        return None, False
    if any(left.get(key) != value for key, value in right.items() if key not in WORKFLOW_KEYS):
        return None, False
    merged = {**right, **left}
    for key in WORKFLOW_KEYS:
        merged[key] = left.get(key) or right.get(key)
    if left == right or any(left.get(key) and left.get(key) == right.get(key) for key in ("path", "id")):
        return merged, False
    return merged, True


def provider_binds_workflow_identity(raw: Any, left: dict[str, Any], right: dict[str, Any]) -> bool:
    workflows = raw.get("workflows") if isinstance(raw, dict) else None
    if (not isinstance(workflows, list) or type(raw.get("total_count")) is not int
            or raw["total_count"] != len(workflows) or len(workflows) > 100):
        return False
    if (any(not isinstance(item, dict) or type(item.get("id")) is not int or item["id"] <= 0
            or any(not isinstance(item.get(key), str) or not item[key].strip() for key in ("name", "path"))
            for item in workflows)
            or len({item["id"] for item in workflows}) != len(workflows)
            or len({item["path"] for item in workflows}) != len(workflows)):
        return False
    def matches(workflow, supplied):
        return (isinstance(workflow, dict) and all(workflow.get(key) is not None for key in WORKFLOW_KEYS)
                and all(not supplied.get(key) or str(workflow[key]) == supplied[key] for key in WORKFLOW_KEYS))
    a = [item for item in workflows if matches(item, left)]
    b = [item for item in workflows if matches(item, right)]
    if len(a) != 1 or len(b) != 1 or a[0] != b[0]:
        return False
    return True


def base_enrollment_candidates(active: list[dict[str, Any]], request: dict[str, Any],
                               canonical_identity: tuple[str, str, str, str] | None) -> Iterator[dict[str, Any]]:
    for existing in active:
        if not all(existing.get(key) == request.get(key) for key in
                   ("epicId", "taskId", "kind", "targetBranch", "targetRef", "requiredSha", "pullRequest")):
            continue
        if any(existing.get(key) != request.get(key) for key in ("epicPath", "taskPath")):
            if (canonical_identity is None or canonical_identity != tuple(request.get(key) for key in
                    ("epicId", "epicPath", "taskId", "taskPath"))
                    or existing.get("requestId") != deterministic_request_id(existing)
                    or request.get("requestId") != deterministic_request_id(request)
                    or not semantic_request_equal(existing, request)):
                continue
        if not repository_equal(existing.get("repository"), request.get("repository")):
            continue
        known = {"requestId", "epicId", "epicPath", "taskId", "taskPath", "repository", "kind", "workflow",
                 "requiredChecks", "targetBranch", "targetRef", "requiredSha", "pullRequest", "registeredAt",
                 "state", "lastObservation", "enrollmentIdentity"}
        if any(key not in known and value != existing.get(key) for key, value in request.items()):
            continue
        if any(key not in {"label", "owner", "name"} and value != existing["repository"].get(key)
               for key, value in request["repository"].items()):
            continue
        yield existing


def merge_base_enrollment(existing: dict[str, Any], request: dict[str, Any], workflow: dict[str, Any]) -> None:
    checks = existing["requiredChecks"]
    if not set(request["requiredChecks"]) <= set(checks):
        checks = sorted(set(checks) | set(request["requiredChecks"]))
    if checks != existing["requiredChecks"] or workflow != existing["workflow"]:
        existing.setdefault("enrollmentIdentity", {"version": 1, **copy.deepcopy({
            key: existing[key] for key in ("repository", "workflow", "requiredChecks")})})
        existing["requiredChecks"] = checks
        existing["workflow"] = workflow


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
