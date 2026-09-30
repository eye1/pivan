#!/usr/bin/env python3
"""Register task-linked asynchronous remote CI requests in an existing Kanban task.

This helper is intentionally narrow: it only updates the optional top-level
remoteCi domain of an already-existing kanban.json, writes only on meaningful
registration changes, and leaves every lifecycle/lane/evidence field untouched.
"""
from __future__ import annotations

import argparse
import hashlib
import fcntl
from contextlib import contextmanager
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

PR_URL_RE = re.compile(r"^https://github\.com/([^/]+)/([^/]+)/pull/(\d+)$")
TIMESTAMP_RE = r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$"


def load_validator():
    runtime_root = Path(os.environ.get("PIVAN_HARNESS_RUNTIME_ROOT", Path(__file__).resolve().parents[1]))
    module_path = runtime_root / "agent" / "rh-kanban-json-validate.py"
    spec = importlib.util.spec_from_file_location("rh_kanban_json_validate_for_remote_ci", module_path)
    if spec is None or spec.loader is None:
        raise SystemExit(f"could not load validator at {module_path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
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
        "requiredChecks": required_checks,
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


def atomic_write_if_changed(path: Path, original_text: str, metadata: dict[str, Any]) -> bool:
    if isinstance(metadata.get("scheduler"), dict):
        metadata["scheduler"].pop("deadline", None)
    rendered = json.dumps(metadata, indent=2, ensure_ascii=False) + "\n"
    if rendered == original_text:
        return False
    from task_state_io import compare_replace
    try:
        compare_replace(path, original_text, rendered)
    except ValueError as error:
        raise SystemExit(f"refusing to overwrite concurrently changed kanban.json: {path}: {error}") from error
    return True


def upsert_request(kanban_path: Path, request: dict[str, Any]) -> dict[str, Any]:
    original_text = kanban_path.read_text()
    metadata = json.loads(original_text)
    remote_ci = metadata.setdefault("remoteCi", {"activeRequests": [], "runHistory": []})
    if set(remote_ci) != {"activeRequests", "runHistory"}:
        raise SystemExit("existing remoteCi domain is malformed; run kanban-json-validate for diagnostics")
    active = remote_ci["activeRequests"]
    if not isinstance(active, list):
        raise SystemExit("remoteCi.activeRequests must be an array")
    for index, existing in enumerate(active):
        if isinstance(existing, dict) and existing.get("requestId") == request["requestId"]:
            merged = dict(existing)
            # Preserve actionable failure/unavailable observation if the same request is re-registered.
            for key in ("registeredAt", "lastObservation", "state"):
                request[key] = merged.get(key, request[key])
            active[index] = request
            break
    else:
        active.append(request)
    if request.get("kind") == "base":
        active[:], _ = remove_superseded_feature_requests(metadata, active)
    # Keep active requests stable for deterministic diffs.
    active.sort(key=lambda item: item.get("requestId", "") if isinstance(item, dict) else "")
    validator = load_validator()
    validator.validate(metadata, profile="active")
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
        and left.get("owner") == right.get("owner")
        and left.get("name") == right.get("name")
    )


def workflow_equal(left: dict[str, Any] | None, right: dict[str, Any] | None) -> bool:
    if not isinstance(left, dict) or not isinstance(right, dict):
        return False
    return (any(left.get(key) and left.get(key) == right.get(key) for key in ("path", "name", "id"))
            and all(not left.get(key) or not right.get(key) or left[key] == right[key] for key in ("path", "name", "id")))


def pull_request_equal(left: dict[str, Any] | None, right: dict[str, Any] | None) -> bool:
    if not isinstance(left, dict) or not isinstance(right, dict):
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
    for repository in repositories if isinstance(repositories, list) else []:
        if not isinstance(repository, dict):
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


def success_history_supersedes_feature(metadata: dict[str, Any], feature: dict[str, Any], history: list[dict[str, Any]]) -> bool:
    if feature.get("kind") != "feature" or not pr_record_merged(metadata, feature):
        return False
    base_branch = request_base_branch(metadata, feature) or "main"
    for entry in history:
        if not isinstance(entry, dict):
            continue
        if str(entry.get("conclusion") or "").lower() not in SUCCESS_CONCLUSIONS:
            continue
        if first_nonempty(entry.get("branch")) != base_branch:
            continue
        if not repository_equal(feature.get("repository"), entry.get("repository")):
            continue
        if not workflow_equal(feature.get("workflow"), entry.get("workflow")):
            continue
        return True
    return False


