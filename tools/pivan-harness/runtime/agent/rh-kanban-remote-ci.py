#!/usr/bin/env python3
"""Register task-linked asynchronous remote CI requests in an existing Kanban task.

This helper is intentionally narrow: it only updates the optional top-level
remoteCi domain of an already-existing kanban.json, writes only on meaningful
registration changes, and leaves every lifecycle/lane/evidence field untouched.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import fcntl
from functools import wraps
from contextlib import contextmanager, nullcontext
from datetime import datetime
import importlib.util
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

PR_URL_RE = re.compile(r"^https://github\.com/([^/]+)/([^/]+)/pull/(\d+)$")
TIMESTAMP_RE = r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$"
_PROVIDER_CACHE = None
_DETAIL_STORE = None
_OBSERVATION_BUDGET = None
_PROVIDER_ACCOUNT = None
_VALIDATOR_CACHE = None
sys.path.insert(0, str(Path(__file__).resolve().parent))
from remote_ci_details import Budget, DetailStore, ObservationBudgetExceeded, identity as detail_identity
import remote_ci_attempts as attempts
import required_hosted_checks


def workspace_observation(function):
    @wraps(function)
    def wrapped(root, **kwargs):
        global _DETAIL_STORE, _OBSERVATION_BUDGET, _PROVIDER_ACCOUNT
        previous = _DETAIL_STORE, _OBSERVATION_BUDGET, _PROVIDER_ACCOUNT
        _DETAIL_STORE, _OBSERVATION_BUDGET, _PROVIDER_ACCOUNT = DetailStore(root.resolve()), Budget(), None
        try:
            try:
                _DETAIL_STORE.open(create=False)
            except OSError:
                pass
            return function(root, **kwargs)
        finally:
            _DETAIL_STORE.close()
            _DETAIL_STORE, _OBSERVATION_BUDGET, _PROVIDER_ACCOUNT = previous
    return wrapped


def provider_cached(function):
    """One bounded query cache per operation/decision, including a workspace sweep."""
    @wraps(function)
    def wrapped(*args, **kwargs):
        global _PROVIDER_CACHE
        previous = _PROVIDER_CACHE
        if previous is None:
            _PROVIDER_CACHE = {}
        try:
            return function(*args, **kwargs)
        finally:
            _PROVIDER_CACHE = previous
    return wrapped


def load_validator():
    # Packaged implementations are immutable within a process. Keep one selected
    # runtime only; record reads and every validate() call remain fresh.
    global _VALIDATOR_CACHE
    runtime_root = Path(os.environ.get("PIVAN_HARNESS_RUNTIME_ROOT", Path(__file__).resolve().parents[1])).resolve()
    module_path = (runtime_root / "agent" / "rh-kanban-json-validate.py").resolve()
    identity = runtime_root, module_path
    if _VALIDATOR_CACHE is not None and _VALIDATOR_CACHE[0] == identity:
        return _VALIDATOR_CACHE[1]
    _VALIDATOR_CACHE = None
    spec = importlib.util.spec_from_file_location("rh_kanban_json_validate_for_remote_ci", module_path)
    if spec is None or spec.loader is None:
        raise SystemExit(f"could not load validator at {module_path}")
    module = importlib.util.module_from_spec(spec)
    previous = sys.modules.get(spec.name)
    sys.modules[spec.name] = module
    try:
        spec.loader.exec_module(module)
    except BaseException:
        if previous is None:
            sys.modules.pop(spec.name, None)
        else:
            sys.modules[spec.name] = previous
        raise
    _VALIDATOR_CACHE = identity, module
    return module


def resolve_kanban(path: Path) -> Path:
    if path.is_file():
        if path.name != "kanban.json":
            raise SystemExit(f"expected kanban.json or task directory, got {path}")
        return path
    candidate = path / "kanban.json"
    if candidate.is_file():
        return candidate
    raise SystemExit(f"missing existing kanban.json under {path}; remote CI enrollment is Kanban-only")


def task_identity(kanban_path: Path) -> tuple[str, str, str, str]:
    task_dir = kanban_path.parent
    epic_dir = task_dir.parent
    task_id = task_dir.name.split("-", 1)[0]
    epic_id = epic_dir.name.split("-", 1)[0]
    if not re.fullmatch(r"T(?!0000)[0-9]{4}", task_id) or not re.fullmatch(r"E[0-9]{4}", epic_id):
        raise SystemExit(f"could not derive epic/task identity from {kanban_path}")
    return epic_id, str(epic_dir), task_id, str(task_dir)


def split_repository(value: str) -> tuple[str, str]:
    parts = value.strip().split("/")
    if len(parts) != 2 or not all(parts):
        raise SystemExit("--repository must be owner/name")
    return parts[0], parts[1]


def repository_from_pr_url(url: str | None) -> tuple[str, str]:
    match = PR_URL_RE.fullmatch((url or "").strip())
    if not match:
        raise SystemExit(f"PR URL is required to derive repository identity: {url!r}")
    return match.group(1), match.group(2)


def now_iso() -> str:
    completed = subprocess.run(["date", "-u", "+%Y-%m-%dT%H:%M:%SZ"], text=True, stdout=subprocess.PIPE, check=False)
    value = completed.stdout.strip()
    return value or "1970-01-01T00:00:00Z"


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
    digest = hashlib.sha256(json.dumps(stable, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()[:16]
    return f"{payload['epicId']}-{payload['taskId']}-{payload['repository']['owner']}-{payload['repository']['name']}-{payload['kind']}-{digest}"


def normalize_request(args: argparse.Namespace, kanban_path: Path) -> dict[str, Any]:
    epic_id, epic_path, task_id, task_path = task_identity(kanban_path)
    owner, name = split_repository(args.repository)
    return build_request(
        kanban_path=kanban_path,
        owner=owner,
        name=name,
        repo_label=args.repo_label,
        kind=args.kind,
        workflow={"name": args.workflow_name, "path": args.workflow_path, "id": args.workflow_id},
        required_checks=sorted(set(args.required_check or [])),
        target_branch=args.target_branch,
        target_ref=args.target_ref,
        required_sha=args.required_sha,
        pull_request={"number": args.pr_number, "url": args.pr_url}
        if args.pr_number is not None or args.pr_url is not None
        else None,
        registered_at=args.registered_at,
        state=args.state,
    )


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
        raise SystemExit("at least one workflow identity field is required")
    if not required_sha.strip():
        raise SystemExit("required SHA is missing; refusing to invent remote-CI coverage identity")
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


def atomic_write_if_changed(path: Path, original_text: str, metadata: dict[str, Any], *, observation_only: bool = False,
                            expected_identity: tuple[int, int] | None = None) -> bool:
    import task_completion
    # Pin identity before waiting; an old task's observation must not land in a
    # replacement directory. Provider I/O is outside this short critical section.
    identity = path.parent.stat(follow_symlinks=False)
    identity = expected_identity or (identity.st_dev, identity.st_ino)
    with task_completion.kanban_writer(path.parent):
        task_completion.unchanged(path.parent, {}, identity=identity)
        current_bytes = task_completion.read_regular(path)
        current_text = current_bytes.decode("utf-8")
        if current_text != original_text:
            original, current = json.loads(original_text), json.loads(current_text)
            # Only observation commits can carry their remoteCi delta over an
            # exact close. No control/registration writer borrows this exception.
            if (not observation_only or not task_completion.close_delta_only(original, current)
                    or {k: v for k, v in metadata.items() if k != "remoteCi"}
                    != {k: v for k, v in original.items() if k != "remoteCi"}):
                raise SystemExit(f"refusing to overwrite concurrently changed kanban.json: {path}")
            metadata = {**current, "remoteCi": metadata["remoteCi"]}
        rendered = json.dumps(metadata, indent=2, ensure_ascii=False) + "\n"
        task_completion.unchanged(path.parent, {}, identity=identity)
        try:
            return task_completion.replace(path, current_bytes, rendered)
        except ValueError as error:
            raise SystemExit(f"refusing to overwrite concurrently changed kanban.json: {path}") from error


def semantic_request_equal(left: dict[str, Any], right: dict[str, Any]) -> bool:
    """Optional display/workflow detail is not a new obligation; IDs stay immutable."""
    return bool(all(left.get(key) == right.get(key) for key in
                    ("epicId", "taskId", "kind", "targetRef", "requiredSha"))
                and set(left.get("requiredChecks") or []) == set(right.get("requiredChecks") or [])
                and repository_equal(left.get("repository"), right.get("repository"))
                and workflow_equal(left.get("workflow"), right.get("workflow"))
                and (left.get("pullRequest") == right.get("pullRequest")
                     or pull_request_equal(left.get("pullRequest"), right.get("pullRequest")))
                and request_target_branch(left) == request_target_branch(right))


def retired_request_id(request: dict[str, Any], history: list[dict[str, Any]],
                       metadata: dict[str, Any]) -> str | None:
    """Reconstruct the immutable digest; history alone cannot invent a contract.

    The digest binds revision/check scope/PR/ref, which v1 receipts do not store.
    Receipt repository/workflow retain the original optional identity details.
    Missing/changed scopes therefore cannot borrow another retired ID.
    """
    for index, entry in enumerate(history):
        if not isinstance(entry, dict) or entry.get("status") != "completed" or entry.get("conclusion") != "success":
            continue
        if (entry.get("epicId") != request.get("epicId") or entry.get("taskId") != request.get("taskId")
            or not repository_equal(entry.get("repository"), request.get("repository"))):
            continue
        identity = None
        for original in history:
            if (original.get("epicId") != request.get("epicId") or original.get("taskId") != request.get("taskId")
                or not repository_equal(original.get("repository"), request.get("repository"))
                or not workflow_equal(original.get("workflow"), request.get("workflow"))):
                continue
            candidate = {**request, "repository": original["repository"], "workflow": original["workflow"]}
            rid = deterministic_request_id(candidate)
            if rid in (entry.get("requestIds") or []):
                identity = candidate
                identity["requestId"] = rid
                break
        if identity is None or not workflow_equal(identity.get("workflow"), entry.get("workflow")):
            continue
        rid = identity["requestId"]
        if request.get("kind") == "feature" and entry.get("branch") != request_target_branch(request):
            if success_history_supersedes_feature(metadata, identity, history):
                return rid
            continue
        if entry.get("branch") != request_target_branch(request):
            continue
        failures = [(i, item) for i, item in enumerate(history) if rid in (item.get("requestIds") or [])
                    and receipt_is_adverse(item)]
        failures = scoped_retained_failures(request, entry, failures)
        successes = retained_success_witnesses(identity, history[:index])
        if any(i >= index or not history_success_covers_failure(item, entry, {rid},
                   {request_target_branch(request)}, request.get("requiredChecks") or [],
                   witnesses=[item for _, item in failures], successes=successes) for i, item in failures):
            continue
        try:
            if entry.get("headSha") == request.get("requiredSha") and alarm_outcome_passed(
                request, entry, entry.get("checks") or [], [item for _, item in failures], successes=successes
            )[0]:
                return rid
            # Ordered attributed writer receipts already bind inclusion. Re-read
            # provider coverage if there is no adverse receipt to anchor that proof.
            if not failures:
                identity["requestId"] = rid
                action, _, proof = observe_request(identity)
                receipts = proof if isinstance(proof, list) else [proof]
                if action == "success-cleared" and any(isinstance(item, dict) and item.get("runId") == entry.get("runId") for item in receipts):
                    return rid
            elif alarm_outcome_passed(request, entry, entry.get("checks") or [], [item for _, item in failures], successes=successes)[0]:
                return rid
        except (RuntimeError, KeyError, TypeError, ValueError):
            continue  # Unavailable retirement proof conservatively enrolls.
    return None


def upsert_request(kanban_path: Path, request: dict[str, Any]) -> dict[str, Any]:
    with operation_lock(kanban_path):
        return _upsert_request(kanban_path, request)


@provider_cached
def _upsert_request(kanban_path: Path, request: dict[str, Any]) -> dict[str, Any]:
    original_text = kanban_path.read_text()
    metadata = json.loads(original_text)
    load_validator().validate(metadata, profile="active")
    remote_ci = metadata.setdefault("remoteCi", {"activeRequests": [], "runHistory": []})
    if not {"activeRequests", "runHistory"} <= set(remote_ci):
        raise SystemExit("existing remoteCi domain is malformed; run kanban-json-validate for diagnostics")
    active = remote_ci["activeRequests"]
    if not isinstance(active, list):
        raise SystemExit("remoteCi.activeRequests must be an array")
    for existing in active:
        if isinstance(existing, dict) and semantic_request_equal(existing, request):
            # Keep the hashed payload and adverse observation byte-for-byte. Do
            # not enrich immutable identity and accidentally invalidate its ID.
            request = existing
            break
    else:
        retired_id = retired_request_id(request, remote_ci["runHistory"], metadata)
        if retired_id is not None:
            if kanban_path.read_text() != original_text:
                raise SystemExit(f"refusing to overwrite concurrently changed kanban.json: {kanban_path}")
            return {"changed": False, "requestId": retired_id, "kanban": str(kanban_path), "resolved": True}
        active.append(request)
    if request.get("kind") == "base":
        active[:], _ = remove_superseded_feature_requests(metadata, active, remote_ci["runHistory"])
    # Keep active requests stable for deterministic diffs.
    active.sort(key=lambda item: item.get("requestId", "") if isinstance(item, dict) else "")
    validator = load_validator()
    validator.validate(metadata, profile="active")
    with operation_lock(kanban_path, name="remote-ci-control.lock"):
        changed = atomic_write_if_changed(kanban_path, original_text, metadata)
    return {"changed": changed, "requestId": request["requestId"], "kanban": str(kanban_path)}


def register(args: argparse.Namespace) -> int:
    kanban_path = resolve_kanban(args.task)
    request = normalize_request(args, kanban_path)
    print(json.dumps(upsert_request(kanban_path, request), sort_keys=True))
    return 0


def pr_items(path: Path) -> list[dict[str, Any]]:
    raw = json.loads(path.read_text())
    items = raw if isinstance(raw, list) else [raw]
    return [item for item in items if isinstance(item, dict)]


def first_nonempty(*values: Any) -> str | None:
    for value in values:
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def check_items(item: dict[str, Any]) -> list[dict[str, Any]]:
    raw = item.get("statusCheckRollup") or item.get("checks") or []
    if isinstance(raw, dict):
        raw = raw.get("nodes", [])
    return [check for check in raw if isinstance(check, dict)] if isinstance(raw, list) else []


def workflow_from_repo(repo_path: Path | None) -> dict[str, str | None]:
    if repo_path is None:
        return {"name": None, "path": None, "id": None}
    workflow_root = repo_path / ".github" / "workflows"
    if not workflow_root.is_dir():
        return {"name": None, "path": None, "id": None}
    for workflow_path in sorted([*workflow_root.glob("*.yml"), *workflow_root.glob("*.yaml")]):
        name = None
        try:
            for line in workflow_path.read_text(encoding="utf-8").splitlines():
                stripped = line.strip()
                if stripped.startswith("name:"):
                    name = stripped.split(":", 1)[1].strip().strip('"\'') or None
                    break
        except OSError:
            pass
        return {"name": name, "path": str(workflow_path.relative_to(repo_path)), "id": None}
    return {"name": None, "path": None, "id": None}


def workflow_from_pr(item: dict[str, Any], repo_path: Path | None) -> dict[str, str | None]:
    for check in check_items(item):
        workflow_name = first_nonempty(check.get("workflowName"), check.get("workflow"))
        if workflow_name:
            workflow = workflow_from_repo(repo_path)
            workflow["name"] = workflow_name
            return workflow
    return workflow_from_repo(repo_path)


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


def existing_request_contract(
    kanban_path: Path,
    owner: str,
    name: str,
) -> tuple[dict[str, str | None], list[str]] | None:
    metadata = json.loads(kanban_path.read_text())
    remote_ci = metadata.get("remoteCi") if isinstance(metadata, dict) else None
    active = remote_ci.get("activeRequests") if isinstance(remote_ci, dict) else None
    for request in active if isinstance(active, list) else []:
        repository = request.get("repository") if isinstance(request, dict) else None
        workflow = request.get("workflow") if isinstance(request, dict) else None
        if (
            isinstance(repository, dict)
            and repository.get("owner") == owner
            and repository.get("name") == name
            and isinstance(workflow, dict)
            and any(workflow.get(key) for key in ("name", "path", "id"))
        ):
            checks = request.get("requiredChecks")
            return dict(workflow), list(checks) if isinstance(checks, list) else []
    return None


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
    for repository in repositories if isinstance(repositories, list) else []:
        if not isinstance(repository, dict):
            continue
        name = repository.get("name")
        if label and name == label:
            return first_nonempty(repository.get("baseBranch"))
        if repo_name and name == repo_name:
            return first_nonempty(repository.get("baseBranch"))
    return None


def pr_record_merged(metadata: dict[str, Any], request: dict[str, Any]) -> bool:
    item = matching_pr_record(metadata, request)
    state = str(item.get("state") or "").lower() if isinstance(item, dict) else ""
    return "merged" in state


def success_history_supersedes_feature(metadata: dict[str, Any], feature: dict[str, Any], history: list[dict[str, Any]], *,
                                       require_job_coverage: bool = False) -> bool:
    if feature.get("kind") != "feature" or not pr_record_merged(metadata, feature):
        return False
    base_branch = request_base_branch(metadata, feature) or "main"
    previous = feature.get("lastObservation") or {}
    failed_history = [(index, entry) for index, entry in enumerate(history) if isinstance(entry, dict)
                      and feature.get("requestId") in (entry.get("requestIds") or [])
                      and receipt_is_adverse(entry)]
    if receipt_is_adverse(previous) and not any(
        entry.get("runId") == previous.get("runId") and entry.get("headSha") == previous.get("headSha")
        for _, entry in failed_history
    ):
        return False
    for success_index, entry in enumerate(history):
        if not isinstance(entry, dict):
            continue
        if (str(entry.get("conclusion") or "").lower() != "success"
            or entry.get("status") != "completed"
            or entry.get("epicId") != feature.get("epicId") or entry.get("taskId") != feature.get("taskId")
            or feature.get("requestId") not in (entry.get("requestIds") or [])):
            continue
        if first_nonempty(entry.get("branch")) != base_branch:
            continue
        if not repository_equal(feature.get("repository"), entry.get("repository")):
            continue
        if not workflow_equal(feature.get("workflow"), entry.get("workflow")):
            continue
        successes = retained_success_witnesses(feature, history[:success_index])
        decision = effective_checks_passed if require_job_coverage else alarm_outcome_passed
        if not decision(feature, entry, entry.get("checks") or [],
                        [failed for _, failed in failed_history], successes=successes)[0]:
            continue
        if failed_history and not all(index < success_index and history_success_covers_failure(
            failed, entry, {feature["requestId"]}, {base_branch}, feature.get("requiredChecks") or [],
            witnesses=[failed for _, failed in failed_history], successes=successes,
            require_job_coverage=require_job_coverage
        ) for index, failed in failed_history):
            continue
        return True
    return False


def history_success_covers_failure(failed: dict[str, Any], success: dict[str, Any], contracts: set[str],
                                  branches: set[str], checks: list[str], *,
                                  witnesses: list[dict[str, Any]] | None = None,
                                  successes: list[dict[str, Any]] = (), require_job_coverage: bool = False) -> bool:
    """Consume ordered, provider-verified writer receipts; never infer provider order.

    Callers establish an earlier attributed failure and a later success receipt.
    The writer proves revision inclusion and provider creation/attempt order
    before sharing the original requestId; same-run readers rebind exact attempts.
    """
    decision = effective_checks_passed if require_job_coverage else alarm_outcome_passed
    return bool(success.get("status") == "completed" and success.get("conclusion") == "success"
                and success.get("runId") is not None and failed.get("runId") is not None
                and (success.get("runId") != failed.get("runId") or same_run_history_order(failed, success))
                and success.get("headSha")
                and success.get("epicId") == failed.get("epicId") and success.get("taskId") == failed.get("taskId")
                and repository_equal(success.get("repository"), failed.get("repository"))
                and workflow_equal(success.get("workflow"), failed.get("workflow"))
                and contracts & set(success.get("requestIds") or []) and success.get("branch") in branches
                and decision({"repository": success.get("repository"), "workflow": success.get("workflow"),
                                             "requiredChecks": checks, "targetBranch": success.get("branch"),
                                             "kind": "base" if failed.get("branch") == success.get("branch") else "feature",
                                             "requiredSha": failed.get("headSha")}, success,
                                            success.get("checks") or [], witnesses if witnesses is not None else [failed],
                                            successes=successes)[0]
                and not required_check_failed(success.get("checks") or []))


def same_run_history_order(failed: dict[str, Any], success: dict[str, Any]) -> bool:
    """Retained attempts are labels, not authority: rebind both to provider jobs."""
    if attempts.attempt(success) is None:
        return False
    try:
        raw = attempts.provider_run(gh_json, success["repository"], success)
        current = attempts.manifest(raw)
        if not attempts.same_jobs(success.get("checks") or [], attempts.jobs(gh_json, success["repository"], raw)):
            return False
        original = attempts.associate(gh_json, success["repository"], failed, current)
        return attempts.precedes(original, current)
    except (RuntimeError, KeyError, TypeError, ValueError):
        return False


def scoped_retained_failures(request: dict[str, Any], success: dict[str, Any],
                             failures: list[tuple[int, dict[str, Any]]]) -> list[tuple[int, dict[str, Any]]]:
    """Reuse pinned-delivery chronology when consuming writer coverage on restart.

    A later independent main regression stays raw but cannot resurrect a proved
    delivery. Exact provider identity/order is required; append time is not proof.
    """
    coverage = success.get("coverage") or {}
    if request.get("kind") != "base" or coverage.get("requiredSha") != request.get("requiredSha"):
        return failures
    try:
        runs = candidate_runs(request)
        provider = retained_provider_run(request, success, runs)
        if provider is None or not run_terminal_success(provider):
            return failures
        scoped = []
        for index, failed in failures:
            witness = retained_provider_run(request, failed, runs)
            if (failed.get("headSha") != request["requiredSha"] and witness is not None
                and run_terminal_failure(witness) and provider_creation_precedes(provider, witness)):
                continue
            scoped.append((index, failed))
        return scoped
    except (RuntimeError, KeyError, TypeError, ValueError):
        return failures


def retained_contract_passed(metadata: dict[str, Any], request: dict[str, Any], *,
                             require_job_coverage: bool = False) -> bool:
    """Read-only consumer of ordered writer receipts; no enrollment or polling.

    Identity, revision inclusion and provider order were verified by the writer.
    Alarm readers use outcomes. The independent worktree coverage consumer opts
    into its pre-existing per-job proof; alarm settlement cannot waive that gate.
    """
    if request.get("requestId") != deterministic_request_id(request):
        return False
    history = (metadata.get("remoteCi") or {}).get("runHistory") or []
    rid = request["requestId"]
    failures = [(i, item) for i, item in enumerate(history) if rid in (item.get("requestIds") or [])
                and receipt_is_adverse(item)]
    for index, entry in enumerate(history):
        if (rid not in (entry.get("requestIds") or []) or entry.get("epicId") != request.get("epicId")
                or entry.get("taskId") != request.get("taskId")
                or not repository_equal(request.get("repository"), entry.get("repository"))
                or not workflow_equal(request.get("workflow"), entry.get("workflow"))):
            continue
        same_revision = entry.get("headSha") == request.get("requiredSha")
        if entry.get("branch") != request_target_branch(request) or not same_revision:
            if request.get("kind") == "feature" and success_history_supersedes_feature(
                metadata, request, history, require_job_coverage=require_job_coverage
            ):
                return True
            # Included later revisions need the existing explicit writer witness.
            coverage = entry.get("coverage") or {}
            if (entry.get("branch") != request_target_branch(request)
                    or coverage.get("requiredSha") != request.get("requiredSha")):
                continue
        scoped = scoped_retained_failures(request, entry, failures)
        successes = retained_success_witnesses(request, history[:index])
        decision = effective_checks_passed if require_job_coverage else alarm_outcome_passed
        if not decision(request, entry, entry.get("checks") or [], [item for _, item in scoped], successes=successes)[0]:
            continue
        if all(i < index and history_success_covers_failure(item, entry, {rid},
               {entry.get("branch")}, request.get("requiredChecks") or [],
               witnesses=[item for _, item in scoped], successes=successes,
               require_job_coverage=require_job_coverage) for i, item in scoped):
            return True
    return False


def worktree_ci_satisfied(kanban_path: Path, metadata: dict[str, Any], resource: dict[str, Any], head: str) -> bool:
    """Bind positive retained coverage to every recorded PR and this physical HEAD.

    Legacy history lacks full retired contracts. Reconstruct only candidates whose
    immutable digest is actually attributed in retained history; missing evidence
    is unknown, never an empty-enrollment pass. No provider run polling/mutation.
    """
    remote = metadata.get("remoteCi") or {}
    history = remote.get("runHistory") or []
    if not history or any(not retained_contract_passed(metadata, request, require_job_coverage=True)
                          for request in remote.get("activeRequests") or []):
        return False
    prs = resource["metadata"].get("pullRequests") or []
    if not prs:
        return False  # no established no-applicable-CI proof
    for pr in prs:
        owner, name = repository_from_pr_url(pr.get("url"))
        matches = [entry for entry in history if repository_equal(entry.get("repository"), {"owner": owner, "name": name})]
        covered = False
        for entry in matches:
            scopes = [[], sorted({job["name"] for job in entry.get("checks") or []})]
            if entry.get("coverage"):
                scopes.append(entry["coverage"]["requiredChecks"])
            for scope in scopes:
                request = build_request(kanban_path=kanban_path, owner=owner, name=name,
                    repo_label=entry["repository"].get("label"), kind="feature", workflow=entry["workflow"],
                    required_checks=scope, target_branch=resource["branch"], target_ref="refs/heads/" + resource["branch"],
                    required_sha=head, pull_request={"number": pr["number"], "url": pr["url"]},
                    registered_at=entry["observedAt"])
                if retained_contract_passed(metadata, request, require_job_coverage=True):
                    covered = True
                    break
            if covered:
                break
        if not covered:
            return False
    return True


def remove_superseded_feature_requests(
    metadata: dict[str, Any], active: list[Any], history: list[dict[str, Any]] | None = None
) -> tuple[list[Any], int]:
    base_requests = [request for request in active if isinstance(request, dict) and request.get("kind") == "base"]
    filtered: list[Any] = []
    removed = 0
    for request in active:
        if isinstance(request, dict) and request.get("kind") == "feature":
            if history is not None and success_history_supersedes_feature(metadata, request, history):
                removed += 1
                continue
            # Keep the registered contract inspectable while its replacement is
            # pending; base registration alone cannot prove stale feature CI.
            observation = request.get("lastObservation") or {}
            if request.get("state") == "pending" and str(observation.get("status") or "").lower() in PENDING_STATUSES:
                filtered.append(request)
                continue
            if request.get("state") == "failed":
                filtered.append(request)
                continue
            if any(feature_superseded_by_base(request, base) for base in base_requests):
                removed += 1
                continue
        filtered.append(request)
    return filtered, removed


def register_pr_json(args: argparse.Namespace) -> int:
    kanban_path = resolve_kanban(args.task)
    repo_path = Path(args.repo_path).resolve() if args.repo_path else None
    outputs = []
    for item in pr_items(args.pr_json):
        owner, name = repository_from_pr_url(item.get("url"))
        number = item.get("number") if isinstance(item.get("number"), int) else None
        if args.kind == "feature":
            target_branch = first_nonempty(item.get("headRefName"))
            required_sha = first_nonempty(item.get("headRefOid"), item.get("headSha"))
        else:
            target_branch = first_nonempty(item.get("baseRefName"))
            required_sha = merge_commit_sha(item)
        if not target_branch:
            raise SystemExit(f"missing {args.kind} branch in PR metadata for {item.get('url')}")
        workflow = workflow_from_pr(item, repo_path)
        required_checks = required_checks_from_pr(item)
        if not any(workflow.values()):
            existing_contract = existing_request_contract(kanban_path, owner, name)
            if existing_contract is None:
                outputs.append({
                    "changed": False,
                    "kanban": str(kanban_path),
                    "repository": f"{owner}/{name}",
                    "skipped": True,
                    "reason": "workflow identity unavailable and repository is not enrolled",
                })
                continue
            workflow, existing_checks = existing_contract
            if not required_checks:
                required_checks = existing_checks
        request = build_request(
            kanban_path=kanban_path,
            owner=owner,
            name=name,
            repo_label=args.repo_label,
            kind=args.kind,
            workflow=workflow,
            required_checks=required_checks,
            target_branch=target_branch,
            target_ref=f"refs/heads/{target_branch}",
            required_sha=required_sha or "",
            pull_request={"number": number, "url": item.get("url")},
            registered_at=args.registered_at or now_iso(),
            state=args.state,
        )
        outputs.append(upsert_request(kanban_path, request))
    print(json.dumps(outputs if len(outputs) != 1 else outputs[0], sort_keys=True))
    return 0



SUCCESS_CONCLUSIONS = {"success", "skipped", "neutral"}
FAILURE_CONCLUSIONS = {"failure", "failed", "timed_out", "cancelled", "action_required", "error"}
PENDING_STATUSES = {"queued", "requested", "waiting", "pending", "in_progress", "in progress"}


def gh_json(args: list[str]) -> Any:
    key = tuple(args)
    if _PROVIDER_CACHE is not None and key in _PROVIDER_CACHE:
        value = _PROVIDER_CACHE[key]
        if isinstance(value, (RuntimeError, ObservationBudgetExceeded)):
            raise value
        return copy.deepcopy(value)
    try:
        value = _gh_json(args)
    except ObservationBudgetExceeded as exc:
        if exc.cacheable and _PROVIDER_CACHE is not None and len(_PROVIDER_CACHE) < 128:
            _PROVIDER_CACHE[key] = exc
        raise
    except (RuntimeError, subprocess.TimeoutExpired) as exc:
        error = exc if isinstance(exc, RuntimeError) else RuntimeError("provider query timed out within 30-second read ceiling")
        if _PROVIDER_CACHE is not None and len(_PROVIDER_CACHE) < 128:
            _PROVIDER_CACHE[key] = error
        raise error
    if _PROVIDER_CACHE is not None and len(_PROVIDER_CACHE) < 128:
        _PROVIDER_CACHE[key] = copy.deepcopy(value)
    return value


def _gh_json(args: list[str]) -> Any:
    timeout = _OBSERVATION_BUDGET.timeout() if _OBSERVATION_BUDGET else 30
    try:
        return _run_gh_json(args, timeout)
    except subprocess.TimeoutExpired as exc:
        if _OBSERVATION_BUDGET:
            raise ObservationBudgetExceeded(
                f"remote CI observation provider read budget expired at {timeout:g} seconds; retained evidence preserved",
                cacheable=timeout == 30,
            ) from exc
        raise RuntimeError("provider query timed out within 30-second read ceiling") from exc


def _run_gh_json(args: list[str], timeout: float) -> Any:
    completed = subprocess.run(
        ["gh", *args],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"},
        timeout=timeout,
    )
    if completed.returncode != 0:
        raise RuntimeError(completed.stderr.strip() or completed.stdout.strip() or "gh command failed")
    try:
        return json.loads(completed.stdout or "null")
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"failed to parse gh JSON: {exc}") from exc


def gh_command(args: list[str]) -> subprocess.CompletedProcess[str]:
    # Ordinary checked merge changes provider facts; its follow-up must not see
    # the pre-merge DTO cached during this operation.
    if _PROVIDER_CACHE is not None:
        _PROVIDER_CACHE.clear()
    return subprocess.run(
        ["gh", *args],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"},
    )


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
    # A late cancellation update must not make an older run the replacement.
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


def relevant_checks(repository: dict[str, Any], run: dict[str, Any], required_checks: list[str]) -> list[dict[str, Any]]:
    rid = run_id(run)
    if rid is None:
        return []
    # Reruns use exact metadata and complete attempt jobs, never a mutable latest
    # summary paired with another attempt's jobs. No wire field is introduced.
    attempt_raw = None
    if (attempts.attempt(run) or 1) > 1 or run.get("event") == "pull_request":
        # Same-repository PR identity is not present in the run-list projection.
        # Bind its raw head_repository before treating that outcome as recovery.
        attempt_raw = attempts.provider_run(gh_json, repository, run)
        run.update(attempts.manifest(attempt_raw))
    key = detail_identity(repository, run, required_checks) if _DETAIL_STORE else None
    if key is not None and attempt_raw is not None:
        key = ["attempt-jobs-v1", *key]  # Old CLI-only cache entries are not complete attempt proof.
    if key is not None:
        global _PROVIDER_ACCOUNT
        if _PROVIDER_ACCOUNT is None:
            try:
                account = gh_json(["api", "user"])
                _PROVIDER_ACCOUNT = account.get("id") if isinstance(account, dict) and type(account.get("id")) is int and account["id"] > 0 else False
            except RuntimeError:
                _PROVIDER_ACCOUNT = False
        if _PROVIDER_ACCOUNT is not False:
            key = [os.environ.get("GH_HOST", "github.com"), _PROVIDER_ACCOUNT, *key]
            try:
                _DETAIL_STORE.open()
                cached = _DETAIL_STORE.get(key)
            except OSError:
                cached = None
            if cached is not None:
                return cached
        else:
            key = None
    args = ["run", "view", str(rid), "--repo", f"{repository['owner']}/{repository['name']}", "--json", "jobs"]
    # Pin the manifest's attempt on cacheable detail reads, so a rerun between
    # manifest and detail cannot store new-attempt jobs under the old identity.
    if detail_identity(repository, run, required_checks) is not None:
        args.extend(["--attempt", str(run["attempt"])])
    if attempt_raw is not None:
        normalized = attempts.jobs(gh_json, repository, attempt_raw)
        if run_terminal_success(run) and not normalized:
            raise RuntimeError("rerun CI proof unavailable: missing provider attempt jobs")
        if key is not None and _DETAIL_STORE.fd is not None:
            _DETAIL_STORE.put(key, normalized)
        return normalized
    data = gh_json(args)
    jobs = data.get("jobs") if isinstance(data, dict) else None
    if not isinstance(jobs, list) or (run_terminal_success(run) and not jobs):
        raise RuntimeError("incremental CI proof unavailable: missing provider job data")
    normalized = []
    for job in jobs:
        if not isinstance(job, dict) or not first_nonempty(job.get("name")) or not first_nonempty(job.get("status")):
            raise RuntimeError("incremental CI proof unavailable: incomplete provider job data")
        name = first_nonempty(job.get("name")) or "Unnamed job"
        # Preserve the whole raw job topology. Empty/pre-enumeration scopes and
        # observed failed jobs must not disappear behind the enrolled name list.
        normalized.append({
            "name": name,
            "status": first_nonempty(job.get("status")),
            "conclusion": first_nonempty(job.get("conclusion")),
            "detailsUrl": first_nonempty(job.get("url"), job.get("htmlUrl")),
        })
    if key is not None and _DETAIL_STORE.fd is not None:
        _DETAIL_STORE.put(key, normalized)
    return normalized


def required_checks_passed(
    checks: list[dict[str, Any]],
    required_checks: list[str],
    run: dict[str, Any],
    *,
    allow_missing_required_checks: bool = False,
) -> bool:
    if not run_terminal_success(run):
        return False
    if not required_checks:
        return True
    required = set(required_checks)
    seen: set[str] = set()
    for check in checks:
        name = str(check.get("name") or "")
        if name not in required:
            continue
        seen.add(name)
        conclusion = str(check.get("conclusion") or "").lower()
        status = str(check.get("status") or "").lower()
        if conclusion not in SUCCESS_CONCLUSIONS:
            return False
        if status in PENDING_STATUSES:
            return False
    if allow_missing_required_checks:
        return True
    return seen == required


def unchanged_check_inputs(repository: dict[str, Any], before: str, after: str, name: str) -> bool:
    module_path = Path(__file__).with_name("incremental_ci_coverage.py")
    spec = importlib.util.spec_from_file_location("pivan_incremental_ci_coverage", module_path)
    if spec is None or spec.loader is None:
        raise RuntimeError("incremental CI proof unavailable: packaged mapping missing")
    module = sys.modules.get(spec.name)
    if module is None:
        module = importlib.util.module_from_spec(spec)
        try:
            spec.loader.exec_module(module)
        except OSError as exc:
            raise RuntimeError("incremental CI proof unavailable: packaged mapping missing") from exc
        sys.modules[spec.name] = module
    return module.unchanged_inputs(gh_json, repository, before, after, name)


def inherited_check_applies(request: dict[str, Any], witness: dict[str, Any], success: dict[str, Any],
                            failures: list[dict[str, Any]], name: str) -> bool:
    """An actual intermediate job, positively bound to order, inputs and inclusion.

    Aggregate failure does not erase other actual passing jobs. Conversely, an
    earlier pass cannot replace a later failure of this check. Reuse schema-v1
    raw receipts; provider creation/attempt facts are reread, never invented.
    """
    import incremental_ci_coverage

    if (run_branch(witness) != run_branch(success)
        or (request.get("kind") == "base" and run_branch(witness) != request_target_branch(request))):
        return False
    if not unchanged_check_inputs(request["repository"], run_head_sha(witness), run_head_sha(success), name):
        return False  # Cheap refusal before exact provider identity/job reads.

    def provider(entry):
        normalized = {**entry, "runId": entry.get("runId") or run_id(entry),
                      "headSha": run_head_sha(entry), "branch": run_branch(entry)}
        raw = incremental_ci_coverage.supported_push_witness(gh_json, request["repository"], normalized)
        workflow = request.get("workflow") or {}
        if (any(workflow.get(key) and raw.get(field) != workflow[key]
                for key, field in (("name", "name"), ("path", "path")))
            or (workflow.get("id") and str(raw.get("workflow_id")) != str(workflow["id"]))):
            raise RuntimeError("incremental CI proof unavailable: witness workflow identity mismatch")
        if attempts.attempt(entry) is not None:
            return attempts.manifest(raw)
        return {"databaseId": raw["id"], "createdAt": raw["created_at"], "headSha": raw["head_sha"]}

    source, target = provider(witness), provider(success)
    if not provider_creation_precedes(source, target):
        return False
    relevant_failures = [entry for entry in failures
                         if (entry.get("conclusion") == "cancelled" and not entry.get("checks"))
                         or any(job.get("name") == name and job.get("conclusion") in FAILURE_CONCLUSIONS
                                for job in entry.get("checks") or [])]
    if not all(provider_creation_precedes(provider(failed), source) for failed in relevant_failures):
        return False
    prefix = f"repos/{request['repository']['owner']}/{request['repository']['name']}"
    if attempts.attempt(witness) is not None:
        raw_run = attempts.provider_run(gh_json, request["repository"], witness)
        jobs = attempts.jobs(gh_json, request["repository"], raw_run)
        raw = {"total_count": len(jobs)}
    else:
        raw = gh_json(["api", f"{prefix}/actions/runs/{source['databaseId']}/jobs?per_page=100"])
        jobs = raw.get("jobs") if isinstance(raw, dict) else None
    if (not isinstance(jobs, list) or type(raw.get("total_count")) is not int
        or raw["total_count"] != len(jobs) or any(not isinstance(job, dict) for job in jobs)):
        raise RuntimeError("incremental CI proof unavailable: incomplete witness provider jobs")
    groups = [{label for label, owner in incremental_ci_coverage.DOMAINS.items() if owner == domain}
              for domain in ("node_ci", "rust_ci")]
    executed = 0
    for group in groups:
        children = [job for job in jobs if job.get("name") in group]
        if children:
            if (len(children) != len(group) or {job.get("name") for job in children} != group
                or any(job.get("status") != "completed" for job in children)):
                raise RuntimeError("incremental CI proof unavailable: incomplete/ambiguous witness matrix children")
            executed += 1
    placeholders = [job for job in jobs if job.get("name") == "matrix.name"]
    if (len(placeholders) != len(groups) - executed
        or any(job.get("status") != "completed" or job.get("conclusion") != "skipped" for job in placeholders)):
        raise RuntimeError("incremental CI proof unavailable: unsupported witness matrix placeholder topology")
    actual = [job for job in jobs if job.get("name") == name]
    retained = [job for job in witness.get("checks") or [] if job.get("name") == name]
    return bool(len(actual) == len(retained) == 1
                and actual[0].get("status") == retained[0].get("status") == "completed"
                and actual[0].get("conclusion") == retained[0].get("conclusion") == "success"
                and base_sha_covered(request["repository"], request["requiredSha"], source["headSha"])
                and base_sha_covered(request["repository"], source["headSha"], target["headSha"]))


def retained_success_witnesses(request: dict[str, Any], history: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [entry for entry in history if request.get("requestId") in (entry.get("requestIds") or [])
            and entry.get("epicId") == request.get("epicId") and entry.get("taskId") == request.get("taskId")
            and repository_equal(entry.get("repository"), request.get("repository"))
            and workflow_equal(entry.get("workflow"), request.get("workflow"))
            and entry.get("status") == "completed" and entry.get("conclusion") == "success"]


def unaffected_check_coverage(request: dict[str, Any], success: dict[str, Any], actual: dict[str, Any],
                              name: str, prior: list[dict[str, Any]]) -> tuple[bool, str | None]:
    """Keep the existing cheap unaffected-input/conditional proof before composition."""
    if not prior and name not in {"Scaffold ownership", "Harness tooling (Linux)", "Release-note fragments"}:
        return False, f"incremental CI unresolved: missing prior success/input proof for {name}"
    witnesses = prior or [{"headSha": request.get("requiredSha")}]
    try:
        unchanged = all(unchanged_check_inputs(request["repository"], witness.get("headSha"),
                                              success.get("headSha") or run_head_sha(success), name) for witness in witnesses)
        if not unchanged and actual.get("conclusion") == "skipped":
            import incremental_ci_coverage
            unchanged = incremental_ci_coverage.classified_skip_applies(gh_json, request["repository"], success, success.get("checks") or [], name)
        return (True, None) if unchanged else (False, f"incremental CI unresolved: missing unchanged-input/applicability proof for {name}")
    except (RuntimeError, KeyError, TypeError, ValueError) as exc:
        return False, str(exc)


@provider_cached
def alarm_outcome_passed(request: dict[str, Any], success: dict[str, Any], checks: list[dict[str, Any]],
                         failures: list[dict[str, Any]], *, successes: list[dict[str, Any]] = (),
                         used_witnesses: list[dict[str, Any]] | None = None) -> tuple[bool, str | None]:
    """Historical alarm settlement, not per-job coverage or current-check admission.

    Callers bind repository/workflow/revision and provider run/attempt chronology
    before writing or consuming an attributed receipt. Old job inventories and
    input trees are history, not obligations for a later successful workflow.
    Keep raw skipped jobs and adverse receipts; never manufacture passing jobs.
    """
    if success.get("status") != "completed" or success.get("conclusion") != "success":
        return False, "CI alarm unresolved: replacement workflow is not completed success"
    if not checks or any(not job.get("name") or job.get("status") != "completed"
                         or job.get("conclusion") not in {"success", "skipped", "neutral"} for job in checks):
        return False, "CI alarm proof unavailable: incomplete or contradictory successful workflow jobs"
    # Empty adverse receipts cannot identify their original attempt from jobs.
    # Preserve the existing exact startup/provider completeness proof, without
    # requiring old job names or input equivalence in the successful workflow.
    empty_failures = [failure for failure in failures
                      if failure.get("conclusion") == "failure" and not failure.get("checks")]
    if empty_failures:
        try:
            raw = attempts.single_workflow_run(gh_json, request["repository"], success, request["workflow"])
            if not attempts.same_jobs(checks, attempts.jobs(gh_json, request["repository"], raw)):
                return False, "CI alarm proof unavailable: successful provider jobs differ"
            for failure in empty_failures:
                original = attempts.single_workflow_run(gh_json, request["repository"], failure, request["workflow"])
                if (attempts.jobs(gh_json, request["repository"], original)
                    or not provider_success_is_newer(attempts.manifest(original), attempts.manifest(raw))):
                    return False, "CI alarm proof unavailable: original zero-job identity/order not proven"
        except (RuntimeError, KeyError, TypeError, ValueError) as exc:
            return False, str(exc)
    return True, None


@provider_cached
def effective_checks_passed(request: dict[str, Any], success: dict[str, Any], checks: list[dict[str, Any]],
                            failures: list[dict[str, Any]], *, successes: list[dict[str, Any]] = (),
                            used_witnesses: list[dict[str, Any]] | None = None) -> tuple[bool, str | None]:
    """Actual pass, inherited pass or proven conditional N/A; never synthetic jobs."""
    if success.get("status") != "completed" or success.get("conclusion") != "success" or required_check_failed(checks):
        return False, "incremental CI unresolved: actual failed or incomplete replacement run"
    if not checks or any(job.get("status") != "completed" for job in checks):
        return False, "incremental CI proof unavailable: incomplete provider job data"
    startup_failures = [failure for failure in failures
                        if failure.get("conclusion") == "failure" and not failure.get("checks")]
    if startup_failures:
        try:
            # No executable original topology exists to inherit: require actual
            # complete successful replacement jobs and every enrolled obligation.
            raw = attempts.single_workflow_run(gh_json, request["repository"], success, request["workflow"])
            actual = attempts.jobs(gh_json, request["repository"], raw)
            if (not attempts.same_jobs(checks, actual)
                or any(job["conclusion"] != "success" for job in actual)
                or not set(request.get("requiredChecks") or []) <= {job["name"] for job in actual}):
                return False, "startup CI unresolved: complete actual successful job coverage required"
            for failure in startup_failures:
                original = attempts.single_workflow_run(gh_json, request["repository"], failure, request["workflow"])
                if (attempts.jobs(gh_json, request["repository"], original)
                    or not provider_success_is_newer(attempts.manifest(original), attempts.manifest(raw))):
                    return False, "startup CI unresolved: complete zero jobs and distinct newer success required"
        except (RuntimeError, KeyError, TypeError, ValueError) as exc:
            return False, str(exc)
    required = set(request.get("requiredChecks") or []) or {job.get("name") for job in checks}
    failed_names = {job.get("name") for failure in failures for job in failure.get("checks") or []
                    if job.get("conclusion") in FAILURE_CONCLUSIONS - {"cancelled"}}
    cancelled_names = {job.get("name") for failure in failures for job in failure.get("checks") or []
                       if job.get("conclusion") == "cancelled"}
    # Identity-proven pre-enumeration cancellations still owe the whole contract.
    if any(failure.get("conclusion") == "cancelled" and not failure.get("checks") for failure in failures):
        cancelled_names |= required
    required |= failed_names | cancelled_names
    if "matrix.name" in required:
        try:
            import incremental_ci_coverage
            matrix_checks = incremental_ci_coverage.matrix_obligation_checks(
                gh_json, request, success, checks, "matrix.name" in failed_names | cancelled_names,
                witnesses=[*failures, *successes])
            required = (required - {"matrix.name"}) | matrix_checks
            if "matrix.name" in failed_names | cancelled_names:
                failed_names = (failed_names - {"matrix.name"}) | matrix_checks
        except (RuntimeError, KeyError, TypeError, ValueError) as exc:
            return False, str(exc)
    by_name = {job.get("name"): job for job in checks}
    if any(sum(job.get("name") == name for job in checks) > 1 for name in required):
        return False, "incremental CI proof unavailable: ambiguous duplicate executable job"
    for name in sorted(required, key=str):
        actual = by_name.get(name) or {}
        if actual.get("status") == "completed" and actual.get("conclusion") == "success":
            continue
        cancellation_error = None
        if name in cancelled_names and name not in failed_names:
            originals = [failure for failure in failures
                         if any(job.get("name") == name and job.get("conclusion") == "cancelled"
                                for job in failure.get("checks") or [])
                         or (failure.get("conclusion") == "cancelled" and not failure.get("checks"))]
            try:
                import incremental_ci_coverage
                if (actual.get("conclusion") == "skipped"
                    and incremental_ci_coverage.classified_skip_applies(gh_json, request["repository"], success, checks, name)
                    and all(incremental_ci_coverage.cancelled_check_not_applicable(
                        gh_json, request["repository"], original, failures, name) for original in originals)):
                    continue
            except (RuntimeError, KeyError, TypeError, ValueError) as exc:
                cancellation_error = str(exc)
        if actual and (actual.get("status") != "completed" or actual.get("conclusion") != "skipped"):
            return False, f"incremental CI unresolved: nonpassing required job {name}"
        prior = [entry for entry in [*failures, *successes] if any(
            job.get("name") == name and job.get("status") == "completed" and job.get("conclusion") == "success"
            for job in entry.get("checks") or [])]
        legacy_reason = None
        if name not in failed_names | cancelled_names:
            covered, legacy_reason = unaffected_check_coverage(request, {**success, "checks": checks}, actual, name,
                                                              [witness for witness in prior if witness not in successes])
            if covered:
                continue
        # New composition uses exact provider proof even when the source run
        # failed another job. Select one valid witness, not equality with every
        # obsolete passing input. Missing proofs never become a green exemption.
        inherited = False
        proof_error = None
        for witness in prior:
            if name not in failed_names | cancelled_names and witness not in successes:
                continue  # Preserve existing unaffected inheritance query bounds.
            try:
                if inherited_check_applies(request, witness, success, failures, name):
                    inherited = True
                    if used_witnesses is not None and witness not in used_witnesses:
                        used_witnesses.append(witness)
                    break
            except (RuntimeError, KeyError, TypeError, ValueError) as exc:
                proof_error = str(exc)
        if inherited:
            continue
        if name in failed_names:
            return False, (f"incremental CI unresolved: missing actual failing-job replacement for {name}"
                           + (f"; {proof_error}" if proof_error else ""))
        if name in cancelled_names:
            return False, cancellation_error or f"incremental CI unresolved: missing original/replacement cancellation applicability for {name}"
        return False, legacy_reason + (f"; {proof_error}" if proof_error else "")
    return True, None


def base_sha_covered(repository: dict[str, Any], required_sha: str, head_sha: str) -> bool:
    if required_sha == head_sha:
        return True
    data = gh_json([
        "api",
        f"repos/{repository['owner']}/{repository['name']}/compare/{required_sha}...{head_sha}",
    ])
    status = str(data.get("status") or "").lower() if isinstance(data, dict) else ""
    return status in {"ahead", "identical"}


def request_target_branch(request: dict[str, Any]) -> str | None:
    target_branch = first_nonempty(request.get("targetBranch"))
    if target_branch:
        return target_branch
    target_ref = first_nonempty(request.get("targetRef"))
    if target_ref:
        return target_ref.rsplit("/", 1)[-1]
    return None


def feature_run_covers_required(request: dict[str, Any], run: dict[str, Any], head_sha: str | None) -> bool:
    required_sha = request["requiredSha"]
    if head_sha == required_sha:
        return True
    if not head_sha or not (run_terminal_success(run) or run_pending(run) or run_terminal_failure(run)):
        return False
    target_branch = request_target_branch(request)
    branch = run_branch(run)
    if not target_branch or branch != target_branch:
        return False
    return base_sha_covered(request["repository"], required_sha, head_sha)


def observation_from_run(request: dict[str, Any], run: dict[str, Any], checks: list[dict[str, Any]], error: str | None = None) -> dict[str, Any]:
    return {
        "runId": run_id(run),
        "runUrl": run_url(run),
        "branch": run_branch(run),
        "headSha": run_head_sha(run),
        "status": first_nonempty(run.get("status")),
        "conclusion": first_nonempty(run.get("conclusion")),
        "observedAt": now_iso(),
        "error": error,
        "checks": checks,
    }


def history_from_observation(request: dict[str, Any], observation: dict[str, Any], *, run: dict[str, Any] | None = None) -> dict[str, Any]:
    coverage = None
    created = first_nonempty((run or {}).get("createdAt"), (run or {}).get("created_at"))
    if created and run_id(run) == observation.get("runId"):
        try:
            dated = datetime.fromisoformat(created.replace("Z", "+00:00"))
            if dated.tzinfo is not None:
                # Existing schema-v1 witness preserves original check scope after
                # retirement. Observation time is never provider creation order.
                coverage = {"version": 1, "requiredSha": request["requiredSha"],
                            "requiredChecks": list(request.get("requiredChecks") or []), "createdAt": created}
        except ValueError:
            pass  # Missing/malformed provider age remains unproven legacy history.
    return {
        **({"coverage": coverage} if coverage is not None else {}),
        **({"mergeDelegation": copy.deepcopy(request["mergeDelegation"])} if request.get("mergeDelegation") else {}),
        **({"mergeError": observation["error"]} if is_delegated_request(request) and observation.get("error") else {}),
        "runId": observation["runId"],
        "attempt": attempts.attempt(run or {}),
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


# Only these Kanban subobjects participate in lossless observation updates.
# Absent optional known fields (especially coverage) must never be backfilled
# from a previous receipt; that could invent a cleanup/merge witness.
REMOTE_CI_KNOWN_KEYS = {
    "history": {"runId", "attempt", "runUrl", "repository", "workflow", "branch", "headSha", "status", "conclusion", "observedAt", "requestIds", "epicId", "taskId", "checks", "coverage", "mergeDelegation", "mergeError"},
    "observation": {"runId", "runUrl", "branch", "headSha", "status", "conclusion", "observedAt", "error", "checks"},
    "repository": {"label", "owner", "name"},
    "workflow": {"name", "path", "id"},
    "check": {"name", "status", "conclusion", "detailsUrl"},
    "coverage": {"version", "requiredSha", "createdAt", "requiredChecks", "merge"},
    "merge": {"featureRequestId", "featureSha", "featureBranch", "mergeSha", "prUrl"},
    "delegation": {"version", "generation", "headSha", "baseBranch", "state", "executionStartedAt", "history"},
    "event": {"generation", "action", "origin", "messageId", "at"},
}


def retain_remote_ci_extensions(original: dict[str, Any], updated: dict[str, Any], kind: str) -> dict[str, Any]:
    result = {**{key: value for key, value in original.items() if key not in REMOTE_CI_KNOWN_KEYS[kind]}, **updated}
    children = {
        "history": {"repository": ("repository", ("owner", "name")), "workflow": ("workflow", ("name", "path", "id")),
                    "coverage": ("coverage", ("version", "requiredSha")), "mergeDelegation": ("delegation", ("version", "headSha", "baseBranch"))},
        "coverage": {"merge": ("merge", ("featureRequestId", "featureSha", "mergeSha"))},
    }
    for key, (child_kind, identity) in children.get(kind, {}).items():
        before, after = original.get(key), updated.get(key)
        if isinstance(before, dict) and isinstance(after, dict) and all(before.get(field) == after.get(field) for field in identity):
            result[key] = retain_remote_ci_extensions(before, after, child_kind)
    arrays = {"history": ("checks", "check", "name"), "observation": ("checks", "check", "name"),
              "delegation": ("history", "event", "generation")}
    if kind in arrays:
        key, child_kind, identity = arrays[kind]
        before = {item[identity]: item for item in original.get(key, [])}
        result[key] = [retain_remote_ci_extensions(before[item[identity]], item, child_kind)
                       if item[identity] in before else item for item in updated.get(key, [])]
    return result


def dedupe_history(history: list[dict[str, Any]], entry: dict[str, Any], cap: int = 20) -> list[dict[str, Any]]:
    key = (entry.get("runId"), entry.get("attempt"), tuple(entry.get("requestIds") or []), entry.get("conclusion"), entry.get("status"),
           (entry.get("mergeDelegation") or {}).get("generation"), entry.get("mergeError"))
    retained = []
    for item in history:
        item_key = (item.get("runId"), item.get("attempt"), tuple(item.get("requestIds") or []), item.get("conclusion"), item.get("status"),
                    (item.get("mergeDelegation") or {}).get("generation"), item.get("mergeError"))
        if item_key == key:
            entry = retain_remote_ci_extensions(item, entry, "history")
            original = {k: v for k, v in item.items() if k != "observedAt"}
            observed = {k: v for k, v in entry.items() if k != "observedAt"}
            if original == observed or ("coverage" not in original and original == {k: v for k, v in observed.items() if k != "coverage"}):
                # Never retrofit an unchanged legacy raw receipt just to add a
                # cleanup witness. New observations carry scope at first append.
                return history
        if item_key != key:
            retained.append(item)
    retained.append(entry)
    if len(retained) <= cap:
        return retained
    failures = [item for item in retained if str(item.get("conclusion") or "").lower() in FAILURE_CONCLUSIONS]
    successes = [item for item in retained if str(item.get("conclusion") or "").lower() in SUCCESS_CONCLUSIONS]
    keep = []
    if failures:
        keep.append(failures[-1])
    if successes:
        keep.append(successes[-1])
    for item in retained:
        if item not in keep:
            keep.append(item)
    return keep[-cap:]


def candidate_runs(request: dict[str, Any]) -> list[dict[str, Any]]:
    workflow = workflow_selector(request["workflow"])
    if not workflow:
        raise RuntimeError("remote CI request has no workflow identity")
    args = [
        "run",
        "list",
        "--repo", f"{request['repository']['owner']}/{request['repository']['name']}",
        "--workflow", workflow,
        "--branch", request["targetBranch"] or request["targetRef"].rsplit("/", 1)[-1],
        "--limit", "20",
        "--json", "databaseId,url,headSha,headBranch,status,conclusion,workflowName,name,displayTitle,createdAt,updatedAt,attempt,workflowDatabaseId,event",
    ]
    data = gh_json(args)
    return sorted(data, key=run_sort_key, reverse=True) if isinstance(data, list) else []


@provider_cached
def retained_provider_run(request: dict[str, Any], receipt: dict[str, Any], runs: list[dict[str, Any]],
                          *, explain: bool = False) -> dict[str, Any] | None:
    """Bounded exact lookup, not archival search or trust in a retained ID alone."""
    matches = [run for run in runs if run_id(run) == receipt.get("runId")]
    if receipt.get("conclusion") == "failure" and not receipt.get("checks"):
        try:
            raw = attempts.single_workflow_run(gh_json, request["repository"], receipt, request["workflow"])
            provider = attempts.manifest(raw)
            if (replacement_run_matches_request(request, provider)
                and not attempts.jobs(gh_json, request["repository"], raw)):
                return provider
        except (RuntimeError, KeyError, TypeError, ValueError):
            return None
    # Explicit retained attempts (or a legacy receipt contradicted by a rerun)
    # need bounded exact association, not the latest manifest's conclusion.
    partial = receipt.get("status") in PENDING_STATUSES and required_check_failed(receipt.get("checks") or [])
    if partial or attempts.attempt(receipt) is not None or (len(matches) == 1 and (attempts.attempt(matches[0]) or 1) > 1):
        try:
            identity = {**receipt, "status": None, "conclusion": None, "attempt": None} if partial else receipt
            current = matches[0] if len(matches) == 1 else attempts.manifest(
                attempts.provider_run(gh_json, request["repository"], identity))
            return attempts.associate(gh_json, request["repository"], {**receipt, "workflow": request["workflow"]}, current)
        except (RuntimeError, KeyError, TypeError, ValueError) as exc:
            if explain:
                raise RuntimeError(f"original provider run/attempt association refused: {exc}") from exc
            return None
    if not matches:
        rid = receipt.get("runId")
        if not isinstance(rid, int):
            return None
        repository = request["repository"]
        try:
            raw = gh_json(["api", f"repos/{repository['owner']}/{repository['name']}/actions/runs/{rid}"])
        except RuntimeError:
            return None  # A genuinely unavailable exact witness remains conservative.
        # Schema1 cannot attest an earlier retry attempt. A contradictory current
        # attempt or identity is never repaired by a green aggregate badge.
        if (not isinstance(raw, dict) or raw.get("id") != rid or raw.get("run_attempt") != 1
            or (raw.get("repository") or {}).get("full_name") != f"{repository['owner']}/{repository['name']}"
            or not attempts.supported_event(repository, raw)
            or (request["workflow"].get("path") and raw.get("path") != request["workflow"]["path"])
            or (request["workflow"].get("id") and str(raw.get("workflow_id")) != str(request["workflow"]["id"]))):
            return None
        matches = [{"databaseId": raw["id"], "url": raw.get("html_url"), "headSha": raw.get("head_sha"),
                    "headBranch": raw.get("head_branch"), "workflowName": raw.get("name"),
                    "status": raw.get("status"), "conclusion": raw.get("conclusion"),
                    "createdAt": raw.get("created_at"), "updatedAt": raw.get("updated_at")}]
    if len(matches) != 1:
        return None
    run = matches[0]
    if (not replacement_run_matches_request(request, run)
        or run_head_sha(run) != receipt.get("headSha") or run_branch(run) != receipt.get("branch")
        or run.get("status") != receipt.get("status") or run.get("conclusion") != receipt.get("conclusion")
        or run_url(run) != receipt.get("runUrl")):
        return None
    return run


def replacement_run_matches_request(request: dict[str, Any], run: dict[str, Any]) -> bool:
    """The provider query is repo/workflow scoped; also reject contradictory payloads."""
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
        and workflow_run_name_matches(request, run)
    )


def workflow_run_name_matches(request: dict[str, Any], run: dict[str, Any]) -> bool:
    workflow = request["workflow"]
    if not workflow.get("name") or run.get("workflowName") == workflow["name"]:
        return True
    if (run.get("workflowName") != workflow.get("path") or not run_terminal_failure(run)
        or run.get("conclusion") != "failure"):
        return False
    try:
        raw = attempts.single_workflow_run(gh_json, request["repository"], run, workflow)
        return attempts.jobs(gh_json, request["repository"], raw) == []
    except (RuntimeError, KeyError, TypeError, ValueError):
        return False


def receipt_is_adverse(receipt: dict[str, Any]) -> bool:
    return receipt.get("conclusion") in FAILURE_CONCLUSIONS or required_check_failed(receipt.get("checks") or [])


def uncorroborated_adverse(receipts: list[dict[str, Any]], witnesses: list[dict[str, Any]] = (),
                           context: dict[str, Any] | None = None, runs: list[dict[str, Any]] = ()) -> list[dict[str, Any]]:
    """Use a consistent retained terminal receipt as the proof candidate, not a duplicate snapshot."""
    return [receipt for receipt in receipts if not (
        receipt.get("status") in PENDING_STATUSES
        and not any(run_id(run) == receipt.get("runId") and (attempts.attempt(run) or 1) > 1 for run in runs)
        and any(
            other.get("runId") == receipt.get("runId") and other.get("headSha") == receipt.get("headSha")
            and other.get("branch") == receipt.get("branch") and other.get("status") == "completed"
            and other.get("conclusion") in FAILURE_CONCLUSIONS
            and (receipt.get("attempt") is None or attempts.attempt(receipt) == attempts.attempt(other) is not None)
            and repository_equal(other.get("repository"), receipt.get("repository") or (context or {}).get("repository"))
            and workflow_equal(other.get("workflow"), receipt.get("workflow") or (context or {}).get("workflow"))
            and attempts.partial_jobs_match(receipt, other.get("checks") or [])
            for other in [*receipts, *witnesses]))]


def required_check_failed(checks: list[dict[str, Any]]) -> bool:
    return any(str(check.get("conclusion") or "").lower() in FAILURE_CONCLUSIONS for check in checks)


def pending_replaces_cancelled(
    request: dict[str, Any], cancelled: dict[str, Any], pending: dict[str, Any],
    pending_checks: list[dict[str, Any]], cancelled_checks: list[dict[str, Any]],
) -> bool:
    """One cancellation-only effective-evidence rule, without synthetic success.

    createdAt is provider creation order, not completion/update order. Same-run
    attempts are deliberately refused: v1 observations cannot attest the older
    attempt. Both callers supply covered runs from the bounded workflow query.
    """
    from datetime import datetime

    if not (run_terminal_failure(cancelled) and str(cancelled.get("conclusion") or "").lower() == "cancelled"):
        return False
    if not run_pending(pending) or required_check_failed(pending_checks):
        return False
    if any(str(check.get("conclusion") or "").lower() in FAILURE_CONCLUSIONS - {"cancelled"} for check in cancelled_checks):
        return False
    if run_id(cancelled) == run_id(pending):
        return False
    if not all(replacement_run_matches_request(request, run) for run in (cancelled, pending)):
        return False
    try:
        older = datetime.fromisoformat(str(cancelled.get("createdAt") or "").replace("Z", "+00:00"))
        newer = datetime.fromisoformat(str(pending.get("createdAt") or "").replace("Z", "+00:00"))
        return older.utcoffset() is not None and newer.utcoffset() is not None and newer > older
    except (ValueError, TypeError):
        return False


def proven_empty_cancellation(request: dict[str, Any], run: dict[str, Any], checks: list[dict[str, Any]]) -> bool:
    if checks or run.get("conclusion") != "cancelled" or not replacement_run_matches_request(request, run):
        return False
    try:
        import incremental_ci_coverage
        return incremental_ci_coverage.cancelled_before_jobs(gh_json, request["repository"], run)
    except (RuntimeError, KeyError, TypeError, ValueError):
        return False


def proven_empty_adverse(request: dict[str, Any], run: dict[str, Any], checks: list[dict[str, Any]]) -> bool:
    if proven_empty_cancellation(request, run, checks):
        return True
    if checks or run.get("conclusion") != "failure" or not replacement_run_matches_request(request, run):
        return False
    try:
        raw = attempts.single_workflow_run(gh_json, request["repository"], run, request["workflow"])
        return attempts.jobs(gh_json, request["repository"], raw) == []
    except (RuntimeError, KeyError, TypeError, ValueError):
        return False


def successful_replaces_failure(request: dict[str, Any], failed: dict[str, Any], success: dict[str, Any]) -> bool:
    """Provider creation order, or exact strictly ordered attempts of one run."""
    return bool(all(replacement_run_matches_request(request, run) for run in (failed, success))
                and provider_success_is_newer(failed, success))


def provider_success_is_newer(failed: dict[str, Any], success: dict[str, Any]) -> bool:
    """Identity/coverage are caller-owned; timestamps must be actual provider creation order."""
    return bool(run_terminal_failure(failed) and run_terminal_success(success)
                and provider_creation_precedes(failed, success))


def provider_creation_precedes(older_run: dict[str, Any], newer_run: dict[str, Any]) -> bool:
    from datetime import datetime

    if run_id(older_run) is None or run_id(newer_run) is None:
        return False
    if run_id(older_run) == run_id(newer_run):
        return attempts.precedes(older_run, newer_run)
    try:
        older = datetime.fromisoformat(str(older_run.get("createdAt") or "").replace("Z", "+00:00"))
        newer = datetime.fromisoformat(str(newer_run.get("createdAt") or "").replace("Z", "+00:00"))
        return older.utcoffset() is not None and newer.utcoffset() is not None and newer > older
    except (ValueError, TypeError):
        return False


def base_success_covers_feature(feature: dict[str, Any], base: dict[str, Any], entry: dict[str, Any],
                               history: list[dict[str, Any]]) -> bool:
    """Relate merged PR coverage only after re-reading missing v1 provider order.

    The base observer already proved merge-revision inclusion and passed jobs.
    Retained feature failures still need their distinct older provider identities;
    append order/observedAt and a later unrelated main green are not that proof.
    """
    if (not feature_superseded_by_base(feature, base)
        or feature.get("requestId") != deterministic_request_id(feature)):
        return False
    failures = [item for item in history if feature["requestId"] in (item.get("requestIds") or [])
                and item.get("repository") == feature["repository"] and item.get("workflow") == feature["workflow"]
                and item.get("epicId") == feature["epicId"] and item.get("taskId") == feature["taskId"]
                and receipt_is_adverse(item)]
    previous = feature.get("lastObservation") or {}
    if receipt_is_adverse(previous):
        failures.append(previous)
    if not failures:
        return False  # No original contract to correlate; do not invent history.
    # The base workflow outcome settles the alarm, not the old job inventory.
    if not alarm_outcome_passed(feature, entry, entry.get("checks") or [], failures)[0]:
        return False
    try:
        pr = pr_view_for_request(feature, fresh=False)
        if (str(pr.get("state") or "").lower() != "merged"
            or pr.get("number") != (feature.get("pullRequest") or {}).get("number")
            or pr.get("url") != (feature.get("pullRequest") or {}).get("url")
            or not pr.get("headRefOid")
            or not base_sha_covered(feature["repository"], feature["requiredSha"], pr["headRefOid"])
            or pr.get("baseRefName") != request_target_branch(base)
            or merge_commit_sha(pr) != base.get("requiredSha")):
            return False  # Do not assume feature ancestry across a squash merge.
        successes = [run for run in candidate_runs(base) if run_id(run) == entry.get("runId")
                     and run_head_sha(run) == entry.get("headSha") and replacement_run_matches_request(base, run)]
        if len(successes) != 1:
            return False
        runs = candidate_runs(feature)
        for failed in failures:
            if failed.get("status") in PENDING_STATUSES:
                provider = retained_provider_run(feature, failed, runs)
                matches = [provider] if provider is not None and run_terminal_failure(provider) else []
            else:
                matches = [run for run in runs if run_id(run) == failed.get("runId")
                           and run.get("conclusion") == failed.get("conclusion")]
            matches = [run for run in matches if run_head_sha(run) == failed.get("headSha") == feature["requiredSha"]
                       and run_branch(run) == failed.get("branch") and replacement_run_matches_request(feature, run)]
            if len(matches) != 1 or not provider_success_is_newer(matches[0], successes[0]):
                return False
        return True
    except (RuntimeError, KeyError, TypeError, ValueError):
        return False  # Missing/evicted/ambiguous provider order keeps the feature enrolled.


@provider_cached
def retrospective_feature_success(metadata: dict[str, Any], feature: dict[str, Any],
                                  history: list[dict[str, Any]]) -> tuple[dict[str, Any] | None, str]:
    """Evaluate retained success without a base enrollment, migration or effect.

    A repair PR need not be the original PR: its run must include the original
    merge. Tree equality is job applicability only, never the inclusion bridge.
    """
    reason = "stranded CI proof unavailable: no applicable base success"
    coverage_reason = None
    branch = request_base_branch(metadata, feature)
    if not branch or feature.get("requestId") != deterministic_request_id(feature):
        return None, "stranded CI proof unavailable: missing base or immutable feature identity"

    def same_scope(entry):
        return (entry.get("epicId") == feature.get("epicId") and entry.get("taskId") == feature.get("taskId")
                and repository_equal(entry.get("repository"), feature.get("repository"))
                and workflow_equal(entry.get("workflow"), feature.get("workflow")))

    candidates = [entry for entry in history if same_scope(entry) and entry.get("branch") == branch
                  and entry.get("status") == "completed" and entry.get("conclusion") == "success"]
    try:
        pr = pr_view_for_request(feature, fresh=False)
        if (str(pr.get("state") or "").lower() != "merged"
            or not pull_request_equal(pr, feature.get("pullRequest"))
            or pr.get("url") != (feature.get("pullRequest") or {}).get("url")
            or pr.get("baseRefName") != branch or not merge_commit_sha(pr) or not pr.get("headRefOid")):
            return None, "stranded CI proof unavailable: original merged PR/base bridge mismatch"
        if not base_sha_covered(feature["repository"], feature["requiredSha"], pr["headRefOid"]):
            return None, "stranded CI proof unavailable: enrolled head not included in final PR head"
        # Query context only. No new request is registered, persisted or retired;
        # the feature's check scope, not a retired base digest, owns coverage.
        query = {**feature, "kind": "base", "targetBranch": branch, "targetRef": f"refs/heads/{branch}",
                 "requiredSha": merge_commit_sha(pr)}
        query["requestId"] = deterministic_request_id(query)
        base_runs = candidate_runs(query)
        feature_runs = candidate_runs(feature)
        retained_failures = [entry for entry in history if same_scope(entry)
                             and feature["requestId"] in (entry.get("requestIds") or [])
                             and receipt_is_adverse(entry)]
        previous = feature.get("lastObservation") or {}
        if receipt_is_adverse(previous):
            retained_failures.append(previous)
        retained_failures = uncorroborated_adverse(retained_failures)
        retained_base_failures = [entry for entry in history if same_scope(entry) and entry.get("branch") == branch
                                 and entry.get("conclusion") in FAILURE_CONCLUSIONS
                                 and base_sha_covered(feature["repository"], query["requiredSha"], entry.get("headSha"))]
        if not retained_failures:
            return None, "stranded CI proof unavailable: missing original adverse contract"
        failures = []
        for failed, context, runs in ([(item, feature, feature_runs) for item in retained_failures]
                                      + [(item, query, base_runs) for item in retained_base_failures]):
            provider = retained_provider_run(context, failed, runs, explain=True)
            if provider is None or not run_terminal_failure(provider):
                return None, "stranded CI proof unavailable: missing/ambiguous original provider run or attempt"
            failures.append((provider, failed.get("checks") or [], context is query))
        for context, runs in ((feature, feature_runs), (query, base_runs)):
            for run in runs:
                if (not replacement_run_matches_request(context, run)
                    or not (run_terminal_failure(run) or run_pending(run))
                    or not base_sha_covered(feature["repository"], context["requiredSha"], run_head_sha(run))):
                    continue
                failures.append((run, None, context is query))
        # Both retained successes and ordinary provider successes are candidates.
        # A pinned delivery settles at the first complete proof, not at the newest
        # unrelated main run. Original-revision and feature failures still bind.
        successes = [(run, None) for run in base_runs if replacement_run_matches_request(query, run)
                     and run_terminal_success(run)]
        for entry in candidates:
            provider = retained_provider_run(query, entry, base_runs)
            if provider is not None:
                successes = [(run, receipt) for run, receipt in successes if run_id(run) != run_id(provider)]
                successes.append((provider, entry))
        for success, entry in sorted(successes, key=lambda pair: run_sort_key(pair[0])):
            try:
                if not base_sha_covered(feature["repository"], query["requiredSha"], run_head_sha(success)):
                    reason = "stranded CI proof unavailable: original merge not included in replacement"
                    continue
                scoped = [(failed, jobs) for failed, jobs, is_base in failures
                          if not (is_base and run_terminal_failure(failed) and run_head_sha(failed) != query["requiredSha"]
                                  and provider_creation_precedes(success, failed))]
                evidence = []
                for failed, jobs in scoped:
                    jobs = jobs if jobs is not None else relevant_checks(feature["repository"], failed, feature.get("requiredChecks") or [])
                    if run_pending(failed) and not required_check_failed(jobs):
                        continue
                    if (not jobs and not proven_empty_adverse(query if run_branch(failed) == branch else feature, failed, jobs)) or not provider_success_is_newer(failed, success):
                        break
                    evidence.append({**failed, "headSha": run_head_sha(failed), "checks": jobs})
                else:
                    jobs = relevant_checks(feature["repository"], success, feature.get("requiredChecks") or [])
                    if entry is not None and jobs != entry.get("checks"):
                        reason = "stranded CI proof unavailable: retained success jobs differ from provider"
                        continue
                    receipt = entry or history_from_observation(feature, observation_from_run(feature, success, jobs), run=success)
                    covered, error = alarm_outcome_passed(feature, receipt, jobs, evidence)
                    if covered:
                        return receipt, ""
                    reason = f"stranded CI unresolved: {error}"
                    if coverage_reason is None:
                        coverage_reason = reason
                    continue
                reason = "stranded CI proof unavailable: distinct newer provider order or attempt not proven"
            except (RuntimeError, KeyError, TypeError, ValueError) as exc:
                reason = f"stranded CI proof unavailable: {exc}"
    except (RuntimeError, KeyError, TypeError, ValueError) as exc:
        reason = f"stranded CI proof unavailable: {exc}"
    return None, (coverage_reason or reason)[:500]


def observe_request(request: dict[str, Any], *, history: list[dict[str, Any]] = ()) -> tuple[str, dict[str, Any] | None, dict[str, Any] | list[dict[str, Any]] | None]:
    # Returns action: success-cleared | retained | unchanged, updated request, optional history.
    runs = candidate_runs(request)
    for receipt in [*(entry for entry in history if request["requestId"] in (entry.get("requestIds") or [])),
                    request.get("lastObservation") or {}]:
        if receipt.get("runId") and not any(run_id(run) == receipt["runId"] for run in runs):
            retained = retained_provider_run(request, receipt, runs)
            if retained is not None:
                runs.append(retained)
    pending_observation = None
    failure_observation = None
    pending_runs = []
    failed_runs = []
    successful_runs = []
    coverage_errors = []
    checks_unavailable = False
    for run in runs:
        if not isinstance(run, dict) or not replacement_run_matches_request(request, run):
            if isinstance(run, dict) and run_id(run) == (request.get("lastObservation") or {}).get("runId"):
                coverage_errors.append("startup CI proof unavailable: original provider workflow identity not bound")
            continue
        head_sha = run_head_sha(run)
        try:
            if request["kind"] == "feature":
                covered = feature_run_covers_required(request, run, head_sha)
            else:
                covered = bool(head_sha) and base_sha_covered(request["repository"], request["requiredSha"], head_sha)
        except RuntimeError as exc:
            coverage_errors.append(str(exc))
            covered = False
        if not covered:
            continue
        try:
            checks = relevant_checks(request["repository"], run, request.get("requiredChecks") or [])
        except RuntimeError as exc:
            coverage_errors.append(str(exc))
            checks_unavailable |= request.get("kind") == "feature" or head_sha == request.get("requiredSha")
            if run_terminal_failure(run):
                failed_runs.append((run, []))
            continue
        # Literal display labels (notably skipped matrix placeholders) are not
        # the effective executable contract. The shared proof below owns it.
        if run_terminal_success(run) and not any(job.get("status") in PENDING_STATUSES for job in checks):
            successful_runs.append((run, checks))
        if run_terminal_failure(run) or (run_pending(run) and required_check_failed(checks)):
            failed_runs.append((run, checks))
        if run_pending(run) and not required_check_failed(checks):
            pending_runs.append((run, checks))
    previous = request.get("lastObservation") or {}
    previous_failed = str(previous.get("conclusion") or "").lower() in FAILURE_CONCLUSIONS or required_check_failed(previous.get("checks") or [])
    adverse = [entry for entry in history if request["requestId"] in (entry.get("requestIds") or [])
               and (entry.get("conclusion") in FAILURE_CONCLUSIONS or required_check_failed(entry.get("checks") or []))]
    if previous_failed:
        adverse.append(previous)
    adverse = uncorroborated_adverse(adverse, list(history), request, runs)
    unbound_adverse = False
    for receipt in adverse:
        matching = [run for run in runs if run_id(run) == receipt.get("runId")]
        partial = receipt.get("status") in PENDING_STATUSES and required_check_failed(receipt.get("checks") or [])
        if not partial and (len(matching) != 1 or (attempts.attempt(matching[0]) or 1) <= 1):
            continue  # Preserve the existing distinct-run/evicted proof path.
        try:
            if len(matching) != 1:
                raise RuntimeError("rerun CI proof unavailable: original provider run not uniquely bound")
            original = attempts.associate(gh_json, request["repository"],
                                         {**receipt, "workflow": request["workflow"]}, matching[0])
            if not any(run_id(run) == run_id(original) and attempts.attempt(run) == attempts.attempt(original)
                       for run, _ in failed_runs):
                failed_runs.append((original, original["checks"]))
        except (RuntimeError, KeyError, TypeError, ValueError) as exc:
            coverage_errors.append(str(exc))
            unbound_adverse = True
    for success, checks in sorted(successful_runs, key=lambda pair: run_sort_key(pair[0]), reverse=request.get("kind") != "base"):
        if checks_unavailable or unbound_adverse:
            continue
        if previous_failed and not any(run_id(failed) == previous.get("runId") for failed, _ in failed_runs):
            continue  # Evicted failure or same-ID attempt lacks older provider provenance.
        scoped_failures = [(failed, jobs) for failed, jobs in failed_runs
                           if not (request.get("kind") == "base" and run_terminal_failure(failed) and run_head_sha(failed) != request["requiredSha"]
                                   and provider_creation_precedes(success, failed))]
        if any((not jobs and not proven_empty_adverse(request, failed, jobs))
               or not successful_replaces_failure(request, failed, success) for failed, jobs in scoped_failures):
            coverage_errors.append("startup CI proof unavailable: complete adverse jobs or distinct newer provider order not proven")
            continue
        witnesses = [{**run, "headSha": run_head_sha(run), "checks": jobs} for run, jobs in successful_runs
                     if provider_creation_precedes(run, success)]
        used = []
        covered, reason = alarm_outcome_passed(request, success, checks,
                           [{**failed, "headSha": run_head_sha(failed), "checks": jobs} for failed, jobs in scoped_failures]
                           + [receipt for receipt in adverse if receipt.get("checks") and any(
                               receipt.get("runId") == run_id(failed) and receipt.get("headSha") == run_head_sha(failed)
                               for failed, _ in scoped_failures)],
                           successes=witnesses, used_witnesses=used)
        if not covered:
            coverage_errors.append(reason)
            continue
        entries = [history_from_observation(request, observation_from_run(request, failed, jobs), run=failed)
                   for failed, jobs in scoped_failures
                   if not any(receipt.get("runId") == run_id(failed) and attempts.same_jobs(receipt.get("checks") or [], jobs)
                              for receipt in adverse if receipt is not previous)]
        entries.extend(history_from_observation(request, observation_from_run(request, witness, witness["checks"]), run=witness)
                       for witness in used if witness in witnesses)
        entries.append(history_from_observation(request, observation_from_run(request, success, checks), run=success))
        return "success-cleared", None, entries if len(entries) > 1 else entries[0]
    if request.get("state") == "failed" and (
        str(previous.get("conclusion") or "").lower() in FAILURE_CONCLUSIONS
        or required_check_failed(previous.get("checks") or [])
    ) and not any(run_id(failed) == previous.get("runId") for failed, _ in failed_runs):
        # Keep the adverse receipt intact; report why bounded association failed.
        if coverage_errors:
            updated = {**request, "lastObservation": {**previous, "error": coverage_errors[-1]}}
            return ("unchanged" if updated == request else "retained"), updated, None
        return "unchanged", request, None
    # Keep every applicable non-cancellation failure authoritative. A pending
    # candidate must replace every applicable cancellation, not just the first.
    superseded_history = []
    for pending, checks in sorted(pending_runs, key=lambda pair: run_sort_key(pair[0]), reverse=True):
        if checks_unavailable or (failed_runs and not all(pending_replaces_cancelled(request, failed, pending, checks, jobs) for failed, jobs in failed_runs)):
            continue
        pending_observation = observation_from_run(request, pending, checks)
        superseded_history = [history_from_observation(request, observation_from_run(request, failed, jobs), run=failed) for failed, jobs in failed_runs]
        break
    if failed_runs and pending_observation is None:
        failed, checks = max(failed_runs, key=lambda pair: (*run_sort_key(pair[0]), attempts.attempt(pair[0]) or 0))
        failure_observation = observation_from_run(request, failed, checks, coverage_errors[-1] if coverage_errors else None)
    updated = dict(request)
    if failure_observation is not None:
        updated["state"] = "failed"
        updated["lastObservation"] = failure_observation
        return "retained", updated, history_from_observation(request, failure_observation, run=failed)
    if pending_observation is not None:
        updated["state"] = "pending"
        updated["lastObservation"] = pending_observation
        return ("unchanged" if updated == request else "retained"), updated, superseded_history or None
    if coverage_errors:
        updated["state"] = "unavailable"
        updated["lastObservation"] = {
            "runId": None,
            "runUrl": None,
            "branch": request.get("targetBranch"),
            "headSha": None,
            "status": None,
            "conclusion": None,
            "observedAt": now_iso(),
            "error": coverage_errors[-1],
            "checks": [],
        }
        return "retained", updated, None
    return "unchanged", request, None


def pr_view_for_request(request: dict[str, Any], *, fresh: bool = True, handoff: bool = False) -> dict[str, Any]:
    pull_request = request.get("pullRequest") if isinstance(request.get("pullRequest"), dict) else {}
    number = pull_request.get("number")
    selector = str(number) if number is not None else first_nonempty(pull_request.get("url"))
    if not selector:
        raise RuntimeError("merge-pending request has no pull request identity")
    # Admission and post-effect reconciliation must never reuse observation cache.
    query = _gh_json if fresh else gh_json
    return query([
        "pr",
        "view",
        selector,
        "--repo",
        f"{request['repository']['owner']}/{request['repository']['name']}",
        "--json",
        "number,url,state,mergedAt,mergeCommit,headRefName,baseRefName,headRefOid,isDraft,reviewDecision,statusCheckRollup"
        + (",mergeable,mergeStateStatus" if handoff else ""),
    ])


def pr_check_summary(item: dict[str, Any]) -> tuple[list[str], list[str]]:
    failed: list[str] = []
    pending: list[str] = []
    for check in check_items(item):
        name = first_nonempty(check.get("name"), check.get("context"), check.get("workflowName")) or "check"
        conclusion = str(check.get("conclusion") or "").lower()
        status = str(check.get("status") or check.get("state") or "").lower()
        if conclusion and conclusion not in SUCCESS_CONCLUSIONS:
            failed.append(name)
        elif status in PENDING_STATUSES or (status and status != "completed" and not conclusion):
            pending.append(name)
        elif not conclusion and not status:
            pending.append(name)
    return failed, pending


def merge_check_summary(pr: dict[str, Any], request: dict[str, Any]) -> tuple[list[str], list[str]]:
    repository = f"{request['repository']['owner']}/{request['repository']['name']}"
    # Merge admission must not reuse the observer's invocation-local DTO cache.
    evidence = required_hosted_checks.evaluate(_gh_json, repository, pr)
    if evidence["state"] == "unknown":
        raise RuntimeError(evidence["reason"])
    return ([evidence["reason"]] if evidence["state"] == "failed" else [],
            [evidence["reason"]] if evidence["state"] == "pending" else [])


def merge_refusal_is_pending_checks(text: str) -> bool:
    normalized = text.lower()
    return "status check" in normalized and any(word in normalized for word in ("pending", "expected", "waiting", "queued", "in progress"))


def build_base_request_from_pr(kanban_path: Path, feature: dict[str, Any], pr: dict[str, Any]) -> dict[str, Any]:
    workflow = feature.get("workflow") if isinstance(feature.get("workflow"), dict) else {"name": None, "path": None, "id": None}
    merge_sha = merge_commit_sha(pr)
    if not merge_sha:
        raise RuntimeError("merged PR metadata is missing merge commit SHA")
    base_branch = first_nonempty(pr.get("baseRefName")) or "main"
    base = build_request(
        kanban_path=kanban_path,
        owner=feature["repository"]["owner"],
        name=feature["repository"]["name"],
        repo_label=feature["repository"].get("label"),
        kind="base",
        workflow=dict(workflow),
        required_checks=list(feature.get("requiredChecks") or []),
        target_branch=base_branch,
        target_ref=f"refs/heads/{base_branch}",
        required_sha=merge_sha,
        pull_request={"number": pr.get("number"), "url": pr.get("url")},
        registered_at=now_iso(),
        state="pending",
    )
    if feature.get("mergeDelegation"):
        base["mergeDelegation"] = {**copy.deepcopy(feature["mergeDelegation"]), "state": "merged"}
    return base


def process_merge_pending_request(
    kanban_path: Path,
    metadata: dict[str, Any],
    request: dict[str, Any],
    history: list[dict[str, Any]],
    *,
    allow_merge: bool = True,
    begin_execution=None,
) -> tuple[str, dict[str, Any] | None, list[dict[str, Any]]]:
    validate_delegation_identity(kanban_path, request)
    pr = pr_view_for_request(request)
    pull_request = request["pullRequest"]
    if pr.get("number") != pull_request.get("number") or pr.get("url") != pull_request.get("url"):
        raise RuntimeError("stale delegation: authoritative PR identity does not match")
    state = str(pr.get("state") or "").upper()
    if state in {"MERGED", "CLOSED"} and (pr.get("mergedAt") or pr.get("mergeCommit")):
        return "merged", build_base_request_from_pr(kanban_path, request, pr), history
    updated = dict(request)
    if not allow_merge or request.get("state") != "merge-pending":
        # Observation keeps delegation intact; only the separate mutation operation
        # may evaluate/execute it. Already-merged reconciliation above is read-only.
        return "retained", updated, history
    validate_delegation_authority(metadata, request)
    if state != "OPEN" or pr.get("isDraft") or pr.get("reviewDecision") in {"REVIEW_REQUIRED", "CHANGES_REQUESTED"}:
        raise RuntimeError("delegated merge refused: PR is closed, draft, or requires review")
    if pr.get("headRefOid") != request.get("requiredSha") or pr.get("headRefName") != request.get("targetBranch"):
        raise RuntimeError("stale delegation: PR head changed; revalidate and register the new head")
    expected_base = request["mergeDelegation"]["baseBranch"]
    if expected_base and pr.get("baseRefName") != expected_base:
        raise RuntimeError("stale delegation: PR base changed; revalidate the target branch")
    current = json.loads(kanban_path.read_text())
    if current != metadata:
        raise RuntimeError("delegated merge refused: task authority changed during observation; reconcile before retry")
    failed_checks, pending_checks = merge_check_summary(pr, request)
    if failed_checks:
        updated["state"] = "failed"
        updated["lastObservation"] = {
            "runId": None,
            "runUrl": None,
            "branch": request.get("targetBranch"),
            "headSha": first_nonempty(pr.get("headRefOid"), request.get("requiredSha")),
            "status": "merge-checks-failed",
            "conclusion": "failure",
            "observedAt": now_iso(),
            "error": "required hosted checks failed before runner merge: " + ", ".join(failed_checks),
            "checks": [],
        }
        return "retained", updated, history
    if pending_checks:
        updated["state"] = "merge-pending"
        updated["lastObservation"] = {
            "runId": None,
            "runUrl": None,
            "branch": request.get("targetBranch"),
            "headSha": first_nonempty(pr.get("headRefOid"), request.get("requiredSha")),
            "status": "pending",
            "conclusion": None,
            "observedAt": now_iso(),
            "error": "ordinary merge waiting for required hosted checks: " + ", ".join(pending_checks),
            "checks": [],
        }
        return "retained", updated, history
    if begin_execution is None:
        raise RuntimeError("delegated merge refused: execution boundary unavailable")
    begin_execution(request)
    completed = gh_command([
        "pr",
        "merge",
        str(pr.get("number") or (request.get("pullRequest") or {}).get("number")),
        "--repo",
        f"{request['repository']['owner']}/{request['repository']['name']}",
        "--squash",
        "--match-head-commit",
        request["requiredSha"],
    ])
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout).strip() or "ordinary checked merge was refused"
        updated["state"] = "merge-pending" if merge_refusal_is_pending_checks(detail) else "unavailable"
        updated["lastObservation"] = {
            "runId": None,
            "runUrl": None,
            "branch": request.get("targetBranch"),
            "headSha": first_nonempty(pr.get("headRefOid"), request.get("requiredSha")),
            "status": "merge-refused",
            "conclusion": None,
            "observedAt": now_iso(),
            "error": detail,
            "checks": [],
        }
        return "retained", updated, history
    try:
        merged = pr_view_for_request(request)
        confirmed = (
            merged.get("number") == pull_request.get("number")
            and merged.get("url") == pull_request.get("url")
            and str(merged.get("state") or "").upper() in {"MERGED", "CLOSED"}
            and merge_commit_sha(merged)
        )
    except RuntimeError:
        merged, confirmed = {}, False
    if not confirmed:
        # Keep the delegation alive, but never claim success from the merge
        # command alone. The next observation re-queries the authoritative PR.
        updated["state"] = "merge-pending"
        updated["lastObservation"] = {
            "runId": None,
            "runUrl": None,
            "branch": request.get("targetBranch"),
            "headSha": first_nonempty(pr.get("headRefOid"), request.get("requiredSha")),
            "status": "merge-unconfirmed",
            "conclusion": None,
            "observedAt": now_iso(),
            "error": "ordinary merge command returned success but merged PR metadata was not authoritative",
            "checks": [],
        }
        return "retained", updated, history
    return "merged", build_base_request_from_pr(kanban_path, request, merged), history


def malformed_kanban_result(path: Path, exc: json.JSONDecodeError) -> dict[str, Any]:
    return {
        "path": str(path),
        "changed": False,
        "active": 0,
        "resolved": 0,
        "failed": 0,
        "unavailable": 1,
        "mergePending": 0,
        "error": f"Failed to parse kanban.json: {exc}",
    }


def validate_delegation_identity(path: Path, request: dict[str, Any]) -> None:
    epic_id, epic_path, task_id, task_path = task_identity(path.resolve())
    expected = {"epicId": epic_id, "epicPath": epic_path, "taskId": task_id, "taskPath": task_path}
    for key, value in expected.items():
        actual = request.get(key)
        if key.endswith("Path") and isinstance(actual, str):
            actual = str(Path(actual).resolve())
        if actual != value:
            raise RuntimeError(f"stale delegation: {key} does not match selected task")
    if request.get("kind") != "feature" or not is_delegated_request(request):
        raise RuntimeError("delegated merge requires a persisted merge-pending feature request")
    if request.get("requestId") != deterministic_request_id(request):
        raise RuntimeError("stale delegation: request identity changed")
    pr = request.get("pullRequest") or {}
    match = PR_URL_RE.fullmatch(pr.get("url") or "")
    repo = request.get("repository") or {}
    if not match or (match[1], match[2], int(match[3])) != (repo.get("owner"), repo.get("name"), pr.get("number")):
        raise RuntimeError("stale delegation: repository/PR binding does not match")


def is_delegated_request(request: dict[str, Any]) -> bool:
    if request.get("kind") == "feature" and request.get("mergeDelegation"):
        return True
    observation = request.get("lastObservation") or {}
    return request.get("state") == "merge-pending" or str(observation.get("status") or "").startswith("merge-")


def validate_delegation_authority(metadata: dict[str, Any], request: dict[str, Any], generation: int | None = None) -> None:
    control = request.get("mergeDelegation") or {}
    if control.get("state") != "granted" or control.get("executionStartedAt"):
        raise RuntimeError("delegated merge refused: explicit grant missing, revoked, or already in flight; inspect the exact queued action")
    if control.get("headSha") != request.get("requiredSha") or (generation is not None and control.get("generation") != generation):
        raise RuntimeError("stale delegation: grant generation or head changed")
    scheduler = metadata.get("scheduler") or {}
    if scheduler.get("stopRequested") or scheduler.get("pauseRequested"):
        raise RuntimeError("delegated merge refused: Stop/Pause is active; reporting and observation remain available")
    if control.get("version") == 2:
        validate_handoff_gates(metadata)
        last_handoff = next(event for event in reversed(control["history"]) if event["action"] == "handoff")
        stat = Path(request["taskPath"]).stat()
        if last_handoff["session"]["taskIdentity"] != f"{stat.st_dev}:{stat.st_ino}":
            raise RuntimeError("stale delegation: handoff task directory identity changed")


def validate_handoff_gates(metadata: dict[str, Any]) -> None:
    """Structured controls only; engineering sufficiency/prose stays with the session."""
    scheduler = metadata.get("scheduler") or {}
    if scheduler.get("stopRequested") or scheduler.get("pauseRequested"):
        raise RuntimeError("delegated merge refused: Stop/Pause is active")
    if metadata.get("autonomyLevel") != "A3" or any((metadata.get("hitlGates") or {}).values()):
        raise RuntimeError("delegated merge refused: current autonomy or selected human gate requires foreground/operator disposition")
    # Exact saved control tokens, not substring/prose policy adjudication.
    forbidden = {str(item).strip().lower() for item in metadata.get("forbiddenActions", [])}
    if forbidden & {"merge", "no-merge", "deploy", "no-deploy", "merge/deploy actions", "merge/deploy/release actions"}:
        raise RuntimeError("delegated merge refused: explicit merge/deploy action control")


def merge_handoff(path: Path, payload: dict[str, str]) -> dict[str, Any]:
    """Native admitted session supplies provenance; app transport is not a sandbox."""
    from merge_delegation import SESSION_FIELDS, validate_session
    session = {key: payload[key] for key in SESSION_FIELDS}
    validate_session(session)
    if not merge_refusal_is_pending_checks(session["pendingRefusal"]) or any(
            word in session["pendingRefusal"].lower() for word in ("review", "conflict", "permission", "--admin")):
        raise RuntimeError("Handoff requires a pending-required-check-only foreground refusal")
    with operation_lock(path, name="remote-ci-control.lock"):
        original = path.read_text()
        metadata = json.loads(original)
        load_validator().validate(metadata, profile="active")
        request = merge_request(metadata, payload["requestId"])
        validate_delegation_identity(path, {**request, "state": "merge-pending"})
        validate_handoff_gates(metadata)
        stat = path.parent.stat()
        scheduler = metadata.get("scheduler") or {}
        if (session["taskIdentity"] != f"{stat.st_dev}:{stat.st_ino}"
            or scheduler.get("taskPath") != str(path.parent.resolve())
            or scheduler.get("runId") != session["runId"] or scheduler.get("piSessionPath") != session["sessionPath"]
            or str(scheduler.get("piSession") or "").split(" ")[0] != session["rpcSessionId"]
            or scheduler.get("runState") not in {"running", "handoff-writing"}):
            raise RuntimeError("Handoff live task/run/RPC/transcript binding changed")
        if (payload["repository"] != f"{request['repository']['owner']}/{request['repository']['name']}"
            or payload["prNumber"] != str(request["pullRequest"]["number"]) or payload["expectedHead"] != request["requiredSha"]):
            raise RuntimeError("Handoff exact repository/PR/head scope changed")
        control = request.get("mergeDelegation")
        generation = control["generation"] if control else 0
        if generation != int(payload["generation"]):
            raise RuntimeError("Handoff control generation changed; inspect retained state")
        if control and (control["executionStartedAt"] or len(control["history"]) >= 127):
            raise RuntimeError("Handoff already in flight or history full; reconcile, never replay")
        if control and control["version"] == 2 and control["state"] == "granted":
            raise RuntimeError("Exact handoff already owned by Pivan; inspect retained acknowledgment, never enqueue a duplicate")
        pr = pr_view_for_request(request, handoff=True)
        failed, pending = merge_check_summary(pr, request)
        if (pr.get("number") != request["pullRequest"]["number"] or pr.get("url") != request["pullRequest"]["url"]
            or pr.get("headRefOid") != payload["expectedHead"] or pr.get("headRefName") != request["targetBranch"]
            or pr.get("baseRefName") != payload["baseBranch"] or pr.get("state") != "OPEN" or pr.get("isDraft")
            or failed or not pending or pr.get("reviewDecision") in {"REVIEW_REQUIRED", "CHANGES_REQUESTED"}
            or pr.get("mergeable") == "CONFLICTING" or pr.get("mergeStateStatus") in {"DIRTY", "BEHIND"}):
            raise RuntimeError("Handoff refused: only pending required checks may delay this exact otherwise eligible merge")
        history = list(control["history"]) if control else []
        if any(event.get("action") == "handoff" and event["session"]["submissionId"] == session["submissionId"] for event in history):
            raise RuntimeError("Handoff submission already retained; inspect acknowledgment, never replay")
        history.append({"generation": generation + 1, "action": "handoff", "origin": "task-session",
                        "messageId": None, "at": now_iso(), "session": session})
        request["mergeDelegation"] = {**(control or {}), "version": 2, "generation": generation + 1,
            "headSha": payload["expectedHead"], "baseBranch": payload["baseBranch"], "state": "granted",
            "executionStartedAt": None, "history": history}
        request["state"] = "merge-pending"
        load_validator().validate(metadata, profile="active")
        atomic_write_if_changed(path, original, metadata)
    return merge_control(path, payload["requestId"], "inspect", "", "", 0)


def merge_request(metadata: dict[str, Any], request_id: str) -> dict[str, Any]:
    matches = [item for item in (metadata.get("remoteCi") or {}).get("activeRequests", []) if item.get("requestId") == request_id]
    if len(matches) != 1:
        raise RuntimeError("stale delegation: exact remote request missing or duplicated")
    return matches[0]


def merge_control(path: Path, request_id: str, action: str, expected_head: str,
                  base_branch: str, generation: int, origin: str | None = None,
                  message_id: str | None = None) -> dict[str, Any]:
    """Native UI/chat adapter supplies attribution; inspection is never a grant."""
    if action not in {"inspect", "grant", "revoke"}:
        raise RuntimeError("Unsupported merge control action")
    if action != "inspect" and origin not in {"ui", "chat"}:
        raise RuntimeError("Merge control requires a genuine native operator action")
    with (nullcontext() if action == "inspect" else operation_lock(path, name="remote-ci-control.lock")):
        original = path.read_text()
        metadata = json.loads(original)
        load_validator().validate(metadata, profile="active")
        request = merge_request(metadata, request_id)
        # Registration alone is observable, not authority. A feature request can
        # be explicitly delegated without first fabricating a merge-pending state.
        identity = {**request, "state": "merge-pending"}
        validate_delegation_identity(path, identity)
        control = request.get("mergeDelegation")
        current_generation = control["generation"] if control else 0
        if action != "inspect":
            if current_generation != generation or request["requiredSha"] != expected_head:
                raise RuntimeError("stale delegation: displayed generation/head changed; inspect before deciding again")
            if control and base_branch != control["baseBranch"]:
                raise RuntimeError("stale delegation: displayed base branch changed")
            if action == "grant":
                if control and control["version"] == 2:
                    raise RuntimeError("A session handoff requires a fresh live delivery session, not a legacy grant")
                # Reserve the final bounded-history slot for revocation. A
                # successful grant must never consume its own revoke capacity.
                if control and len(control["history"]) >= 127:
                    raise RuntimeError("Merge control history capacity reached; revoke remains available, but no new grant for this request")
                if control and control["executionStartedAt"]:
                    raise RuntimeError("Merge already crossed its execution boundary; reconcile provider outcome, never replay")
                pr = pr_view_for_request(request)
                if (pr.get("number") != request["pullRequest"]["number"] or pr.get("url") != request["pullRequest"]["url"]
                    or pr.get("headRefOid") != expected_head or pr.get("baseRefName") != base_branch or pr.get("state") != "OPEN"):
                    raise RuntimeError("stale delegation: provider task/repository/PR/head/base no longer matches displayed action")
            history = list(control["history"]) if control else []
            history.append({"generation": current_generation + 1, "action": action, "origin": origin,
                            "messageId": message_id, "at": now_iso()})
            control = {**(control or {}), "version": control["version"] if control else 1, "generation": current_generation + 1, "headSha": expected_head,
                       "baseBranch": base_branch, "state": "granted" if action == "grant" else "revoked",
                       "executionStartedAt": control["executionStartedAt"] if control else None, "history": history}
            request["mergeDelegation"] = control
            if action == "grant":
                request["state"] = "merge-pending"
            load_validator().validate(metadata, profile="active")
            atomic_write_if_changed(path, original, metadata)
        base = control["baseBranch"] if control else request_base_branch(metadata, request)
        if action == "inspect" and not control:
            pr = pr_view_for_request(request)
            if pr.get("number") != request["pullRequest"]["number"] or pr.get("url") != request["pullRequest"]["url"]:
                raise RuntimeError("stale delegation: provider PR identity changed")
            base = pr.get("baseRefName")
        in_flight = bool(control and control["executionStartedAt"] and control["state"] != "merged")
        return {"taskPath": str(path.parent.resolve()), "requestId": request_id, "headSha": request["requiredSha"],
                "repository": request["repository"], "pullRequest": request["pullRequest"],
                "baseBranch": base,
                "generation": control["generation"] if control else 0,
                "state": control["state"] if control else "not-granted", "inFlight": in_flight,
                "message": "Effect in flight/unknown; revocation prevents new effects, not rollback. Reconcile provider outcome." if in_flight else
                           "Exact queued merge control acknowledged; observation never grants authority.",
                "control": control}


class RemoteCiBusy(RuntimeError):
    """Only an actual nonblocking remote-CI flock refusal, never a provider error."""

    def __init__(self, path: Path, name: str):
        super().__init__("remote CI operation already in progress; retry observation before mutation")
        self.path = path
        self.name = name

    def diagnostic(self) -> dict[str, str]:
        return {"outcome": "busy", "reason": "remote-ci-lock-held",
                "kanban": str(self.path), "lock": self.name}


@contextmanager
def operation_lock(path: Path, *, name: str = "remote-ci-operation.lock"):
    # Shared by legacy CLI, observation and explicit app mutation. Never unlink
    # a live lock inode; all peers use the canonical workspace/task scratch path.
    path = path.resolve()
    epic_id, _, task_id, _ = task_identity(path)
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from task_resource_fence import admission
    from task_scratch import no_symlink_components
    root = path.parents[3]
    with admission(root):
        scratch = root / "tmp" / epic_id / task_id
        no_symlink_components(scratch, root)
        scratch.mkdir(parents=True, exist_ok=True)
        no_symlink_components(scratch, root)
        with (scratch / name).open("a+") as handle:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise RemoteCiBusy(path, name) from exc
            try:
                yield
            finally:
                fcntl.flock(handle, fcntl.LOCK_UN)


def request_diagnostics(requests: list[dict[str, Any]], history: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Observation-only classification; never coverage, persisted state or authority.

    A raw failed state includes cancellations. Only positively observed executable
    failures get that label; absent/mixed/incomplete proof stays visibly unknown.
    """
    details = []
    for request in requests:
        if not isinstance(request, dict) or request.get("state") != "failed":
            continue
        observation = request.get("lastObservation") or {}
        adverse = [entry for entry in history
                   if request["requestId"] in (entry.get("requestIds") or [])
                   and entry.get("conclusion") in FAILURE_CONCLUSIONS
                   and repository_equal(entry.get("repository"), request["repository"])
                   and entry.get("epicId") == request.get("epicId") and entry.get("taskId") == request.get("taskId")
                   and workflow_equal(entry.get("workflow"), request["workflow"])]
        if observation.get("conclusion") in FAILURE_CONCLUSIONS:
            adverse.append(observation)
        executable = any(job.get("status") == "completed" and job.get("conclusion") in FAILURE_CONCLUSIONS - {"cancelled"}
                         for entry in adverse for job in entry.get("checks") or [])
        cancellation = bool(adverse) and all(
            entry.get("status") == "completed" and entry.get("conclusion") == "cancelled"
            and entry.get("checks") and all(job.get("status") == "completed"
                and job.get("conclusion") in {"cancelled", "success", "skipped"} for job in entry["checks"])
            for entry in adverse)
        category = "executable-failure" if executable else "historical-cancellation" if cancellation else "unknown"
        detail = {"requestId": request["requestId"], "category": category}
        if observation.get("error"):
            detail["reason"] = " ".join(str(observation["error"]).split())[:500]
        rid = observation.get("runId")
        url = observation.get("runUrl")
        repository = request["repository"]
        if type(rid) is int and rid > 0 and url == f"https://github.com/{repository['owner']}/{repository['name']}/actions/runs/{rid}":
            detail["runUrl"] = url
        details.append(detail)
    return details


