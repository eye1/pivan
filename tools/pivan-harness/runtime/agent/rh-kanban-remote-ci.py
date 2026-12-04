#!/usr/bin/env python3
"""Task-triggered protected-branch monitoring and narrow legacy adapters.

Ordinary registration/observation use the durable workspace branch-health owner;
no historical task alarm sweep, retrospective repair or lifecycle mutation runs.
Explicit saved hosted-coverage enrollment retains its schema-v1 proof adapter.
Historical merge controls support inspection/revocation only, never execution.
"""
from __future__ import annotations

import argparse
import copy
from collections.abc import Iterator
import fcntl
from contextlib import contextmanager, nullcontext
import importlib.util
import json
import os
import re
import sys
from pathlib import Path
from typing import Any

PR_URL_RE = re.compile(r"^https://github\.com/([^/]+)/([^/]+)/pull/(\d+)$")
TIMESTAMP_RE = r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$"
_VALIDATOR_CACHE = None
sys.path.insert(0, str(Path(__file__).resolve().parent))
from task_scratch import WORKSPACE_SCRATCH_DIR
import remote_ci_attempts as attempts
import remote_ci_observation as observation
from remote_ci_observation import (
    PENDING_STATUSES, _gh_json, alarm_outcome_passed, candidate_runs, first_nonempty, gh_json,
    history_from_observation, is_delegated_request, now_iso, observation_from_run, observe_request,
    proven_empty_adverse, provider_cached, provider_creation_precedes, receipt_is_adverse,
    replacement_run_matches_request, request_target_branch, required_check_failed, retained_provider_run,
    run_id, run_sort_key, run_terminal_failure, run_terminal_success,
)
from remote_ci_receipt_compat import (
    deterministic_request_id, repository_equal, retired_request_identity, workflow_equal,
)


def load_validator():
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
    identity = path.parent.stat(follow_symlinks=False)
    identity = expected_identity or (identity.st_dev, identity.st_ino)
    with task_completion.kanban_writer(path.parent):
        task_completion.unchanged(path.parent, {}, identity=identity)
        current_bytes = task_completion.read_regular(path)
        current_text = current_bytes.decode("utf-8")
        if current_text != original_text:
            original, current = json.loads(original_text), json.loads(current_text)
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
    return bool(all(left.get(key) == right.get(key) for key in
                    ("epicId", "taskId", "kind", "targetRef", "requiredSha"))
                and set(left.get("requiredChecks") or []) == set(right.get("requiredChecks") or [])
                and repository_equal(left.get("repository"), right.get("repository"))
                and workflow_equal(left.get("workflow"), right.get("workflow"))
                and (left.get("pullRequest") == right.get("pullRequest")
                     or pull_request_equal(left.get("pullRequest"), right.get("pullRequest")))
                and request_target_branch(left) == request_target_branch(right))


def enrollment_workflow(left: dict[str, Any], right: dict[str, Any], repository: dict[str, Any]) -> dict[str, Any] | None:
    keys = ("name", "path", "id")
    if any(left.get(key) and right.get(key) and left[key] != right[key] for key in keys):
        return None
    if any(left.get(key) != value for key, value in right.items() if key not in keys):
        return None
    merged = {**right, **left}
    for key in keys:
        merged[key] = left.get(key) or right.get(key)
    if left == right or any(left.get(key) and left.get(key) == right.get(key) for key in ("path", "id")):
        return merged
    try:
        raw = observation.gh_json(["api", f"repos/{repository['owner']}/{repository['name']}/actions/workflows?per_page=100&page=1"])
        workflows = raw.get("workflows") if isinstance(raw, dict) else None
        if (not isinstance(workflows, list) or type(raw.get("total_count")) is not int
                or raw["total_count"] != len(workflows) or len(workflows) > 100):
            return None
        if (any(not isinstance(item, dict) or type(item.get("id")) is not int or item["id"] <= 0
                or any(not isinstance(item.get(key), str) or not item[key].strip() for key in ("name", "path"))
                for item in workflows)
                or len({item["id"] for item in workflows}) != len(workflows)
                or len({item["path"] for item in workflows}) != len(workflows)):
            return None
        def matches(workflow, supplied):
            return (isinstance(workflow, dict) and all(workflow.get(key) is not None for key in keys)
                    and all(not supplied.get(key) or str(workflow[key]) == supplied[key] for key in keys))
        a = [item for item in workflows if matches(item, left)]
        b = [item for item in workflows if matches(item, right)]
        if len(a) != 1 or len(b) != 1 or a[0] != b[0]:
            return None
        return merged
    except (RuntimeError, KeyError, TypeError, ValueError):
        return None


