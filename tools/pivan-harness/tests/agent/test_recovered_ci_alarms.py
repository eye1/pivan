"""Retained exact-attempt PR association; historical alarm orchestration retired.

The original attempt/jobs shape remains a legacy proof oracle. Branch failure,
recovery, unavailable and unrelated-workflow negatives live at branch-health owners.
"""
import copy
import json

import pytest
import test_rh_kanban_remote_ci as remote
from fixtures.stranded_ci_workspace import stranded
import remote_ci_attempts as attempts

mod = remote.mod


def sequence(tmp_path, *, covered=False):
    task, metadata, pr, runs = stranded(tmp_path, "old-head")
    request = metadata["remoteCi"]["activeRequests"][0]
    repository = request["repository"]
    full_name = f"{repository['owner']}/{repository['name']}"
    heavy = "macOS quality, build and isolated smoke"
    old = runs["feature"][0]
    old.update(attempt=1, event="pull_request", workflowDatabaseId=7)
    original_job = {"name": heavy, "status": "completed", "conclusion": "cancelled",
                    "detailsUrl": old["url"] + "/job/1000"}
    request.update(requiredChecks=[], state="failed")
    request["requestId"] = mod.deterministic_request_id(request)
    request["lastObservation"].update(conclusion="cancelled", checks=[original_job])
    original = metadata["remoteCi"]["runHistory"][0]
    original.update(attempt=1, conclusion="cancelled", checks=[original_job], requestIds=[request["requestId"]])
    success = metadata["remoteCi"]["runHistory"][-1]
    success["checks"] = [{**original_job, "name": heavy if covered else "Lightweight Linux quality",
                          "conclusion": "success", "detailsUrl": success["runUrl"] + "/job/2010"}]
    revised = {**old, "databaseId": 101, "url": old["url"].rsplit("/", 1)[0] + "/101",
               "headSha": pr["headRefOid"], "conclusion": "success", "createdAt": "2026-10-06T12:05:00Z"}
    runs["feature"].append(revised)
    nightly = {**copy.deepcopy(success), "runId": 301,
               "workflow": {"name": "Nightly macOS", "path": ".github/workflows/nightly-macos.yml", "id": "8"},
               "runUrl": success["runUrl"].rsplit("/", 1)[0] + "/301",
               "checks": [{**original_job, "name": "macOS native validation", "conclusion": "success"}]}
    metadata["remoteCi"]["runHistory"].append(nightly)
    raw = {"id": old["databaseId"], "run_attempt": 1, "repository": {"full_name": full_name},
           "head_repository": {"full_name": full_name}, "html_url": old["url"],
           "head_sha": old["headSha"], "head_branch": old["headBranch"], "event": "pull_request",
           "workflow_id": 7, "path": request["workflow"]["path"], "name": "CI",
           "status": "completed", "conclusion": "cancelled", "created_at": old["createdAt"]}
    job = {"id": 1000, "run_id": raw["id"], "run_attempt": 1, "head_sha": raw["head_sha"],
           "head_branch": raw["head_branch"], "workflow_name": "CI", "name": heavy,
           "status": "completed", "conclusion": "cancelled", "html_url": original_job["detailsUrl"]}
    prefix = f"repos/{full_name}"
    def query(args):
        if args == ["api", prefix + f"/actions/runs/{raw['id']}/attempts/1"]:
            return copy.deepcopy(raw)
        if args == ["api", prefix + f"/actions/runs/{raw['id']}/attempts/1/jobs?per_page=100"]:
            return {"total_count": 1, "jobs": [copy.deepcopy(job)]}
        if args == ["api", prefix + f"/compare/{request['requiredSha']}...{pr['headRefOid']}"]:
            return {"status": "ahead"}
        raise RuntimeError("fixture proof unavailable: " + repr(args))
    (task / "kanban.json").write_text(json.dumps(metadata))
    return task, metadata, pr, runs, raw, job, query, success


@pytest.mark.parametrize("legacy_attempt", [1, None])
def test_exact_same_repo_pr_attempt_associates_without_rewriting_receipt(tmp_path, legacy_attempt):
    _, metadata, _, runs, _, _, query, _ = sequence(tmp_path)
    request = metadata["remoteCi"]["activeRequests"][0]
    receipt = {**metadata["remoteCi"]["runHistory"][0], "attempt": legacy_attempt}
    before = copy.deepcopy(receipt)
    provider = attempts.associate(query, request["repository"], receipt, runs["feature"][0])
    assert provider["event"] == "pull_request"
    assert provider["attempt"] == 1
    assert provider["checks"] == receipt["checks"]
    assert receipt == before


@pytest.mark.parametrize("fault", ["fork", "event", "repository", "head", "branch", "workflow", "attempt", "job", "incomplete"])
def test_pr_association_never_relaxes_identity_or_complete_job_proof(tmp_path, fault):
    _, metadata, _, runs, raw, job, query, _ = sequence(tmp_path)
    if fault == "fork": raw["head_repository"]["full_name"] = "foreign/repo"
    elif fault == "event": raw["event"] = "pull_request_target"
    elif fault == "repository": raw["repository"]["full_name"] = "foreign/repo"
    elif fault == "head": raw["head_sha"] = "other"
    elif fault == "branch": raw["head_branch"] = "other"
    elif fault == "workflow": raw["path"] = "other.yml"
    elif fault == "attempt": raw["run_attempt"] = 2
    elif fault == "job": job["run_id"] += 1
    else: job.pop("run_attempt")
    request = metadata["remoteCi"]["activeRequests"][0]
    with pytest.raises(RuntimeError, match="one bounded provider attempt"):
        attempts.associate(query, request["repository"], metadata["remoteCi"]["runHistory"][0], runs["feature"][0])