def remove_superseded_feature_requests(
    metadata: dict[str, Any], active: list[Any], history: list[dict[str, Any]] | None = None
) -> tuple[list[Any], int]:
    from remote_ci_evidence import effective_history, failed
    current = effective_history(history or [])
    filtered: list[Any] = []
    removed = 0
    for request in active:
        covered = False
        if isinstance(request, dict) and request.get("kind") == "feature":
            has_failure = request.get("state") == "failed" or failed(request.get("lastObservation") or {}) or any(
                failed(row) and row.get("epicId") == request.get("epicId") and row.get("taskId") == request.get("taskId")
                and repository_equal(row.get("repository"), request.get("repository"))
                and workflow_equal(row.get("workflow"), request.get("workflow"))
                and (request.get("requestId") in (row.get("requestIds") or []) or row.get("branch") == request_target_branch(request))
                for row in current)
            # Preserve existing enrollment/retirement behavior when there is no
            # failure to suppress. A registered base request remains pending,
            # never provider-confirmed success or recovery authority.
            covered = not has_failure and (
                any(isinstance(base, dict) and feature_superseded_by_base(request, base) for base in active)
                or success_history_supersedes_feature(metadata, request, history or []))
            for row in [] if covered else current:
                coverage = row.get("coverage") or {}
                merge = coverage.get("merge") or {}
                covered = bool(merge.get("featureRequestId") == request.get("requestId")
                    and merge.get("featureSha") == request.get("requiredSha")
                    and merge.get("featureBranch") == request_target_branch(request)
                    and row.get("epicId") == request.get("epicId") and row.get("taskId") == request.get("taskId")
                    and repository_equal(row.get("repository"), request.get("repository"))
                    and workflow_equal(row.get("workflow"), request.get("workflow"))
                    and set(request.get("requiredChecks") or []).issubset({c.get("name") for c in row.get("checks", [])})
                    and (run_pending(row) or run_terminal_success(row))
                    and not any(str(c.get("conclusion") or "").lower() in FAILURE_CONCLUSIONS for c in row.get("checks", [])))
                if covered:
                    break
        if covered:
            removed += 1
        else:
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
    completed = subprocess.run(
        ["gh", *args],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"},
    )
    if completed.returncode != 0:
        raise RuntimeError(completed.stderr.strip() or completed.stdout.strip() or "gh command failed")
    try:
        return json.loads(completed.stdout or "null")
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"failed to parse gh JSON: {exc}") from exc


def gh_command(args: list[str]) -> subprocess.CompletedProcess[str]:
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


def run_sort_key(run: dict[str, Any]) -> tuple[str, int, int]:
    # Completion/update order can put a cancelled predecessor after its replacement.
    created_at = first_nonempty(run.get("createdAt"), run.get("created_at")) or ""
    return (str(created_at), run_id(run) or -1, run.get("attempt") or 0)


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
    data = gh_json(["run", "view", str(rid), "--repo", f"{repository['owner']}/{repository['name']}", "--json", "jobs"])
    jobs = data.get("jobs", []) if isinstance(data, dict) else []
    normalized = []
    required = set(required_checks)
    for job in jobs if isinstance(jobs, list) else []:
        if not isinstance(job, dict):
            continue
        name = first_nonempty(job.get("name")) or "Unnamed job"
        if required and name not in required:
            continue
        normalized.append({
            "name": name,
            "status": first_nonempty(job.get("status")),
            "conclusion": first_nonempty(job.get("conclusion")),
            "detailsUrl": first_nonempty(job.get("url"), job.get("htmlUrl")),
        })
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
    target_branch = request_target_branch(request)
    if not target_branch or run_branch(run) != target_branch:
        return False
    if head_sha == required_sha:
        return True
    if not head_sha:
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


