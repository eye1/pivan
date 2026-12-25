from __future__ import annotations

from datetime import datetime

from kanban_transition_rules import PR_URL_RE


class CiTimeError(ValueError):
    pass


def collection(pages, key):
    rows = {row["id"]: row for page in pages for row in page[key]}
    if not pages or any(page["total_count"] != len(rows) for page in pages):
        raise CiTimeError(f"GitHub returned an incomplete {key} listing")
    return rows.values()


def entries(metadata):
    for repo in metadata.get("repositories", []):
        for entry in repo.get("pullRequests", []):
            url = entry.get("url") or ""
            match = PR_URL_RE.fullmatch(url)
            if match and int(match[1]) > 0:
                yield url.removeprefix("https://github.com/").rsplit("/pull/", 1)[0], int(match[1]), entry


def pr_state(entry):
    return (entry.get("state") or "").upper()


def exact_entry(items, repository, number):
    matches = [entry for repo, pr, entry in items if repo.lower() == repository.lower() and pr == number]
    if len(matches) > 1 or (matches and matches[0].get("number") not in (None, number)):
        raise CiTimeError("ambiguous task PR record")
    return matches[0] if matches and pr_state(matches[0]) != "CLOSED" else None


def timestamp(value: str) -> datetime:
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise CiTimeError("GitHub timestamp has no timezone")
    return parsed


def previous_close(pr, closed_pulls):
    created = timestamp(pr["created_at"])
    merged = timestamp(pr["merged_at"])
    repo_id = pr["head"]["repo"]["id"]
    return max((timestamp(pull["closed_at"]) for pull in closed_pulls
                if pull["number"] != pr["number"] and (pull["head"]["repo"] or {}).get("id") == repo_id
                and pull["head"]["ref"] == pr["head"]["ref"]
                and timestamp(pull["created_at"]) < created and timestamp(pull["closed_at"]) <= merged),
               default=None)


def branch_runs(pr, runs, after):
    merged = timestamp(pr["merged_at"])
    repo_id = pr["head"]["repo"]["id"]
    for run in runs:
        if (run["event"] == "merge_group" or run["head_branch"] != pr["head"]["ref"]
                or (run["head_repository"] or {}).get("id") != repo_id):
            continue
        created = timestamp(run["created_at"])
        if created <= merged and (after is None or created > after):
            yield run


def run_attempt(run, attempt, number, jobs):
    if (attempt["id"] != run["id"] or attempt["run_attempt"] != number
            or attempt["head_sha"] != run["head_sha"]):
        raise CiTimeError("GitHub returned a different workflow attempt")
    if attempt["status"] != "completed" or not attempt["conclusion"]:
        raise CiTimeError(f"workflow run {run['id']} attempt {number} is not complete")
    if attempt["conclusion"] == "skipped":
        return None
    started = timestamp(attempt["run_started_at"])
    requested_at = run["created_at"] if number == 1 else attempt["run_started_at"]
    totals = {}
    latest = None
    for job in jobs:
        if job["run_attempt"] != number or job["conclusion"] == "skipped" or job["started_at"] is None:
            continue
        job_start = timestamp(job["started_at"])
        if job_start < started:
            continue
        end = timestamp(job["completed_at"])
        if end < job_start or end < timestamp(requested_at):
            raise CiTimeError(f"workflow run {run['id']} has invalid job times")
        latest = max(latest, end) if latest is not None else end
        runner = ", ".join(job["labels"]) or "Unknown runner"
        totals[runner] = totals.get(runner, 0) + int((end - job_start).total_seconds())
    return {
        "runId": run["id"], "attempt": number, "workflow": run["name"], "headSha": run["head_sha"],
        "conclusion": attempt["conclusion"], "requestedAt": requested_at,
        "completedAt": latest.isoformat().replace("+00:00", "Z") if latest is not None else None,
        "runners": [{"runner": runner, "seconds": seconds} for runner, seconds in sorted(totals.items())],
    }