def enroll_base_request(active: list[dict[str, Any]], request: dict[str, Any], *,
                        canonical_identity: tuple[str, str, str, str] | None = None) -> dict[str, Any]:
    if request.get("kind") != "base":
        for existing in active:
            if semantic_request_equal(existing, request):
                return existing
        active.append(request)
        return request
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
        workflow = enrollment_workflow(existing["workflow"], request["workflow"], request["repository"])
        if workflow is None:
            continue
        checks = existing["requiredChecks"]
        if not set(request["requiredChecks"]) <= set(checks):
            checks = sorted(set(checks) | set(request["requiredChecks"]))
        if checks != existing["requiredChecks"] or workflow != existing["workflow"]:
            existing.setdefault("enrollmentIdentity", {"version": 1, **copy.deepcopy({
                key: existing[key] for key in ("repository", "workflow", "requiredChecks")})})
            existing["requiredChecks"] = checks
            existing["workflow"] = workflow
        return existing
    active.append(request)
    return request


def enroll_request(metadata: dict[str, Any], request: dict[str, Any], *, kanban_path: Path | None = None) -> tuple[dict[str, Any], bool]:
    remote = metadata.setdefault("remoteCi", {"activeRequests": [], "runHistory": []})
    active = remote["activeRequests"]
    canonical_identity = task_identity(kanban_path) if kanban_path is not None else None
    count = len(active)
    chosen = enroll_base_request(active, request, canonical_identity=canonical_identity)
    if len(active) > count:
        retired_id = retired_request_id(chosen, remote["runHistory"], metadata)
        if retired_id is not None:
            active.pop()
            return {**chosen, "requestId": retired_id}, True
    return chosen, False


def retired_request_id(request: dict[str, Any], history: list[dict[str, Any]],
                       metadata: dict[str, Any]) -> str | None:
    for index, entry in enumerate(history):
        if not isinstance(entry, dict) or entry.get("status") != "completed" or entry.get("conclusion") != "success":
            continue
        if (entry.get("epicId") != request.get("epicId") or entry.get("taskId") != request.get("taskId")
            or not repository_equal(entry.get("repository"), request.get("repository"))):
            continue
        identity = retired_request_identity(request, entry, history, enrollment_workflow)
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
        if any(i >= index or not history_success_covers_failure(item, entry, {rid},
                   {request_target_branch(request)}, request.get("requiredChecks") or [],
                   witnesses=[item for _, item in failures]) for i, item in failures):
            continue
        try:
            if entry.get("headSha") == request.get("requiredSha") and alarm_outcome_passed(
                request, entry, entry.get("checks") or [], [item for _, item in failures]
            )[0]:
                return rid
            if not failures:
                identity["requestId"] = rid
                action, _, proof = observe_request(identity)
                receipts = proof if isinstance(proof, list) else [proof]
                if action == "success-cleared" and any(isinstance(item, dict) and item.get("runId") == entry.get("runId") for item in receipts):
                    return rid
            elif alarm_outcome_passed(request, entry, entry.get("checks") or [], [item for _, item in failures])[0]:
                return rid
        except (RuntimeError, KeyError, TypeError, ValueError):
            continue
    return None


def upsert_request(kanban_path: Path, request: dict[str, Any]) -> dict[str, Any]:
    with operation_lock(kanban_path):
        return _upsert_request(kanban_path, request)


@provider_cached
def _upsert_request(kanban_path: Path, request: dict[str, Any]) -> dict[str, Any]:
    target = kanban_path.parent.stat(follow_symlinks=False)
    target_identity = target.st_dev, target.st_ino
    original_text = kanban_path.read_text()
    metadata = json.loads(original_text)
    load_validator().validate(metadata, profile="active")
    remote_ci = metadata.setdefault("remoteCi", {"activeRequests": [], "runHistory": []})
    if not {"activeRequests", "runHistory"} <= set(remote_ci):
        raise SystemExit("existing remoteCi domain is malformed; run kanban-json-validate for diagnostics")
    active = remote_ci["activeRequests"]
    if not isinstance(active, list):
        raise SystemExit("remoteCi.activeRequests must be an array")
    request, retired = enroll_request(metadata, request, kanban_path=kanban_path)
    if retired:
        current_target = kanban_path.parent.stat(follow_symlinks=False)
        if (current_target.st_dev, current_target.st_ino) != target_identity:
            raise SystemExit("refusing retired enrollment receipt: task directory changed during registration")
        if kanban_path.read_text() != original_text:
            raise SystemExit(f"refusing to overwrite concurrently changed kanban.json: {kanban_path}")
        return {"changed": False, "requestId": request["requestId"], "kanban": str(kanban_path), "resolved": True}
    if request.get("kind") == "base":
        active[:], _ = remove_superseded_feature_requests(metadata, active, remote_ci["runHistory"])
    active.sort(key=lambda item: item.get("requestId", "") if isinstance(item, dict) else "")
    validator = load_validator()
    validator.validate(metadata, profile="active")
    with operation_lock(kanban_path, name="remote-ci-control.lock"):
        changed = atomic_write_if_changed(kanban_path, original_text, metadata, expected_identity=target_identity)
    return {"changed": changed, "requestId": request["requestId"], "kanban": str(kanban_path)}