def history_from_observation(request: dict[str, Any], observation: dict[str, Any]) -> dict[str, Any]:
    return {
        "runId": observation["runId"],
        "attempt": None,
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


def update_repository_pr_ci_from_success(metadata: dict[str, Any], request: dict[str, Any], entry: dict[str, Any] | None) -> bool:
    """Project provider-confirmed success into task PR metadata for terminal checks.

    The remote-CI domain remains the source evidence. This only retires stale
    human-facing `ci: pending` text for the exact task-linked PR after a
    successful observation, so a later verifier/finalizer can use canonical
    Kanban state without live PR JSON polling.
    """
    if not isinstance(entry, dict) or not run_terminal_success(entry):
        return False
    pull_request = request.get("pullRequest") if isinstance(request.get("pullRequest"), dict) else {}
    pr_number = pull_request.get("number")
    pr_url = first_nonempty(pull_request.get("url"))
    repository = request.get("repository") if isinstance(request.get("repository"), dict) else {}
    repo_label = first_nonempty(repository.get("label"), repository.get("name"))
    if pr_number is None and not pr_url:
        return False
    changed = False
    for repo in metadata.get("repositories") if isinstance(metadata.get("repositories"), list) else []:
        if not isinstance(repo, dict) or not isinstance(repo.get("pullRequests"), list):
            continue
        if repo_label and repo.get("name") not in {repo_label, repository.get("name")}:
            continue
        for item in repo["pullRequests"]:
            if not isinstance(item, dict):
                continue
            same_number = pr_number is not None and item.get("number") == pr_number
            same_url = bool(pr_url and item.get("url") == pr_url)
            if not (same_number or same_url):
                continue
            ci_text = str(item.get("ci") or "").strip().lower()
            if ci_text not in {"passed", "success", "green", "task-linked remote ci passed"}:
                item["ci"] = "task-linked remote CI passed"
                changed = True
            if entry.get("branch") and not repo.get("featureBranch") and request.get("kind") == "feature":
                repo["featureBranch"] = entry["branch"]
                changed = True
    return changed


def dedupe_history(history: list[dict[str, Any]], entry: dict[str, Any], cap: int = 20) -> list[dict[str, Any]]:
    key = (entry.get("runId"), entry.get("attempt"), tuple(entry.get("requestIds") or []), entry.get("conclusion"), entry.get("status"))
    retained = []
    for item in history:
        item_key = (item.get("runId"), item.get("attempt"), tuple(item.get("requestIds") or []), item.get("conclusion"), item.get("status"))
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
        "--json", "databaseId,url,headSha,headBranch,status,conclusion,workflowName,name,displayTitle,createdAt,updatedAt,attempt",
    ]
    data = gh_json(args)
    return sorted(data, key=run_sort_key, reverse=True) if isinstance(data, list) else []


def observe_request(request: dict[str, Any], *, history_out=None, previous=None) -> tuple[str, dict[str, Any] | None, dict[str, Any] | None]:
    # Provider-scoped raw history and effective coverage have separate ownership.
    from remote_ci_evidence import effective_history, failed
    runs = candidate_runs(request)
    observations = []
    coverage_errors = []
    for run in runs:
        if not isinstance(run, dict):
            continue
        head_sha = run_head_sha(run)
        if run_branch(run) != request_target_branch(request):
            continue
        expected_name = request["workflow"].get("name")
        if expected_name and run.get("workflowName") and run["workflowName"] != expected_name:
            continue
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
        checks = relevant_checks(request["repository"], run, request.get("requiredChecks") or [])
        allow_missing_required_checks = bool(
            request.get("kind") == "base"
            and run_terminal_success(run)
            and head_sha
            and head_sha != request.get("requiredSha")
        )
        observation = observation_from_run(request, run, checks)
        entry = history_from_observation(request, observation)
        entry["attempt"] = run.get("attempt") if isinstance(run.get("attempt"), int) else None
        created = first_nonempty(run.get("createdAt"), run.get("created_at"))
        if created:
            entry["coverage"] = {"version": 1, "requiredSha": request["requiredSha"],
                                 "createdAt": created, "requiredChecks": request.get("requiredChecks") or []}
        passed = required_checks_passed(checks, request.get("requiredChecks") or [], run,
                                        allow_missing_required_checks=allow_missing_required_checks)
        observations.append((entry, observation, passed))
    updated = dict(request)
    if observations:
        fresh_entries = [item[0] for item in observations]
        prior = [row for row in previous or [] if request["requestId"] in (row.get("requestIds") or [])]
        current = effective_history([item[0] for item in observations] + prior)
        # Do not regress a completed attempt to pending after a stale provider list.
        for row in prior:
            if row in current and not any(item[0] == row for item in observations):
                passed = required_checks_passed(row.get("checks") or [], request.get("requiredChecks") or [], row)
                observations.append((row, {key: row.get(key) for key in ("runId", "runUrl", "branch", "headSha", "status", "conclusion", "observedAt", "checks")} | {"error": None}, passed))
        # Failure wins only when it remains independently current. Missing coverage
        # cannot clear a failure; pending is never a fabricated successful result.
        chosen = next((item for item in observations if item[0] in current and failed(item[0])), None)
        if chosen is None:
            chosen = next((item for item in observations if item[0] in current), None)
        entry, observation, passed = chosen
        if history_out is not None:
            history_out.extend(fresh_entries)
        if passed:
            return "success-cleared", None, entry
        updated["state"] = "failed" if failed(entry) else "pending"
        updated["lastObservation"] = observation
        return "retained", updated, entry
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