def observe_kanban(path: Path, *, allow_merge: bool = False, request_id: str | None = None,
                   expected_head: str | None = None, expected_generation: int | None = None) -> dict[str, Any]:
    # Idle observation is read-only: do not allocate scratch or a lock inode.
    # Validation still runs for empty/history-only records, and explicit stale
    # delegations must retain their refusal rather than taking this shortcut.
    original = path.read_text()
    try:
        metadata = json.loads(original)
    except json.JSONDecodeError as exc:
        return malformed_kanban_result(path, exc)
    load_validator().validate(metadata, profile="active")
    remote_ci = metadata.get("remoteCi") or {}
    if request_id is None and not remote_ci.get("activeRequests"):
        return {"path": str(path), "changed": False, "active": 0, "resolved": 0,
                "failed": 0, "unavailable": 0, "mergePending": 0}
    # The preflight is not mutation authority. Real work reloads and validates
    # authoritative metadata after acquiring the existing operation lock.
    if _DETAIL_STORE:
        try:
            _DETAIL_STORE.open()
        except OSError:
            pass
    with operation_lock(path):
        try:
            return _observe_kanban(path, allow_merge=allow_merge, request_id=request_id, expected_head=expected_head,
                                   expected_generation=expected_generation)
        except ObservationBudgetExceeded as exc:
            # Retained-history attribution and postprocessing also perform
            # proof reads outside the per-request loop. If they exhaust time,
            # report current persisted facts, never a fatal/unshaped response.
            current = json.loads(path.read_text())
            load_validator().validate(current, profile="active")
            requests = (current.get("remoteCi") or {}).get("activeRequests") or []
            return {"path": str(path), "changed": False, "active": len(requests), "resolved": 0,
                    "failed": sum(item.get("state") == "failed" for item in requests),
                    "unavailable": len(requests),
                    "mergePending": sum(item.get("state") == "merge-pending" for item in requests),
                    "error": str(exc),
                    "requestDiagnostics": request_diagnostics(requests, (current.get("remoteCi") or {}).get("runHistory") or [])}