def register(args: argparse.Namespace) -> int:
    kanban_path = resolve_kanban(args.task).resolve()
    task_identity(kanban_path)
    if not args.required_sha.strip():
        raise SystemExit("required SHA is missing; refusing to invent revision attribution")
    metadata = json.loads(kanban_path.read_text())
    load_validator().validate(metadata, profile="active")
    from terminal_gate_facts import owner as gate_owner
    hosted_gate = gate_owner("rh-kanban-terminal-state").kanban_requires_hosted_ci_gate(metadata)
    request = normalize_request(args, kanban_path) if hosted_gate else None
    import branch_health
    association = {"taskPath": str(kanban_path.parent), "pr": args.pr_number,
                   "prUrl": args.pr_url, "base": request_target_branch({"targetBranch": args.target_branch, "targetRef": args.target_ref}),
                   "revision": args.required_sha if args.kind == "base" else None,
                   "kind": "delivery" if args.pr_number else "requested-revision"}
    result = branch_health.register(kanban_path.parents[3], args.repository, association)
    if request is not None:
        result = upsert_request(kanban_path, request)
    print(json.dumps({**result, "kanban": str(kanban_path)}, sort_keys=True))
    return 0


def pr_items(path: Path) -> list[dict[str, Any]]:
    raw = json.loads(path.read_text())
    items = raw if isinstance(raw, list) else [raw]
    return [item for item in items if isinstance(item, dict)]


def check_items(item: dict[str, Any]) -> list[dict[str, Any]]:
    raw = item.get("statusCheckRollup") or item.get("checks") or []
    if isinstance(raw, dict):
        raw = raw.get("nodes", [])
    return [check for check in raw if isinstance(check, dict)] if isinstance(raw, list) else []


def workflow_from_repo(repo_path: Path | None, workflow_name: str | None = None) -> dict[str, str | None]:
    if repo_path is None:
        return {"name": None, "path": None, "id": None}
    workflow_root = repo_path / ".github" / "workflows"
    if not workflow_root.is_dir():
        return {"name": None, "path": None, "id": None}
    candidates = []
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
        if workflow_name is None or name == workflow_name:
            candidates.append({"name": name, "path": str(workflow_path.relative_to(repo_path)), "id": None})
    if len(candidates) == 1:
        return candidates[0]
    return {"name": workflow_name, "path": None, "id": None}


def workflow_from_pr(item: dict[str, Any], repo_path: Path | None) -> dict[str, str | None]:
    names = {name for check in check_items(item)
             if (name := first_nonempty(check.get("workflowName"), check.get("workflow")))}
    if len(names) > 1:
        raise SystemExit("multiple PR workflow identities require explicit per-workflow enrollment")
    name = next(iter(names), None)
    workflow = workflow_from_repo(repo_path, name)
    if name:
        workflow["name"] = name
    return workflow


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


def enrolled_workflow_requests(kanban_path: Path, owner: str, name: str) -> Iterator[dict[str, Any]]:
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
            yield request


def has_enrolled_workflow(kanban_path: Path, owner: str, name: str) -> bool:
    return any(enrolled_workflow_requests(kanban_path, owner, name))


