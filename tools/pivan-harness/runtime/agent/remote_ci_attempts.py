"""Bounded provider attempt identity and complete job evidence (not persisted proof).

Legacy association uses actual job URLs and full raw conclusions, never a guessed
attempt 1. All reads use the observer's budgeted, invocation-local query adapter.
"""
from __future__ import annotations

from collections import Counter

MAX_LEGACY_ATTEMPTS = 4
MAX_JOB_PAGES = 10
PENDING_STATUSES = {"queued", "in_progress", "in progress", "waiting", "pending", "requested"}


def attempt(witness):
    value = witness.get("attempt", witness.get("run_attempt"))
    return value if type(value) is int and value > 0 else None


def provider_run(query, repository, witness, selected=None):
    rid = witness.get("runId") or witness.get("databaseId")
    selected = attempt(witness) if selected is None else selected
    if ((witness.get("attempt") is not None and attempt(witness) is None)
        or (selected is not None and (type(selected) is not int or selected <= 0))):
        raise RuntimeError("rerun CI proof unavailable: invalid selected attempt")
    prefix = f"repos/{repository['owner']}/{repository['name']}/actions/runs/{rid}"
    raw = query(["api", prefix + (f"/attempts/{selected}" if selected else "")])
    workflow = witness.get("workflow") or {}
    if (type(rid) is not int or rid <= 0 or not isinstance(raw, dict)
        or type(raw.get("id")) is not int or raw.get("id") != rid or attempt(raw) is None
        or (selected is not None and raw["run_attempt"] != selected)
        or (raw.get("repository") or {}).get("full_name") != f"{repository['owner']}/{repository['name']}"
        or raw.get("html_url") != f"https://github.com/{repository['owner']}/{repository['name']}/actions/runs/{rid}"
        or raw.get("head_sha") != witness.get("headSha")
        or raw.get("head_branch") != (witness.get("branch") or witness.get("headBranch"))
        # Same-repository PR runs carry the enrolled head/branch, not necessarily
        # a retained pull_requests array (GitHub may return it empty after merge).
        # This binds raw evidence only; inclusion/applicability remain caller-owned.
        or not supported_event(repository, raw)
        or type(raw.get("workflow_id")) is not int or raw["workflow_id"] <= 0
        or not raw.get("path") or not raw.get("name")
        or any(value is not None and raw.get(field) != value for field, value in (
            ("name", workflow.get("name") or witness.get("workflowName")),
            ("path", workflow.get("path")),
            ("status", witness.get("status")), ("conclusion", witness.get("conclusion"))))
        or (workflow.get("id") and str(raw["workflow_id"]) != str(workflow["id"]))
        or (witness.get("workflowDatabaseId") and raw["workflow_id"] != witness["workflowDatabaseId"])):
        raise RuntimeError("rerun CI proof unavailable: provider attempt identity mismatch")
    return raw


def supported_event(repository, raw):
    return (raw.get("event") == "push"
            or (raw.get("event") == "pull_request"
                and isinstance(raw.get("head_repository"), dict)
                and raw["head_repository"].get("full_name") == f"{repository['owner']}/{repository['name']}"))


def single_workflow_run(query, repository, witness, workflow):
    """Bind pre-job evidence without guessing an earlier empty retry attempt.

    GitHub may report the workflow path as the name when startup fails. Only
    the canonical workflow endpoint can bind that fallback to the enrolled name.
    Always read current metadata: an empty legacy receipt cannot identify a retry.
    """
    if (not workflow.get("path") or not workflow.get("name")
        or (witness.get("workflowName") is not None and witness["workflowName"] not in (workflow["name"], workflow["path"]))
        or (witness.get("workflowDatabaseId") is not None
            and (type(witness["workflowDatabaseId"]) is not int or witness["workflowDatabaseId"] <= 0))
        or any(witness.get(key) is not None and (type(witness[key]) is not int or witness[key] != 1)
               for key in ("attempt", "run_attempt"))):
        raise RuntimeError("startup CI proof unavailable: missing workflow identity or ambiguous attempt")
    raw = provider_run(query, repository, {**witness, "attempt": None, "run_attempt": None,
        "workflowName": None, "workflow": {**workflow, "name": None}})
    if (raw.get("event") != "push" or raw["run_attempt"] != 1 or raw["name"] not in (workflow["name"], workflow["path"])
        or (witness.get("runUrl") or witness.get("url")) != raw["html_url"]
        or any(witness.get(field) is not None and witness[field] != raw.get(provider_field)
               for field, provider_field in (("createdAt", "created_at"), ("updatedAt", "updated_at")))):
        raise RuntimeError("startup CI proof unavailable: provider identity or attempt mismatch")
    canonical = query(["api", f"repos/{repository['owner']}/{repository['name']}/actions/workflows/{raw['workflow_id']}"])
    if (not isinstance(canonical, dict) or type(canonical.get("id")) is not int
        or canonical["id"] != raw["workflow_id"] or canonical.get("path") != workflow["path"]
        or canonical.get("name") != workflow["name"]):
        raise RuntimeError("startup CI proof unavailable: canonical workflow binding mismatch")
    return raw


