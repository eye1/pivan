from __future__ import annotations

import re

ACTIONS_APP_ID = 15368
RUN_PAGE_SIZE = 10
CANDIDATE_LIMIT = 3


def has_missing_actions_check(observed):
    if not observed.get("hostedCiExpected"):
        return False
    sourced = {item["context"] for item in observed["sources"]}
    return any(item.get("appId") == ACTIONS_APP_ID and item["context"] not in sourced
               for item in observed["expectedSources"])


def positive_id(value):
    return type(value) is int and 0 < value < 2**63


def repo_id(repo, repository):
    if (isinstance(repo, dict) and positive_id(repo.get("id"))
            and isinstance(repo.get("full_name"), str) and repo["full_name"].lower() == repository):
        return repo["id"]
    return None


def matches_pull(links, pr, repository_id):
    if links == []:
        return True
    if not isinstance(links, list) or len(links) != 1 or not isinstance(links[0], dict):
        return False
    link = links[0]
    head, base = link.get("head"), link.get("base")
    return (positive_id(link.get("number")) and link["number"] == pr["number"]
            and isinstance(head, dict) and head.get("sha") == pr["headRefOid"]
            and head.get("ref") == pr["headRefName"] and isinstance(base, dict)
            and base.get("ref") == pr["baseRefName"]
            and all(isinstance(side.get("repo"), dict) and positive_id(side["repo"].get("id"))
                    and side["repo"]["id"] == repository_id for side in (head, base)))


def matches_run(run, repository, pr):
    path = run.get("path")
    repository_id = repo_id(run.get("repository"), repository)
    return (run.get("status") == "completed" and run.get("conclusion") == "failure"
            and positive_id(run.get("run_attempt")) and repository_id is not None
            and repo_id(run.get("head_repository"), repository) == repository_id
            and isinstance(run.get("html_url"), str)
            and run["html_url"].lower() == f"https://github.com/{repository}/actions/runs/{run['id']}"
            and run.get("head_sha") == pr["headRefOid"] and run.get("head_branch") == pr["headRefName"]
            and matches_pull(run.get("pull_requests"), pr, repository_id)
            and isinstance(path, str) and re.fullmatch(r"\.github/workflows/[^/\\]{1,180}\.ya?ml", path)
            and path.isprintable())


def candidates(envelope, repository, pr):
    if not isinstance(envelope, dict):
        return []
    count, runs = envelope.get("total_count"), envelope.get("workflow_runs")
    if (type(count) is not int or count < 0 or not isinstance(runs, list)
            or len(runs) != min(count, RUN_PAGE_SIZE)
            or not all(isinstance(run, dict) and positive_id(run.get("id")) for run in runs)
            or len({run["id"] for run in runs}) != len(runs)):
        return []
    matching = (run for run in runs if matches_run(run, repository.lower(), pr))
    return sorted(matching, key=lambda run: run["id"], reverse=True)[:CANDIDATE_LIMIT]


def empty_jobs(envelope):
    return (isinstance(envelope, dict) and type(envelope.get("total_count")) is int
            and envelope["total_count"] == 0 and envelope.get("jobs") == [])


def describe(run):
    run_id, path = run["id"], run["path"]
    return {"runId": run_id, "workflowPath": path, "conclusion": "failure",
            "message": f"Actions run {run_id} ({path}, failure, no jobs): likely workflow file error; "
                       "inspect the run rather than retrying unchanged."}
