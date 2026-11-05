#!/usr/bin/env python3
"""Repository-owned final verdict for .github/workflows/ci.yaml, not app policy."""
from __future__ import annotations

import json
import os
import re
import sys
from urllib.request import Request, urlopen


OUTPUTS = frozenset(("full_ci", "docs_only", "release_metadata_only", "node_ci",
                     "rust_ci", "harness_ci", "scaffold_changed", "release_notes_changed"))
DEPENDENCIES = {
    "scaffold-integrity": ("scaffold_changed", ("Scaffold ownership",)),
    "release-note-fragments": ("release_notes_changed", ("Release-note fragments",)),
    "node-checks": ("node_ci", ("Lint / Format / TS Build", "Frontend Tests (Vitest 1/3)",
                                "Frontend Tests (Vitest 2/3)", "Frontend Tests (Vitest 3/3)",
                                "Dead Code Check (knip)")),
    "harness-batch-1": ("harness_ci", ("Harness tests (Linux 1/2)",)),
    "harness-batch-2": ("harness_ci", ("Harness tests (Linux 2/2)",)),
    "harness-tooling": ("harness_ci", ("Harness tooling (Linux)",)),
    "rust-checks": ("rust_ci", ("Rust Format / Backend Guardrails", "Rust Clippy",
                                "Rust Build", "Rust Tests")),
}


class InvalidVerdict(RuntimeError):
    pass


def require(condition, reason):
    if not condition:
        raise InvalidVerdict(reason)


def verdict(needs, jobs, *, run_id, attempt, head):
    """Require classification, actual dependency results and complete matrix members."""
    require(isinstance(needs, dict) and set(needs) == {"classify-changes", *DEPENDENCIES},
            "missing or changed workflow dependency contract")
    require(all(isinstance(value, dict) for value in needs.values()), "malformed dependency")
    classification = needs["classify-changes"]
    require(classification.get("result") == "success", "classification did not succeed")
    outputs = classification.get("outputs")
    require(isinstance(outputs, dict) and set(outputs) == OUTPUTS,
            "missing or changed classification outputs")
    require(all(type(value) is str and value in {"true", "false"} for value in outputs.values()),
            "classification outputs must be explicit true/false strings")
    selected = {key: value == "true" for key, value in outputs.items()}
    heavy = any(selected[key] for key in ("node_ci", "rust_ci", "harness_ci"))
    require(selected["full_ci"] == heavy, "inconsistent full/domain classification")
    require(sum((heavy, selected["docs_only"], selected["release_metadata_only"])) == 1,
            "inconsistent docs/release/source classification")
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

    successful("Classify changed paths")
    inactive = []
    for dependency, (flag, names) in DEPENDENCIES.items():
        active = selected[flag]
        require(needs[dependency].get("result") == ("success" if active else "skipped"),
                "unexpected dependency result: " + dependency)
        for name in names:
            if active:
                # needs.<matrix>.result alone cannot prove each matrix member.
                successful(name)
            else:
                inactive.append(name)
                for job in by_name.get(name, []):
                    require(job.get("status") == "completed" and job.get("conclusion") == "skipped",
                            "inactive job contradicts classification: " + name)
    return {"state": "success", "notApplicable": inactive,
            "reason": "classification and every applicable CI job succeeded"}


def current_jobs(query):
    """Complete, bounded attempt-scoped pagination; never silently accept truncation."""
    jobs, total = [], None
    for page in range(1, 11):
        raw = query(page)
        require(isinstance(raw, dict), "malformed job envelope")
        count, batch = raw.get("total_count"), raw.get("jobs")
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

        result = verdict(needs, current_jobs(query), run_id=run_id, attempt=attempt, head=head)
        print(json.dumps(result, sort_keys=True))
        return 0
    except (RuntimeError, ValueError, TypeError, KeyError, OSError) as exc:
        # Provider errors do not print headers/tokens or become empty-as-green.
        print("Required CI refused: " + str(exc)[:400], file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
