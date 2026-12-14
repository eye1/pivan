from __future__ import annotations

from atomic_write import PersistedWriteError
from ci_wait_policy import Cancelled, ProviderError
from task_scratch_categories import write_evidence

JOB_LIMIT = 8
ANNOTATION_LIMIT = 5
FAILURE_CONCLUSIONS = {"action_required", "cancelled", "failure", "stale", "startup_failure", "timed_out"}


def text(value, limit):
    if not isinstance(value, str):
        return None
    clean = "".join(char if char.isprintable() or char in "\t\n" else " " for char in value[:limit])
    return clean if len(value) <= limit else clean[:-1] + "…"


def failed_jobs(evidence):
    required = {source["id"]: source for source in evidence.get("sources", []) if source["kind"] == "check-run"}
    jobs = []
    for job in evidence.get("jobs", []):
        conclusion = job["conclusion"]
        if job["status"] != "completed" or not isinstance(conclusion, str) or not conclusion:
            continue
        source = required.get(job["id"], {})
        if conclusion in FAILURE_CONCLUSIONS or (source and conclusion != "success"):
            jobs.append((job["id"] not in required, {
                "id": job["id"], "name": text(job["name"], 200),
                "url": text(job["html_url"] or source.get("detailsUrl"), 500),
                "conclusion": text(conclusion, 40), "run": job["run_id"], "attempt": job["run_attempt"],
            }))
    jobs.sort(key=lambda pair: pair[0])
    return [job for _, job in jobs[:JOB_LIMIT]], len(jobs) > JOB_LIMIT


def annotate(provider, repository, job):
    endpoint = (f"repos/{repository}/check-runs/{job['id']}/annotations"
                f"?per_page={ANNOTATION_LIMIT + 1}&page=1")
    try:
        raw = provider.query(["api", endpoint])
        if not isinstance(raw, list) or not all(isinstance(item, dict) for item in raw[:ANNOTATION_LIMIT]):
            raise ProviderError("malformed check-run annotations")
        job["annotations"] = [
            {"path": text(item.get("path"), 200), "line": item["start_line"]
             if type(item.get("start_line")) is int and 0 < item["start_line"] < 2**31 else None,
             "level": text(item.get("annotation_level"), 40), "message": text(item.get("message"), 500)}
            for item in raw[:ANNOTATION_LIMIT]
        ]
        if len(raw) > ANNOTATION_LIMIT:
            job["annotationsTruncated"] = True
    except ProviderError as exc:
        job["annotationsUnavailable"] = text(str(exc), 300)


def collect_log(provider, report, setup, entry):
    run, attempt = entry["run"], entry["attempt"]
    repository = report["repository"]
    if setup is None:
        entry["unavailable"] = "no task evidence directory"
        return
    try:
        endpoint = f"repos/{repository}/actions/runs/{run}/attempts/{attempt}"
        raw = provider.query(["api", endpoint])
        if (not isinstance(raw, dict) or raw.get("id") != run or raw.get("run_attempt") != attempt
                or raw.get("head_sha") != report["head"] or not isinstance(raw.get("status"), str)):
            raise ProviderError("workflow attempt identity/status unavailable or mismatched")
        if raw["status"] != "completed":
            entry["unavailable"] = "workflow attempt is still active"
            return
        content = provider.failed_log(repository, run, attempt)
        if not content:
            entry["unavailable"] = "provider returned no failed-step log"
            return
        provider.check_budget()
        entry["path"] = str(write_evidence(setup.task, setup.workspace, f"ci-run-{run}-attempt-{attempt}",
                                           content, before_publish=provider.check_budget))
    except PersistedWriteError as exc:
        entry.update(path=str(exc.path), warning=text(str(exc), 300))
    except (RuntimeError, ValueError, OSError) as exc:
        entry["unavailable"] = text(str(exc), 300)


def collect(report, setup, deadline, clock, provider_factory):
    jobs, truncated = failed_jobs(report["checks"])
    failure = {"jobs": jobs, "logs": []}
    if truncated:
        failure["jobsTruncated"] = True
    if not jobs:
        failure["reason"] = "no completed failed jobs in the bound observation"
        return failure
    provider = provider_factory(deadline, clock)
    try:
        for job in jobs:
            annotate(provider, report["repository"], job)
        pairs = dict.fromkeys((job["run"], job["attempt"]) for job in jobs if job["run"] and job["attempt"])
        for run, attempt in pairs:
            entry = {"run": run, "attempt": attempt}
            failure["logs"].append(entry)
            collect_log(provider, report, setup, entry)
        if not pairs:
            failure["logsUnavailable"] = "no bound workflow attempt for these jobs"
    except (Cancelled, KeyboardInterrupt):
        failure["reason"] = "failure detail collection cancelled"
    return failure