def manifest(raw):
    return {"databaseId": raw["id"], "url": raw["html_url"], "headSha": raw["head_sha"],
            "headBranch": raw["head_branch"], "workflowName": raw["name"], "workflowDatabaseId": raw["workflow_id"],
            "attempt": raw["run_attempt"], "status": raw["status"], "conclusion": raw["conclusion"],
            "createdAt": raw.get("created_at"), "updatedAt": raw.get("updated_at"), "event": raw["event"],
            "_attemptIdentity": (raw["repository"]["full_name"], raw["id"], raw["workflow_id"], raw["path"],
                                 raw["head_sha"], raw["head_branch"])}


def jobs(query, repository, raw):
    prefix = f"repos/{repository['owner']}/{repository['name']}/actions/runs/{raw['id']}/attempts/{raw['run_attempt']}/jobs?per_page=100"
    result, ids, total = [], set(), None
    for page in range(1, MAX_JOB_PAGES + 1):
        response = query(["api", prefix + (f"&page={page}" if page > 1 else "")])
        batch = response.get("jobs") if isinstance(response, dict) else None
        count = response.get("total_count") if isinstance(response, dict) else None
        if type(count) is int and count > MAX_JOB_PAGES * 100:
            raise RuntimeError("rerun CI proof unavailable: attempt jobs exceeds bounded page/job limits")
        if (type(count) is not int or count < 0
            or (total is not None and count != total) or not isinstance(batch, list) or len(batch) > 100):
            raise RuntimeError("rerun CI proof unavailable: incomplete attempt jobs")
        total = count
        for job in batch:
            if (not isinstance(job, dict) or type(job.get("id")) is not int or job["id"] <= 0 or job["id"] in ids
                or type(job.get("run_id")) is not int or job.get("run_id") != raw["id"] or attempt(job) != raw["run_attempt"]
                or job.get("head_sha") != raw["head_sha"] or job.get("head_branch") != raw["head_branch"]
                or job.get("workflow_name") != raw["name"] or not job.get("name")
                or job.get("status") != "completed" or not job.get("conclusion")
                or job.get("html_url") != f"https://github.com/{repository['owner']}/{repository['name']}/actions/runs/{raw['id']}/job/{job['id']}"):
                raise RuntimeError("rerun CI proof unavailable: mixed/ambiguous attempt jobs")
            ids.add(job["id"])
            result.append({"name": job["name"], "status": job["status"], "conclusion": job["conclusion"],
                           "detailsUrl": job["html_url"]})
        if len(result) == total:
            return result
        if len(result) > total or len(batch) != 100:
            break
    raise RuntimeError("rerun CI proof unavailable: truncated attempt jobs")


def same_jobs(left, right):
    def keys(items):
        return Counter((j.get("name"), j.get("status"), j.get("conclusion"), j.get("detailsUrl")) for j in items)
    return bool(left and any(j.get("detailsUrl") for j in left) and keys(left) == keys(right))


def partial_jobs_match(receipt, actual):
    """Bind an unfinished snapshot by unique job URL and immutable terminal facts."""
    if receipt.get("status") not in PENDING_STATUSES or receipt.get("conclusion") is not None:
        return False
    checks = receipt.get("checks") or []
    by_url = {job.get("detailsUrl"): job for job in actual}
    if not checks or len(by_url) != len(actual):
        return False
    seen = set()
    adverse = False
    for job in checks:
        url = job.get("detailsUrl")
        provider = by_url.get(url)
        if not url or url in seen or not provider or not job.get("name") or job["name"] != provider.get("name"):
            return False
        seen.add(url)
        status, conclusion = job.get("status"), job.get("conclusion")
        if status == "completed":
            if not conclusion or conclusion != provider.get("conclusion"):
                return False
            adverse |= conclusion in {"failure", "failed", "cancelled", "timed_out", "action_required", "error"}
        elif status not in PENDING_STATUSES or conclusion is not None:
            return False
    return adverse


def associate(query, repository, receipt, current):
    """Return a transient verified older attempt; never modify a legacy receipt."""
    selected, latest = attempt(receipt), attempt(current)
    if latest is None:
        raise RuntimeError("rerun CI proof unavailable: missing positive current attempt")
    choices = [selected] if selected else range(max(1, latest - MAX_LEGACY_ATTEMPTS + 1), latest + 1)
    matches = []
    for number in choices:
        if number is None or number > latest:
            continue
        try:
            snapshot = receipt.get("status") in PENDING_STATUSES and receipt.get("conclusion") is None
            identity = {**receipt, "status": None, "conclusion": None} if snapshot else receipt
            raw = provider_run(query, repository, identity, number)
            checks = jobs(query, repository, raw)
        except RuntimeError:
            continue
        if same_jobs(receipt.get("checks") or [], checks) or (snapshot and partial_jobs_match(receipt, checks)):
            matches.append({**manifest(raw), "checks": checks})
    if len(matches) != 1:
        raise RuntimeError("rerun CI proof unavailable: legacy adverse jobs do not identify one bounded provider attempt")
    return matches[0]


def precedes(older, newer):
    identity = older.get("_attemptIdentity")
    return bool(identity and identity == newer.get("_attemptIdentity")
                and attempt(older) is not None and attempt(newer) is not None
                and attempt(older) < attempt(newer))
