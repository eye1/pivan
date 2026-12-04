from __future__ import annotations

import copy
from datetime import datetime
from functools import wraps
import json
import os
import subprocess
from typing import Any

import remote_ci_attempts as attempts
from remote_ci_details import ObservationBudgetExceeded, identity as detail_identity
from remote_ci_receipt_compat import deterministic_request_id, repository_equal, workflow_equal

SUCCESS_CONCLUSIONS = {"success", "skipped", "neutral"}
FAILURE_CONCLUSIONS = {"failure", "failed", "timed_out", "cancelled", "action_required", "error"}
PENDING_STATUSES = {"queued", "requested", "waiting", "pending", "in_progress", "in progress"}
_PROVIDER_CACHE = None
_OBSERVATION_BUDGET = None


def provider_cached(function):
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


def now_iso() -> str:
    completed = subprocess.run(["date", "-u", "+%Y-%m-%dT%H:%M:%SZ"], text=True, stdout=subprocess.PIPE, check=False)
    value = completed.stdout.strip()
    return value or "1970-01-01T00:00:00Z"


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


def relevant_checks(repository: dict[str, Any], run: dict[str, Any], required_checks: list[str]) -> list[dict[str, Any]]:
    rid = run_id(run)
    if rid is None:
        return []
    attempt_raw = None
    if (attempts.attempt(run) or 1) > 1 or run.get("event") == "pull_request":
        attempt_raw = attempts.provider_run(gh_json, repository, run)
        run.update(attempts.manifest(attempt_raw))
    args = ["run", "view", str(rid), "--repo", f"{repository['owner']}/{repository['name']}", "--json", "jobs"]
    if detail_identity(repository, run, required_checks) is not None:
        args.extend(["--attempt", str(run["attempt"])])
    if attempt_raw is not None:
        normalized = attempts.jobs(gh_json, repository, attempt_raw)
        if run_terminal_success(run) and not normalized:
            raise RuntimeError("rerun CI proof unavailable: missing provider attempt jobs")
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
        normalized.append({
            "name": name,
            "status": first_nonempty(job.get("status")),
            "conclusion": first_nonempty(job.get("conclusion")),
            "detailsUrl": first_nonempty(job.get("url"), job.get("htmlUrl")),
        })
    return normalized


@provider_cached
def alarm_outcome_passed(request: dict[str, Any], success: dict[str, Any], checks: list[dict[str, Any]],
                         failures: list[dict[str, Any]]) -> tuple[bool, str | None]:
    if success.get("status") != "completed" or success.get("conclusion") != "success":
        return False, "CI alarm unresolved: replacement workflow is not completed success"
    if not checks or any(not job.get("name") or job.get("status") != "completed"
                         or job.get("conclusion") not in {"success", "skipped", "neutral"} for job in checks):
        return False, "CI alarm proof unavailable: incomplete or contradictory successful workflow jobs"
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
        return target_ref.removeprefix("refs/heads/")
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

def candidate_runs(request: dict[str, Any]) -> list[dict[str, Any]]:
    workflow = workflow_selector(request["workflow"])
    if not workflow:
        raise RuntimeError("remote CI request has no workflow identity")
    args = [
        "run",
        "list",
        "--repo", f"{request['repository']['owner']}/{request['repository']['name']}",
        "--workflow", workflow,
        "--branch", request_target_branch(request) or "",
        "--limit", "20",
        "--json", "databaseId,url,headSha,headBranch,status,conclusion,workflowName,name,displayTitle,createdAt,updatedAt,attempt,workflowDatabaseId,event",
    ]
    data = gh_json(args)
    return sorted(data, key=run_sort_key, reverse=True) if isinstance(data, list) else []


@provider_cached
def retained_provider_run(request: dict[str, Any], receipt: dict[str, Any], runs: list[dict[str, Any]],
                          *, explain: bool = False) -> dict[str, Any] | None:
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
            return None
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


def proven_empty_adverse(request: dict[str, Any], run: dict[str, Any], checks: list[dict[str, Any]]) -> bool:
    if checks or run.get("conclusion") not in {"failure", "cancelled"} or not replacement_run_matches_request(request, run):
        return False
    try:
        raw = attempts.single_workflow_run(gh_json, request["repository"], run, request["workflow"])
        return attempts.jobs(gh_json, request["repository"], raw) == []
    except (RuntimeError, KeyError, TypeError, ValueError):
        return False


def successful_replaces_failure(request: dict[str, Any], failed: dict[str, Any], success: dict[str, Any]) -> bool:
    return bool(all(replacement_run_matches_request(request, run) for run in (failed, success))
                and provider_success_is_newer(failed, success))


def provider_success_is_newer(failed: dict[str, Any], success: dict[str, Any]) -> bool:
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


@provider_cached
def observe_request(request: dict[str, Any], *, history: list[dict[str, Any]] = ()) -> tuple[str, dict[str, Any] | None, dict[str, Any] | list[dict[str, Any]] | None]:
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
            continue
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
            continue
        scoped_failures = [(failed, jobs) for failed, jobs in failed_runs
                           if not (request.get("kind") == "base" and run_terminal_failure(failed) and run_head_sha(failed) != request["requiredSha"]
                                   and provider_creation_precedes(success, failed))]
        if any((not jobs and not proven_empty_adverse(request, failed, jobs))
               or not successful_replaces_failure(request, failed, success) for failed, jobs in scoped_failures):
            coverage_errors.append("startup CI proof unavailable: complete adverse jobs or distinct newer provider order not proven")
            continue
        covered, reason = alarm_outcome_passed(request, success, checks,
                           [{**failed, "headSha": run_head_sha(failed), "checks": jobs} for failed, jobs in scoped_failures]
                           + [receipt for receipt in adverse if receipt.get("checks") and any(
                               receipt.get("runId") == run_id(failed) and receipt.get("headSha") == run_head_sha(failed)
                               for failed, _ in scoped_failures)])
        if not covered:
            coverage_errors.append(reason)
            continue
        entries = [history_from_observation(request, observation_from_run(request, failed, jobs), run=failed)
                   for failed, jobs in scoped_failures
                   if not any(receipt.get("runId") == run_id(failed) and attempts.same_jobs(receipt.get("checks") or [], jobs)
                              for receipt in adverse if receipt is not previous)]
        entries.append(history_from_observation(request, observation_from_run(request, success, checks), run=success))
        return "success-cleared", None, entries if len(entries) > 1 else entries[0]
    if request.get("state") == "failed" and (
        str(previous.get("conclusion") or "").lower() in FAILURE_CONCLUSIONS
        or required_check_failed(previous.get("checks") or [])
    ) and not any(run_id(failed) == previous.get("runId") for failed, _ in failed_runs):
        if coverage_errors:
            updated = {**request, "lastObservation": {**previous, "error": coverage_errors[-1]}}
            return ("unchanged" if updated == request else "retained"), updated, None
        return "unchanged", request, None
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