@provider_cached
def _observe_kanban(path: Path, *, allow_merge: bool, request_id: str | None,
                    expected_head: str | None, expected_generation: int | None = None) -> dict[str, Any]:
    target = path.parent.stat(follow_symlinks=False)
    target_identity = (target.st_dev, target.st_ino)
    original = path.read_text()
    try:
        metadata = json.loads(original)
    except json.JSONDecodeError as exc:
        return malformed_kanban_result(path, exc)
    validator = load_validator()
    validator.validate(metadata, profile="active")
    remote_ci = metadata.get("remoteCi")
    if not isinstance(remote_ci, dict) or not isinstance(remote_ci.get("activeRequests"), list):
        if request_id is not None:
            raise RuntimeError("stale delegation: persisted remote CI request is missing")
        return {"path": str(path), "changed": False, "active": 0, "resolved": 0, "failed": 0, "unavailable": 0, "mergePending": 0}
    if request_id is not None:
        matches = [item for item in remote_ci["activeRequests"] if isinstance(item, dict) and item.get("requestId") == request_id]
        if len(matches) != 1 or matches[0].get("requiredSha") != expected_head:
            raise RuntimeError("stale delegation: request missing, duplicated, or head changed; observe again")
    def begin_execution(request):
        nonlocal original
        # Provider reads precede the short control lock, allowing revoke while
        # network I/O is queued. The final generation read linearizes admission.
        if _PROVIDER_CACHE is not None:
            _PROVIDER_CACHE.clear()
        pr = pr_view_for_request(request)
        failed, pending = merge_check_summary(pr, request)
        with operation_lock(path, name="remote-ci-control.lock"):
            current = json.loads(path.read_text())
            if current != metadata:
                raise RuntimeError("delegated merge refused: task/control changed before execution boundary")
            if request_id != request["requestId"] or expected_generation is None:
                raise RuntimeError("delegated merge refused: explicit generation reference required")
            validate_delegation_authority(current, request, expected_generation)
            control = request["mergeDelegation"]
            if (pr.get("number") != request["pullRequest"]["number"] or pr.get("url") != request["pullRequest"]["url"]
                or pr.get("headRefOid") != control["headSha"] or pr.get("baseRefName") != control["baseBranch"]
                or pr.get("state") != "OPEN" or pr.get("isDraft") or failed or pending
                or pr.get("reviewDecision") in {"REVIEW_REQUIRED", "CHANGES_REQUESTED"}):
                raise RuntimeError("stale delegation: current provider target/check/review no longer permits this merge")
            control["state"] = "executing"
            control["executionStartedAt"] = now_iso()
            load_validator().validate(metadata, profile="active")
            atomic_write_if_changed(path, original, metadata, expected_identity=target_identity)
            original = json.dumps(metadata, indent=2, ensure_ascii=False) + "\n"

    active = []
    history = remote_ci.get("runHistory") if isinstance(remote_ci.get("runHistory"), list) else []
    source_active, superseded = remove_superseded_feature_requests(metadata, remote_ci["activeRequests"], history)
    resolved = superseded
    diagnostics = {}
    deferred = 0
    budget_error = None
    stranded_active = []
    for feature in source_active:
        if (isinstance(feature, dict) and feature.get("kind") == "feature"
            and pr_record_merged(metadata, feature) and request_id is None):
            try:
                receipt, reason = retrospective_feature_success(metadata, feature, history)
            except ObservationBudgetExceeded as exc:
                receipt, reason = None, str(exc)
            if receipt is not None:
                # Keep the exact raw successful jobs/identity. Only attribution
                # changes; move the receipt after its retained original failures.
                attributed = copy.deepcopy(receipt)
                attributed["requestIds"] = list(dict.fromkeys([*receipt["requestIds"], feature["requestId"]]))
                history = [item for item in history if item is not receipt] + [attributed]
                resolved += 1
                continue
            diagnostics[feature["requestId"]] = reason
        stranded_active.append(feature)
    source_active = stranded_active
    # Registration sorts base IDs first. Observe originals before replacements
    # so a refresh cannot append an old feature failure after its proven success.
    source_active = sorted(source_active, key=lambda item: isinstance(item, dict) and item.get("kind") == "base")
    for request in source_active:
        if not isinstance(request, dict):
            active.append(request)
            continue
        base_request = None
        if request_id is not None and request.get("requestId") != request_id:
            active.append(request)
            continue
        try:
            if is_delegated_request(request):
                action, updated, history = process_merge_pending_request(path, metadata, request, history, allow_merge=allow_merge,
                                                                          begin_execution=begin_execution)
                entry = None
                if updated and updated.get("lastObservation") and updated.get("lastObservation") != request.get("lastObservation"):
                    history = dedupe_history(history, history_from_observation(updated, updated["lastObservation"]))
                if action == "merged":
                    base_request = updated
                    updated = None
            else:
                action, updated, entry = observe_request(request, history=history)
        except ObservationBudgetExceeded as exc:
            # Keep original failed/pending facts, including the exact raw receipt.
            # Deferred is an additional unavailable observation, not success.
            active.append(request)
            deferred += 1
            budget_error = str(exc)
            continue
        except RuntimeError as exc:
            updated = dict(request)
            delegated = is_delegated_request(request)
            refused = str(exc).startswith(("stale delegation:", "delegated merge refused:", "delegated merge requires"))
            updated["state"] = "merge-pending" if delegated and not refused and request.get("state") == "merge-pending" else "unavailable"
            updated["lastObservation"] = {
                "runId": None,
                "runUrl": None,
                "branch": request.get("targetBranch"),
                "headSha": None,
                "status": ("merge-refused" if refused else "merge-observation-unavailable") if delegated else None,
                "conclusion": None,
                "observedAt": now_iso(),
                "error": str(exc),
                "checks": [],
            }
            action = "retained"
            entry = history_from_observation(updated, updated["lastObservation"]) if delegated else None
        if updated:
            before, after = request.get("lastObservation"), updated.get("lastObservation")
            if (isinstance(before, dict) and isinstance(after, dict) and before.get("runId") is not None
                    and before.get("runId") == after.get("runId") and before.get("headSha") == after.get("headSha")):
                updated["lastObservation"] = retain_remote_ci_extensions(before, after, "observation")
        if entry is not None:
            for observed_entry in entry if isinstance(entry, list) else [entry]:
                if action == "success-cleared" and request.get("kind") == "base" and observed_entry.get("conclusion") == "success":
                    for feature in source_active:
                        if (isinstance(feature, dict) and feature_superseded_by_base(feature, request)
                            and pr_record_merged(metadata, feature)
                            and base_success_covers_feature(feature, request, observed_entry, history)):
                            observed_entry["requestIds"].append(feature["requestId"])
                if request.get("requestId") in diagnostics and any(
                    {key: value for key, value in saved.items() if key != "observedAt"}
                    == {key: value for key, value in observed_entry.items() if key != "observedAt"}
                    for saved in history
                ):
                    continue  # A refused repair must not refresh away original raw receipts.
                history = dedupe_history(history, observed_entry)
        if action == "success-cleared":
            resolved += 1
            continue
        if action == "merged":
            resolved += 1
            if base_request is not None:
                active.append(base_request)
            continue
        assert updated is not None
        if request.get("requestId") in diagnostics and updated.get("lastObservation"):
            updated = copy.deepcopy(updated)
            updated["lastObservation"]["error"] = diagnostics[request["requestId"]]
        old_observation = request.get("lastObservation") or {}
        new_observation = updated.get("lastObservation") or {}
        if (old_observation and {k: v for k, v in old_observation.items() if k != "observedAt"}
            == {k: v for k, v in new_observation.items() if k != "observedAt"}):
            updated = {**updated, "lastObservation": old_observation}
        active.append(updated)
    active, covered_features = remove_superseded_feature_requests(metadata, active, history)
    resolved += covered_features
    remote_ci["activeRequests"] = active
    remote_ci["runHistory"] = history
    failed = sum(isinstance(item, dict) and item.get("state") == "failed" for item in active)
    unavailable = sum(isinstance(item, dict) and item.get("state") == "unavailable" for item in active)
    merge_pending = sum(isinstance(item, dict) and item.get("state") == "merge-pending" for item in active)
    validator.validate(metadata, profile="active")
    with operation_lock(path, name="remote-ci-control.lock"):
        changed = atomic_write_if_changed(path, original, metadata, observation_only=request_id is None,
                                          expected_identity=target_identity)
    result = {"path": str(path), "changed": changed, "active": len(active), "resolved": resolved, "failed": failed, "unavailable": unavailable + deferred, "mergePending": merge_pending}
    result["requestDiagnostics"] = request_diagnostics(active, history)
    if budget_error:
        result["error"] = budget_error
    return result


