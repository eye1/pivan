#!/usr/bin/env python3
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import sys
import time
from urllib.request import Request, urlopen


OUTPUTS = frozenset(("full_ci", "docs_only", "release_metadata_only", "node_ci",
                     "rust_ci", "harness_ci", "scaffold_changed", "release_notes_changed", "feature_reuse"))
SCOPE_JOB = "Change scope"
SCOPED_REPOSITORY_JOB = "Scoped repository checks"
ALWAYS_REQUIRED = {
    "classify-changes": SCOPE_JOB,
    "repository-checks": "Repository checks",
    "scoped-repository-checks": SCOPED_REPOSITORY_JOB,
}
DEPENDENCIES = {
    "node-checks": ("node_ci", ("Node checks / Build / Knip", "Frontend Tests (Vitest 1/2)",
                                "Frontend Tests (Vitest 2/2)")),
    "harness-batch-1": ("harness_ci", ("Harness tests (Linux 1/2)",)),
    "harness-batch-2": ("harness_ci", ("Harness tests (Linux 2/2)",)),
    "rust-checks": ("rust_ci", ("Rust checks", "Rust Tests (1/2)", "Rust Tests (2/2)")),
}


REPOSITORY = "eye1/pivan"
MAIN_REF = "refs/heads/main"
WORKFLOW = ".github/workflows/ci.yaml"
REUSE_IDENTITY = re.compile(r"([0-9a-f]{40}):([1-9][0-9]{0,19}):([0-9a-f]{40}):"
                            r"([1-9][0-9]{0,19}):([1-9][0-9]{0,19}):([0-9a-f]{40})")

LISTING_RETRY_DELAYS = (2, 4, 8, 15, 15, 15)
LISTING_DEADLINE_SECONDS = 100
SUMMARY_LIMIT = 1500


class InvalidVerdict(RuntimeError):
    pass


class ListingRefused(InvalidVerdict):
    def __init__(self, reason, summary):
        super().__init__(reason)
        self.summary = summary


def require(condition, reason):
    if not condition:
        raise InvalidVerdict(reason)


def allows_reuse(environ):
    return (environ.get("GITHUB_REPOSITORY") == REPOSITORY and environ.get("GITHUB_EVENT_NAME") == "push"
            and environ.get("GITHUB_REF") == MAIN_REF and environ.get("GITHUB_RUN_ATTEMPT") == "1"
            and environ.get("GITHUB_WORKFLOW_REF") == f"{REPOSITORY}/{WORKFLOW}@{MAIN_REF}")


def reuse_identity(raw, *, head, reuse_allowed):
    match = REUSE_IDENTITY.fullmatch(raw) if isinstance(raw, str) else None
    require(reuse_allowed and match is not None, "no valid feature reuse receipt for this main push")
    merged, pr, feature, run, attempt, tree = match.groups()
    require(merged == head and feature != head and all(value != "0" * 40 for value in (merged, feature, tree)),
            "feature reuse receipt does not identify this main head")
    return {"pr": int(pr), "head": feature, "run": int(run), "attempt": int(attempt), "tree": tree}


def classify(needs, *, head="", reuse_allowed=False):
    require(isinstance(needs, dict) and set(needs) == {*ALWAYS_REQUIRED, *DEPENDENCIES},
            "missing or changed workflow dependency contract")
    require(all(isinstance(value, dict) for value in needs.values()), "malformed dependency")
    for dependency in ALWAYS_REQUIRED:
        require(needs[dependency].get("result") == "success", "unsuccessful required dependency: " + dependency)
    classification = needs["classify-changes"]
    raw_outputs = classification.get("outputs")
    require(isinstance(raw_outputs, dict), "malformed classification outputs")
    outputs = {key: value for key, value in raw_outputs.items() if key != "branch_merge_base"}
    require(set(outputs) == OUTPUTS, "missing or changed classification outputs")
    receipt = outputs.pop("feature_reuse")
    reused = None if receipt == "none" else reuse_identity(receipt, head=head, reuse_allowed=reuse_allowed)
    require(all(type(value) is str and value in {"true", "false"} for value in outputs.values()),
            "classification outputs must be explicit true/false strings")
    selected = {key: value == "true" for key, value in outputs.items()}
    heavy = any(selected[key] for key in ("node_ci", "rust_ci", "harness_ci"))
    require(selected["full_ci"] == heavy, "inconsistent full/domain classification")
    require(sum((heavy, selected["docs_only"], selected["release_metadata_only"], reused is not None)) == 1,
            "inconsistent docs/release/source/reuse classification")
    require(not reused or not raw_outputs.get("branch_merge_base"), "feature reuse cannot use a branch routing output")
    for dependency, (flag, _names) in DEPENDENCIES.items():
        require(needs[dependency].get("result") == ("success" if selected[flag] else "skipped"),
                "unexpected dependency result: " + dependency)
    return {**selected, "reusedFeature": reused}