def pr_view_for_request(request: dict[str, Any]) -> dict[str, Any]:
    pull_request = request.get("pullRequest") if isinstance(request.get("pullRequest"), dict) else {}
    number = pull_request.get("number")
    selector = str(number) if number is not None else first_nonempty(pull_request.get("url"))
    if not selector:
        raise RuntimeError("merge-pending request has no pull request identity")
    return gh_json([
        "pr",
        "view",
        selector,
        "--repo",
        f"{request['repository']['owner']}/{request['repository']['name']}",
        "--json",
        "number,url,state,mergedAt,mergeCommit,headRefName,baseRefName,headRefOid,isDraft,reviewDecision,statusCheckRollup",
    ])


def merge_coverage_receipt(base: dict[str, Any], active: list[dict[str, Any]], history=None) -> dict[str, str] | None:
    features = [feature for feature in active if feature_superseded_by_base(feature, base)]
    # Retired feature requests leave raw history. Reconstruct only the source
    # contract needed for an authoritative provider PR head/merge comparison.
    for row in history or []:
        coverage = row.get("coverage") or {}
        if (coverage.get("version") == 1 and row.get("epicId") == base.get("epicId")
                and row.get("taskId") == base.get("taskId")
                and repository_equal(row.get("repository"), base.get("repository"))
                and workflow_equal(row.get("workflow"), base.get("workflow"))
                and row.get("branch") and row["branch"] != request_target_branch(base)):
            for request_id in row.get("requestIds") or []:
                features.append({"requestId": request_id, "requiredSha": coverage.get("requiredSha"), "targetBranch": row["branch"]})
    if not features:
        return None
    pr = pr_view_for_request(base)
    if (str(pr.get("state") or "").lower() != "merged"
            or merge_commit_sha(pr) != base.get("requiredSha")
            or pr.get("baseRefName") != request_target_branch(base)
            or not pull_request_equal(base.get("pullRequest"), pr)):
        return None
    for feature in features:
        if (pr.get("headRefName") == request_target_branch(feature)
                and pr.get("headRefOid") == feature.get("requiredSha")):
            return {"featureRequestId": feature["requestId"], "featureSha": feature["requiredSha"],
                    "featureBranch": request_target_branch(feature), "mergeSha": base["requiredSha"],
                    "prUrl": pr["url"]}
    return None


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


def merge_refusal_is_pending_checks(text: str) -> bool:
    normalized = text.lower()
    return "status check" in normalized and any(word in normalized for word in ("pending", "expected", "waiting", "queued", "in progress"))