@provider_cached
@workspace_observation
def observe_workspace_result(root: Path, *, allow_merge: bool = False) -> dict[str, Any]:
    # Share identical evidence queries across tasks only for this invocation.
    # Fresh merge reads bypass this cache; checked mutations still invalidate it.
    root = root.resolve()
    if not root.is_dir():
        raise RuntimeError(f"workspace root is not a directory: {root}")
    results = []
    delegations = []
    paths = sorted(root.glob("epics/*/T*/kanban.json"))
    cursor = _DETAIL_STORE.cursor if _DETAIL_STORE else None
    if cursor and any(str(path.relative_to(root)) == cursor for path in paths):
        start = next(index for index, path in enumerate(paths) if str(path.relative_to(root)) == cursor)
        paths = paths[start:] + paths[:start]
    last_attempted = None
    for index, path in enumerate(paths):
        if _OBSERVATION_BUDGET:
            _OBSERVATION_BUDGET.begin_task()
            if _OBSERVATION_BUDGET.deadline > time.monotonic():
                last_attempted = index
        try:
            path.resolve().relative_to(root / "epics")
            result = observe_kanban(path, allow_merge=allow_merge)
            if not allow_merge and not result.get("error"):
                metadata = json.loads(path.read_text())
                for request in (metadata.get("remoteCi") or {}).get("activeRequests", []):
                    control = request.get("mergeDelegation") or {}
                    if isinstance(request, dict) and request.get("state") == "merge-pending" and control.get("state") == "granted":
                        delegations.append({"taskPath": str(path.parent.resolve()), "requestId": request["requestId"],
                                            "expectedHead": request["requiredSha"], "expectedGeneration": str(control["generation"])})
            results.append(result)
        except (OSError, ValueError, RuntimeError, KeyError, TypeError, AttributeError) as exc:
            results.append({"path": str(path), "changed": False, "active": 0, "resolved": 0, "failed": 0, "unavailable": 1, "mergePending": 0, "error": str(exc)})
    # Rotate only when a budget was hit; normal complete sweeps keep stable order.
    if _DETAIL_STORE and _DETAIL_STORE.fd is not None and last_attempted is not None:
        exhausted = any("budget" in str(item.get("error", "")) for item in results)
        next_cursor = str(paths[(last_attempted + 1) % len(paths)].relative_to(root)) if exhausted else None
        _DETAIL_STORE.dirty |= next_cursor != _DETAIL_STORE.cursor
        _DETAIL_STORE.cursor = next_cursor
    results.sort(key=lambda item: item["path"])
    summary = {
        "workspace": str(root),
        "tasks": len(results),
        "changed": sum(1 for item in results if item["changed"]),
        "active": sum(item["active"] for item in results),
        "resolved": sum(item["resolved"] for item in results),
        "failed": sum(item["failed"] for item in results),
        "unavailable": sum(item["unavailable"] for item in results),
        "mergePending": sum(item.get("mergePending", 0) for item in results),
        "items": results,
    }
    if not allow_merge:
        summary["delegations"] = delegations
    return summary