def verdict(needs, jobs, *, run_id, attempt, head, reuse_allowed=False):
    return judge_jobs(classify(needs, head=head, reuse_allowed=reuse_allowed and attempt == 1), jobs,
                      run_id=run_id, attempt=attempt, head=head)


def require_expected_jobs(selected, jobs):
    known = {*ALWAYS_REQUIRED.values(), "Required CI"}
    known.update(name for _, names in DEPENDENCIES.values() for name in names)
    names = [job["name"] for job in jobs if job["name"] in known]
    require(len(names) == len(set(names)), "ambiguous job name")
    other = [job for job in jobs if job["name"] not in known]
    require(all(job["name"] == "matrix.name" and job.get("status") == "completed" and job.get("conclusion") == "skipped"
                for job in other) and len(other) <= sum(not selected[key] for key in ("node_ci", "rust_ci")),
            "unexpected jobs or skipped placeholders")


def judge_jobs(selected, jobs, *, run_id, attempt, head):
    require(isinstance(jobs, list) and jobs, "current-attempt jobs unavailable")
    seen = set()
    by_name = {}
    for job in jobs:
        require(isinstance(job, dict), "malformed job")
        identity = job.get("id")
        require(type(identity) is int and identity > 0 and identity not in seen,
                "duplicate or missing job identity")
        seen.add(identity)
        require(type(job.get("run_id")) is int and job["run_id"] == run_id
                and type(job.get("run_attempt")) is int and job["run_attempt"] == attempt
                and job.get("head_sha") == head, "mixed run/head/current-attempt jobs")
        require(isinstance(job.get("name"), str) and job["name"], "missing job name")
        by_name.setdefault(job["name"], []).append(job)

    def successful(name):
        matches = by_name.get(name, [])
        require(len(matches) == 1, "missing or ambiguous applicable job: " + name)
        require(matches[0].get("status") == "completed" and matches[0].get("conclusion") == "success",
                "applicable job did not succeed: " + name)

    for name in ALWAYS_REQUIRED.values():
        successful(name)
    inactive = []
    for flag, names in DEPENDENCIES.values():
        for name in names:
            if selected[flag]:
                successful(name)
            else:
                inactive.append(name)
                for job in by_name.get(name, []):
                    require(job.get("status") == "completed" and job.get("conclusion") == "skipped",
                            "inactive job contradicts classification: " + name)
    reused = selected.get("reusedFeature")
    if reused:
        require_expected_jobs(selected, jobs)
        return {"state": "reused", "notRun": inactive, "reusedFeature": reused,
                "reason": "verified feature CI covered the exact main tree; heavyweight jobs were not rerun"}
    return {"state": "success", "notApplicable": inactive,
            "reason": "classification and every applicable CI job succeeded"}