def enrolled_pr_contract(
    kanban_path: Path,
    owner: str,
    name: str,
    *, pull_request: dict[str, Any],
) -> tuple[dict[str, str | None], list[str]] | None:
    contracts = []
    for request in enrolled_workflow_requests(kanban_path, owner, name):
        if pull_request_equal(request.get("pullRequest"), pull_request):
            checks = request.get("requiredChecks")
            contracts.append((dict(request["workflow"]), list(checks) if isinstance(checks, list) else []))
    if not contracts:
        return None
    workflow, checks = contracts[0]
    for candidate, required in contracts[1:]:
        merged = enrollment_workflow(workflow, candidate, {"owner": owner, "name": name})
        if merged is None:
            raise SystemExit("ambiguous enrolled PR workflows; supply explicit per-workflow enrollment")
        workflow, checks = merged, sorted(set(checks) | set(required))
    return workflow, checks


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
            raise SystemExit("ambiguous PR allocation base; reconcile the exact repository/feature branch")
    return first_nonempty(matching[0].get("baseBranch")) if matching else None


def pr_record_merged(metadata: dict[str, Any], request: dict[str, Any]) -> bool:
    item = matching_pr_record(metadata, request)
    state = str(item.get("state") or "").lower() if isinstance(item, dict) else ""
    return "merged" in state


def success_history_supersedes_feature(metadata: dict[str, Any], feature: dict[str, Any], history: list[dict[str, Any]]) -> bool:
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
        if not alarm_outcome_passed(feature, entry, entry.get("checks") or [],
                                   [failed for _, failed in failed_history])[0]:
            continue
        if failed_history and not all(index < success_index and history_success_covers_failure(
            failed, entry, {feature["requestId"]}, {base_branch}, feature.get("requiredChecks") or [],
            witnesses=[failed for _, failed in failed_history]
        ) for index, failed in failed_history):
            continue
        return True
    return False


def history_success_covers_failure(failed: dict[str, Any], success: dict[str, Any], contracts: set[str],
                                  branches: set[str], checks: list[str], *,
                                  witnesses: list[dict[str, Any]] | None = None) -> bool:
    return bool(success.get("status") == "completed" and success.get("conclusion") == "success"
                and success.get("runId") is not None and failed.get("runId") is not None
                and (success.get("runId") != failed.get("runId") or same_run_history_order(failed, success))
                and success.get("headSha")
                and success.get("epicId") == failed.get("epicId") and success.get("taskId") == failed.get("taskId")
                and repository_equal(success.get("repository"), failed.get("repository"))
                and workflow_equal(success.get("workflow"), failed.get("workflow"))
                and contracts & set(success.get("requestIds") or []) and success.get("branch") in branches
                and alarm_outcome_passed({"repository": success.get("repository"), "workflow": success.get("workflow"),
                                             "requiredChecks": checks, "targetBranch": success.get("branch"),
                                             "kind": "base" if failed.get("branch") == success.get("branch") else "feature",
                                             "requiredSha": failed.get("headSha")}, success,
                                            success.get("checks") or [], witnesses if witnesses is not None else [failed])[0]
                and not required_check_failed(success.get("checks") or []))


def same_run_history_order(failed: dict[str, Any], success: dict[str, Any]) -> bool:
    if attempts.attempt(success) is None:
        return False
    try:
        raw = attempts.provider_run(observation.gh_json, success["repository"], success)
        current = attempts.manifest(raw)
        if not attempts.same_jobs(success.get("checks") or [], attempts.jobs(observation.gh_json, success["repository"], raw)):
            return False
        original = attempts.associate(observation.gh_json, success["repository"], failed, current)
        return attempts.precedes(original, current)
    except (RuntimeError, KeyError, TypeError, ValueError):
        return False


def scoped_retained_failures(request: dict[str, Any], success: dict[str, Any],
                             failures: list[tuple[int, dict[str, Any]]]) -> list[tuple[int, dict[str, Any]]]:
    coverage = success.get("coverage") or {}
    if request.get("kind") != "base" or coverage.get("requiredSha") != request.get("requiredSha"):
        return failures
    try:
        runs = observation.candidate_runs(request)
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
        import branch_health
        from terminal_gate_facts import owner as gate_owner
        metadata = json.loads(kanban_path.read_text())
        load_validator().validate(metadata, profile="active")
        association = {"taskPath": str(kanban_path.parent.resolve()), "pr": item.get("number"),
                       "prUrl": item.get("url"), "base": item.get("baseRefName"),
                       "revision": merge_commit_sha(item) if args.kind == "base" else None, "kind": "delivery"}
        enrollment = branch_health.register(kanban_path.resolve().parents[3], f"{owner}/{name}", association)
        if not gate_owner("rh-kanban-terminal-state").kanban_requires_hosted_ci_gate(metadata):
            outputs.append({**enrollment, "kanban": str(kanban_path)})
            continue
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
            existing_contract = enrolled_pr_contract(kanban_path, owner, name,
                pull_request={"number": number, "url": item.get("url")})
            if existing_contract is None:
                raise SystemExit("Repository monitoring enrolled; explicit hosted-CI gate still requires a provider-bound workflow contract")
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