def observe_workspace(args: argparse.Namespace) -> int:
    print(json.dumps(observe_workspace_result(args.workspace), sort_keys=True))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    reg = sub.add_parser("register")
    reg.add_argument("--task", type=Path, required=True)
    reg.add_argument("--kind", choices=["feature", "base"], required=True)
    reg.add_argument("--repo-label")
    reg.add_argument("--repository", required=True, help="GitHub owner/name")
    reg.add_argument("--workflow-name")
    reg.add_argument("--workflow-path")
    reg.add_argument("--workflow-id")
    reg.add_argument("--required-check", action="append", default=[])
    reg.add_argument("--target-branch")
    reg.add_argument("--target-ref", required=True)
    reg.add_argument("--required-sha", required=True)
    reg.add_argument("--pr-number", type=int)
    reg.add_argument("--pr-url")
    reg.add_argument("--registered-at", required=True)
    reg.add_argument("--state", choices=["pending", "merge-pending", "failed", "unavailable"], default="pending")
    reg.set_defaults(func=register)

    pr = sub.add_parser("register-pr-json")
    pr.add_argument("--task", type=Path, required=True)
    pr.add_argument("--pr-json", type=Path, required=True)
    pr.add_argument("--kind", choices=["feature", "base"], required=True)
    pr.add_argument("--repo-label")
    pr.add_argument("--repo-path")
    pr.add_argument("--registered-at")
    pr.add_argument("--state", choices=["pending", "merge-pending", "failed", "unavailable"], default="pending")
    pr.set_defaults(func=register_pr_json)

    obs = sub.add_parser("observe")
    obs.add_argument("--workspace", type=Path, required=True)
    obs.set_defaults(func=observe_workspace)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except RemoteCiBusy as exc:
        if args.command not in {"register", "register-pr-json"}:
            raise  # Other command/observer error contracts remain unchanged.
        print(json.dumps(exc.diagnostic(), sort_keys=True))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