def current_jobs(query, observed=None):
    jobs, total = [], None
    if observed is not None:
        observed.clear()
        observed.update(pages=[], jobs=jobs)
    for page in range(1, 11):
        raw = query(page)
        require(isinstance(raw, dict), "malformed job envelope")
        count, batch = raw.get("total_count"), raw.get("jobs")
        if observed is not None:
            observed["total_count"] = count
            observed["pages"].append(len(batch) if isinstance(batch, list) else None)
        require(type(count) is int and 0 < count <= 1000
                and (total is None or count == total), "missing or changing job count")
        require(isinstance(batch, list) and len(batch) <= 100, "malformed job page")
        total = count
        jobs.extend(batch)
        require(len(jobs) <= total, "job count exceeded")
        if len(jobs) == total:
            return jobs
        require(len(batch) == 100, "truncated job pagination")
    raise InvalidVerdict("job pagination exceeds supported bound")


def describe_read(observed, reads):
    jobs = observed.get("jobs") or []
    rows = [[job.get(key) for key in ("id", "name", "run_attempt", "status", "conclusion")]
            if isinstance(job, dict) else None for job in jobs[:30]]
    summary = json.dumps({"reads": reads, "total_count": observed.get("total_count"),
                          "entries_per_page": observed.get("pages"), "entries": len(jobs),
                          "jobs": rows}, separators=(",", ":"))
    return summary[:SUMMARY_LIMIT]


def settled_verdict(needs, query, *, run_id, attempt, head, reuse_allowed=False,
                    sleep=time.sleep, clock=time.monotonic, delays=LISTING_RETRY_DELAYS, deadline=LISTING_DEADLINE_SECONDS):
    selected = classify(needs, head=head, reuse_allowed=reuse_allowed and attempt == 1)
    observed, started, reads = {}, clock(), 0
    for delay in (*delays, None):
        reads += 1
        try:
            jobs = current_jobs(query, observed)
            return judge_jobs(selected, jobs, run_id=run_id, attempt=attempt, head=head)
        except (InvalidVerdict, ValueError, OSError) as exc:
            failure = exc
        if delay is None or clock() - started + delay > deadline:
            break
        sleep(delay)
    raise ListingRefused(f"{failure} (after {reads} reads)", describe_read(observed, reads))


def main():
    try:
        repository = os.environ["GITHUB_REPOSITORY"]
        require(re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository), "invalid repository")
        head = os.environ["GITHUB_SHA"]
        require(re.fullmatch(r"[0-9a-f]{40}", head), "invalid head SHA")
        run_id, attempt = int(os.environ["GITHUB_RUN_ID"]), int(os.environ["GITHUB_RUN_ATTEMPT"])
        require(run_id > 0 and attempt > 0, "invalid run/attempt")
        needs = json.loads(os.environ["CI_NEEDS"])
        token = os.environ["GH_TOKEN"]

        def query(page):
            url = (f"https://api.github.com/repos/{repository}/actions/runs/{run_id}"
                   f"/attempts/{attempt}/jobs?per_page=100&page={page}")
            request = Request(url, headers={"Authorization": "Bearer " + token,
                                           "Accept": "application/vnd.github+json",
                                           "X-GitHub-Api-Version": "2022-11-28"})
            with urlopen(request, timeout=20) as response:
                raw = response.read(2 * 1024 * 1024 + 1)
            require(len(raw) <= 2 * 1024 * 1024, "job response exceeds supported bound")
            return json.loads(raw)

        result = settled_verdict(needs, query, run_id=run_id, attempt=attempt, head=head,
                                 reuse_allowed=allows_reuse(os.environ))
        if result["state"] == "reused":
            proof = result["reusedFeature"]
            with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a", encoding="utf-8") as summary:
                summary.write(f"### Required CI — reused feature validation\n\n"
                              f"PR #{proof['pr']}, feature head `{proof['head']}`, "
                              f"[run {proof['run']}](https://github.com/{REPOSITORY}/actions/runs/{proof['run']}), "
                              f"attempt {proof['attempt']}, tree `{proof['tree']}`. "
                              "Heavyweight jobs were not rerun on main.\n")
        print(json.dumps(result, sort_keys=True))
        return 0
    except (RuntimeError, ValueError, TypeError, KeyError, OSError) as exc:
        print("Required CI refused: " + str(exc)[:400], file=sys.stderr)
        if isinstance(exc, ListingRefused):
            print("Required CI last job read: " + exc.summary, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