def pr_view_for_request(request: dict[str, Any], *, fresh: bool = True, handoff: bool = False) -> dict[str, Any]:
    pull_request = request.get("pullRequest") if isinstance(request.get("pullRequest"), dict) else {}
    number = pull_request.get("number")
    selector = str(number) if number is not None else first_nonempty(pull_request.get("url"))
    if not selector:
        raise RuntimeError("merge-pending request has no pull request identity")
    query = observation._gh_json if fresh else observation.gh_json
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


def merge_request(metadata: dict[str, Any], request_id: str) -> dict[str, Any]:
    matches = [item for item in (metadata.get("remoteCi") or {}).get("activeRequests", []) if item.get("requestId") == request_id]
    if len(matches) != 1:
        raise RuntimeError("stale delegation: exact remote request missing or duplicated")
    return matches[0]


def merge_control(path: Path, request_id: str, action: str, expected_head: str,
                  base_branch: str, generation: int, origin: str | None = None,
                  message_id: str | None = None) -> dict[str, Any]:
    if action == "grant":
        raise RuntimeError("Unattended merge grants retired; use checked foreground delivery")
    if action not in {"inspect", "revoke"}:
        raise RuntimeError("Unsupported merge control action")
    if action != "inspect" and origin not in {"ui", "chat"}:
        raise RuntimeError("Merge control requires a genuine native operator action")
    with (nullcontext() if action == "inspect" else operation_lock(path, name="remote-ci-control.lock")):
        original = path.read_text()
        metadata = json.loads(original)
        load_validator().validate(metadata, profile="active")
        request = merge_request(metadata, request_id)
        identity = {**request, "state": "merge-pending"}
        validate_delegation_identity(path, identity)
        control = request.get("mergeDelegation")
        current_generation = control["generation"] if control else 0
        if action != "inspect":
            if current_generation != generation or request["requiredSha"] != expected_head:
                raise RuntimeError("stale delegation: displayed generation/head changed; inspect before deciding again")
            if control and base_branch != control["baseBranch"]:
                raise RuntimeError("stale delegation: displayed base branch changed")
            history = list(control["history"]) if control else []
            history.append({"generation": current_generation + 1, "action": action, "origin": origin,
                            "messageId": message_id, "at": now_iso()})
            control = {**(control or {}), "version": control["version"] if control else 1, "generation": current_generation + 1, "headSha": expected_head,
                       "baseBranch": base_branch, "state": "revoked",
                       "executionStartedAt": control["executionStartedAt"] if control else None, "history": history}
            request["mergeDelegation"] = control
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
                           "Unattended merge is retired; retained control is history, not executable authority. Foreground delivery owns any unmerged PR.",
                "control": control}


class RemoteCiBusy(RuntimeError):

    def __init__(self, path: Path, name: str):
        super().__init__("remote CI operation already in progress; retry observation before mutation")
        self.path = path
        self.name = name

    def diagnostic(self) -> dict[str, str]:
        return {"outcome": "busy", "reason": "remote-ci-lock-held",
                "kanban": str(self.path), "lock": self.name}


@contextmanager
def operation_lock(path: Path, *, name: str = "remote-ci-operation.lock"):
    path = path.resolve()
    epic_id, _, task_id, _ = task_identity(path)
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from task_resource_fence import admission
    from task_scratch import no_symlink_components
    root = path.parents[3]
    with admission(root):
        scratch = root / WORKSPACE_SCRATCH_DIR / epic_id / task_id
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


def observe_workspace_result(root: Path, *, allow_merge: bool = False, refresh_metadata: bool = False) -> dict[str, Any]:
    if allow_merge:
        raise RuntimeError("Unattended merge execution retired; observation only")
    import branch_health
    return branch_health.observe(root, refresh_metadata=refresh_metadata)


def observe_workspace(args: argparse.Namespace) -> int:
    print(json.dumps(observe_workspace_result(args.workspace, refresh_metadata=args.refresh_metadata), sort_keys=True))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="pivan-harness kanban-remote-ci", description=__doc__)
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
    obs.add_argument("--refresh-metadata", action="store_true", help="Refresh bounded monitoring scope within ordinary single-flight admission")
    obs.set_defaults(func=observe_workspace)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except RemoteCiBusy as exc:
        if args.command not in {"register", "register-pr-json"}:
            raise
        print(json.dumps(exc.diagnostic(), sort_keys=True))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