def build_base_request_from_pr(kanban_path: Path, feature: dict[str, Any], pr: dict[str, Any]) -> dict[str, Any]:
    workflow = feature.get("workflow") if isinstance(feature.get("workflow"), dict) else {"name": None, "path": None, "id": None}
    merge_sha = merge_commit_sha(pr)
    if not merge_sha:
        raise RuntimeError("merged PR metadata is missing merge commit SHA")
    base_branch = first_nonempty(pr.get("baseRefName")) or "main"
    return build_request(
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


def process_merge_pending_request(
    kanban_path: Path,
    metadata: dict[str, Any],
    request: dict[str, Any],
    history: list[dict[str, Any]],
    *,
    allow_merge: bool = True,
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
    validate_delegation_authority(metadata)
    if state != "OPEN" or pr.get("isDraft") or pr.get("reviewDecision") in {"REVIEW_REQUIRED", "CHANGES_REQUESTED"}:
        raise RuntimeError("delegated merge refused: PR is closed, draft, or requires review")
    if pr.get("headRefOid") != request.get("requiredSha") or pr.get("headRefName") != request.get("targetBranch"):
        raise RuntimeError("stale delegation: PR head changed; revalidate and register the new head")
    expected_base = request_base_branch(metadata, request)
    if expected_base and pr.get("baseRefName") != expected_base:
        raise RuntimeError("stale delegation: PR base changed; revalidate the target branch")
    current = json.loads(kanban_path.read_text())
    if current != metadata:
        raise RuntimeError("delegated merge refused: task authority changed during observation; reconcile before retry")
    failed_checks, pending_checks = pr_check_summary(pr)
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
    validate_delegation_evidence(kanban_path, metadata, request, pr)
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
    observation = request.get("lastObservation") or {}
    return request.get("state") == "merge-pending" or str(observation.get("status") or "").startswith("merge-")


def validate_delegation_authority(metadata: dict[str, Any]) -> None:
    # Match the supported frontend normalization of retained A3/PR-prep records.
    level = str(metadata.get("autonomyLevel") or "").strip().upper()
    autonomous = level == "A3" or any(alias in level for alias in ("PR-PREP", "PR PREP", "END-TO-END"))
    if metadata.get("modeType") != "Dispatcher-managed" or not autonomous:
        raise RuntimeError("delegated merge refused: current run does not authorize autonomous merge")
    if any(bool(value) for value in (metadata.get("hitlGates") or {}).values()):
        raise RuntimeError("delegated merge refused: a human gate is selected")
    scheduler = metadata.get("scheduler") or {}
    if scheduler.get("stopRequested") or scheduler.get("pauseRequested") or scheduler.get("runState") in {"failed", "blocked", "needs-operator"}:
        raise RuntimeError("delegated merge refused: current run is stopped or gated")
    stop_conditions = metadata.get("stopConditions") or []
    if any(re.search(r"merge.*approval|approval.*merge|manual.merge|human.merge", str(item), re.I) for item in stop_conditions):
        raise RuntimeError("delegated merge refused: current stop condition requires human merge approval")
    # Historical generic boilerplate is not a task exception (same interpretation
    # as buildTaskSpecificKanbanPolicy); a custom prohibition still wins.
    legacy_boilerplate = ("merge/deploy/release actions", "deploy; protected branch changes; bypass failed guardrails")
    prohibitions = [item for item in metadata.get("forbiddenActions") or []
                    if not str(item).strip().lower().startswith(legacy_boilerplate)]
    if any(re.search(r"merge|github|remote.mutation", str(item), re.I) for item in prohibitions):
        raise RuntimeError("delegated merge refused: current policy prohibits merge")
    for guard in metadata.get("guardrails") or []:
        if not isinstance(guard, dict):
            raise RuntimeError("delegated merge refused: malformed guardrail")
        status = guard.get("status") or ("passed" if guard.get("checked") else "not-started")
        if status not in {"passed", "not-required", "skipped"}:
            raise RuntimeError("delegated merge refused: unresolved guardrail")


def validate_delegation_evidence(path: Path, metadata: dict[str, Any], request: dict[str, Any], pr: dict[str, Any]) -> None:
    """Reuse existing evidence semantics; a request marker alone grants no merge."""
    policy_path = Path(__file__).with_name("rh-kanban-terminal-state.py")
    spec = importlib.util.spec_from_file_location("remote_ci_evidence_policy", policy_path)
    if spec is None or spec.loader is None:
        raise RuntimeError("delegated merge refused: packaged evidence policy unavailable")
    policy = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = policy
    spec.loader.exec_module(policy)
    checklist = path.with_name("checklist.md")
    checklist_text = checklist.read_text() if checklist.is_file() else ""
    evidence = "\n".join(str(metadata.get(key) or "") for key in ("handoffEvidence", "handoffNextAction"))
    scheduler = metadata.get("scheduler") or {}
    evidence += "\n" + str(scheduler.get("lastOutcome") or "")
    trace = path.with_name("trace.md")
    if trace.is_file():
        evidence += "\n" + trace.read_text()
    if not policy.local_ci_sufficient_close_evidence(metadata, evidence, checklist_text, ignore_hosted_ci_gate=True):
        raise RuntimeError("delegated merge refused: local validation, final smoke and release-note evidence are required")
    if policy.kanban_requires_hosted_ci_gate(metadata):
        checks = check_items(pr)
        seen = {first_nonempty(item.get("name"), item.get("context")) for item in checks}
        if not checks or not set(request.get("requiredChecks") or []).issubset(seen):
            raise RuntimeError("delegated merge refused: explicit hosted-CI gate lacks required check evidence")


@contextmanager
def operation_lock(path: Path):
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
        with (scratch / "remote-ci-operation.lock").open("a+") as handle:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise RuntimeError("remote CI operation already in progress; retry observation before mutation") from exc
            try:
                yield
            finally:
                fcntl.flock(handle, fcntl.LOCK_UN)


def observe_kanban(path: Path, *, allow_merge: bool = True, request_id: str | None = None,
                   expected_head: str | None = None) -> dict[str, Any]:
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
    with operation_lock(path):
        return _observe_kanban(path, allow_merge=allow_merge, request_id=request_id, expected_head=expected_head)


def _observe_kanban(path: Path, *, allow_merge: bool, request_id: str | None,
                    expected_head: str | None) -> dict[str, Any]:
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
    active = []
    history = remote_ci.get("runHistory") if isinstance(remote_ci.get("runHistory"), list) else []
    original_history = list(history)
    fresh_history = []
    source_active, superseded = remove_superseded_feature_requests(metadata, remote_ci["activeRequests"], history)
    resolved = superseded
    metadata_projection_changed = False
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
                action, updated, history = process_merge_pending_request(path, metadata, request, history, allow_merge=allow_merge)
                entry = None
                if action == "merged":
                    base_request = updated
                    updated = None
            else:
                observed_history = []
                action, updated, entry = observe_request(request, history_out=observed_history, previous=history)
                if request.get("kind") == "base" and observed_history:
                    receipt = merge_coverage_receipt(request, source_active, history)
                    if receipt:
                        for row in observed_history:
                            if "coverage" in row:
                                row["coverage"]["merge"] = receipt
                fresh_history.extend(observed_history)
                for observed_entry in observed_history:
                    history = dedupe_history(history, observed_entry)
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
            entry = None
        if entry is not None:
            history = dedupe_history(history, entry)
        if action == "success-cleared":
            resolved += 1
            if update_repository_pr_ci_from_success(metadata, request, entry):
                metadata_projection_changed = True
            continue
        if action == "merged":
            resolved += 1
            if base_request is not None:
                active.append(base_request)
            continue
        assert updated is not None
        active.append(updated)
    active, newly_covered = remove_superseded_feature_requests(metadata, active, history)
    resolved += newly_covered
    remote_ci["activeRequests"] = active
    remote_ci["runHistory"] = history
    failed = sum(isinstance(item, dict) and item.get("state") == "failed" for item in active)
    unavailable = sum(isinstance(item, dict) and item.get("state") == "unavailable" for item in active)
    merge_pending = sum(isinstance(item, dict) and item.get("state") == "merge-pending" for item in active)
    validator.validate(metadata, profile="active")
    changed = atomic_write_if_changed(path, original, metadata) or metadata_projection_changed
    from remote_ci_evidence import effective_history, supersedes, failed as is_failed
    current = effective_history(fresh_history)
    recovery_evidence = []
    for old in original_history:
        if not is_failed(old):
            continue
        replacements = [row for row in current if supersedes(row, old)]
        exact = [row for row in current if all(row.get(key) == old.get(key) for key in
                 ("runId", "attempt", "repository", "workflow", "branch", "headSha", "requestIds", "epicId", "taskId"))]
        for row in replacements or exact:
            recovery_evidence.append({"original": old, "effective": row,
                                      "decision": "failure" if is_failed(row) else "pending" if run_pending(row) else "success" if run_terminal_success(row) else "unknown"})
    return {"path": str(path), "changed": changed, "active": len(active), "resolved": resolved, "failed": failed, "unavailable": unavailable, "mergePending": merge_pending,
            "recoveryEvidence": recovery_evidence,
            "runHistory": history, "effectiveHistory": effective_history(history)}


def load_sibling(module_name: str, filename: str):
    path = Path(__file__).with_name(filename)
    spec = importlib.util.spec_from_file_location(module_name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"packaged helper unavailable: {filename}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def terminal_outcome_for_task(task_dir: Path) -> str | None:
    terminal = load_sibling("rh_kanban_terminal_state_for_remote_ci", "rh-kanban-terminal-state.py")
    result = terminal.verify(task_dir / "kanban.json", task_dir / "checklist.md")
    return result.outcome


def finalize_close_eligible_task(task_dir: Path) -> dict[str, Any]:
    finalizer = load_sibling("rh_task_finalize_for_remote_ci", "rh-task-finalize.py")
    ctx = finalizer.resolve_context(task_dir)
    result = finalizer.finalize(ctx, close_authorized=True)
    return {
        "outcome": result.outcome,
        "closure": result.closure,
        "acknowledgment": result.acknowledgment,
        "terminalResult": result.terminal_result,
        "blockers": result.blockers,
        "nextAction": result.next_action,
    }


def maybe_auto_finalize_success(path: Path, item: dict[str, Any], *, allow_merge: bool) -> dict[str, Any] | None:
    if allow_merge or not item.get("changed") or item.get("resolved", 0) <= 0:
        return None
    if item.get("failed") or item.get("unavailable") or item.get("mergePending") or item.get("active"):
        return None
    task_dir = path.parent
    outcome = terminal_outcome_for_task(task_dir)
    if outcome != "close-eligible":
        return {"outcome": "not-finalized", "terminalResult": outcome, "nextAction": "remote CI resolved; terminal verifier is not close-eligible"}
    finalized = finalize_close_eligible_task(task_dir)
    finalized["terminalResultBeforeFinalize"] = outcome
    return finalized


def observe_workspace_result(root: Path, *, allow_merge: bool = True) -> dict[str, Any]:
    root = root.resolve()
    if not root.is_dir():
        raise RuntimeError(f"workspace root is not a directory: {root}")
    results = []
    delegations = []
    for path in sorted(root.glob("epics/*/T*/kanban.json")):
        try:
            path.resolve().relative_to(root / "epics")
            result = observe_kanban(path, allow_merge=allow_merge)
            if not allow_merge and not result.get("error"):
                auto_finalize = maybe_auto_finalize_success(path, result, allow_merge=allow_merge)
                if auto_finalize is not None:
                    result["autoFinalize"] = auto_finalize
                metadata = json.loads(path.read_text())
                for request in (metadata.get("remoteCi") or {}).get("activeRequests", []):
                    if isinstance(request, dict) and request.get("state") == "merge-pending":
                        delegations.append({"taskPath": str(path.parent.resolve()), "requestId": request["requestId"], "expectedHead": request["requiredSha"]})
            results.append(result)
        except (OSError, ValueError, RuntimeError, KeyError, TypeError, AttributeError) as exc:
            results.append({"path": str(path), "changed": False, "active": 0, "resolved": 0, "failed": 0, "unavailable": 1, "mergePending": 0, "error": str(exc)})
    summary = {
        "workspace": str(root),
        "tasks": len(results),
        "changed": sum(1 for item in results if item["changed"]),
        "active": sum(item["active"] for item in results),
        "resolved": sum(item["resolved"] for item in results),
        "failed": sum(item["failed"] for item in results),
        "unavailable": sum(item["unavailable"] for item in results),
        "mergePending": sum(item.get("mergePending", 0) for item in results),
        "finalized": sum(1 for item in results if (item.get("autoFinalize") or {}).get("outcome") == "finalized"),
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
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
