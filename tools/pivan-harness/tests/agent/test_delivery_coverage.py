"""Exact CI coverage and multi-repository isolation through real public callers."""
import copy
import json
import sys

import pytest

from test_task_delivery import fixture, evidence_fixture, task, current_fixture_writer, merged_source
from test_task_evidence import git, invoke
from test_delivery_safety import hosted_approval
from test_remote_ci_evidence import observer
from task_delivery import assess, record_facts


def request_for(folder, proof):
    owner, name = proof["url"].split("/")[3:5]
    return observer().build_request(
        kanban_path=folder / "kanban.json", owner=owner, name=name, repo_label=name,
        kind="feature", workflow={"id": None, "name": "CI", "path": ".github/workflows/ci.yml"},
        required_checks=["Tests"], target_branch="feature", target_ref="refs/heads/feature",
        required_sha=proof["headRefOid"], pull_request={"number": proof["number"], "url": proof["url"]},
        registered_at="2026-10-01T10:00:00Z")


def history_for(request, run_id, conclusion, created="2026-10-01T10:00:00Z"):
    module = observer()
    status = "in_progress" if conclusion is None else "completed"
    checks = [{"name": "Tests", "status": status, "conclusion": conclusion,
               "detailsUrl": f"https://github.com/fixture/fixture/actions/runs/{run_id}"}]
    observation = module.observation_from_run(request, {
        "databaseId": run_id, "url": checks[0]["detailsUrl"], "headSha": request["requiredSha"],
        "headBranch": request["targetBranch"], "status": status, "conclusion": conclusion}, checks)
    entry = module.history_from_observation(request, observation)
    entry.update(attempt=1, coverage={"version": 1, "requiredSha": request["requiredSha"],
                                     "createdAt": created, "requiredChecks": ["Tests"]})
    return entry


@pytest.mark.parametrize("replacement", ["success", "pending", "failure", "foreign-owner", "foreign-task", "foreign-workflow", "foreign-request", "foreign-sha", "missing-check", "late-observation", "missing-attempt"])
def test_delivery_uses_only_exact_newer_coverage(fixture, replacement):
    folder, _, _ = fixture
    value, proof = merged_source(fixture)
    request = request_for(folder, proof)
    old = history_for(request, 101, "cancelled")
    new = history_for(request, 102, "success", "2026-10-01T10:01:00Z")
    proof["statusCheckRollup"][0].update(conclusion="CANCELLED", detailsUrl=old["checks"][0]["detailsUrl"])
    if replacement == "pending":
        new["status"], new["conclusion"] = "in_progress", None
        new["checks"][0].update(status="in_progress", conclusion=None)
    elif replacement == "failure":
        new["conclusion"] = new["checks"][0]["conclusion"] = "failure"
    elif replacement == "foreign-owner":
        new["repository"] = {**new["repository"], "owner": "foreign"}
    elif replacement == "foreign-task":
        new["taskId"] = "T0998"
    elif replacement == "foreign-workflow":
        new["workflow"] = {**new["workflow"], "name": "Unrelated"}
    elif replacement == "foreign-request":
        new["requestIds"] = ["unrelated"]
    elif replacement == "foreign-sha":
        new["coverage"]["requiredSha"] = new["headSha"] = "b" * 40
    elif replacement == "missing-check":
        new["checks"] = []
    elif replacement == "late-observation":
        new["coverage"]["createdAt"] = "2026-10-01T09:59:00Z"
        new["observedAt"] = "2026-10-01T12:00:00Z"
    elif replacement == "missing-attempt":
        new["runId"], new["attempt"] = 101, None
    value["remoteCi"] = {"activeRequests": [request] if replacement == "pending" else [], "runHistory": [old, new]}
    before = copy.deepcopy(value)
    answer = assess(value, folder, "close", pr_items=[proof])
    assert "metadata-invalid" not in {r["code"] for r in answer["reasons"]}, answer
    assert (answer["state"] == "eligible") == (replacement in {"success", "pending"}), answer
    assert value == before  # Neither supersession nor close assessment rewrites failure history.


@pytest.mark.parametrize("receipt", ["exact", "foreign-pr", "foreign-merge", "foreign-feature", "foreign-base"])
def test_feature_to_base_supersession_binds_exact_merged_pr(fixture, receipt):
    folder, _, _ = fixture
    value, proof = merged_source(fixture)
    request = request_for(folder, proof)
    old = history_for(request, 101, "cancelled")
    new = history_for(request, 102, "success", "2026-10-01T10:01:00Z")
    merge_sha = proof["mergeCommit"]["oid"]
    new.update(branch="main", headSha=merge_sha, requestIds=["base-request"])
    new["coverage"].update(requiredSha=merge_sha, merge={
        "featureRequestId": request["requestId"], "featureSha": proof["headRefOid"],
        "featureBranch": "feature", "mergeSha": merge_sha, "prUrl": proof["url"]})
    if receipt == "foreign-pr":
        new["coverage"]["merge"]["prUrl"] = proof["url"].replace("/7", "/8")
    elif receipt == "foreign-merge":
        new["coverage"]["merge"]["mergeSha"] = new["coverage"]["requiredSha"] = new["headSha"] = "b" * 40
    elif receipt == "foreign-feature":
        new["coverage"]["merge"]["featureSha"] = "b" * 40
    elif receipt == "foreign-base":
        new["branch"] = "other-base"
    proof["statusCheckRollup"][0].update(conclusion="CANCELLED", detailsUrl=old["checks"][0]["detailsUrl"])
    value["remoteCi"] = {"activeRequests": [], "runHistory": [old, new]}
    answer = assess(value, folder, "close", pr_items=[proof])
    assert "metadata-invalid" not in {r["code"] for r in answer["reasons"]}, answer
    assert (answer["state"] == "eligible") == (receipt == "exact"), answer


def two_repositories(fixture):
    folder, repo, scratch = fixture
    value, proof = merged_source(fixture)
    second = repo.with_name("second-source")
    git(repo.parent, "clone", "--branch", "feature", str(repo), str(second))
    git(second, "remote", "set-url", "origin", "https://github.com/fixture/second.git")
    git(second, "update-ref", "refs/remotes/origin/main", proof["mergeCommit"]["oid"])
    (scratch / "source-worktrees/second").symlink_to(second, target_is_directory=True)
    second_proof = {**copy.deepcopy(proof), "url": "https://github.com/fixture/second/pull/8", "number": 8}
    value["repositories"].append({**copy.deepcopy(value["repositories"][0]), "name": "second",
                                  "pullRequests": [{"number": 8, "url": second_proof["url"], "state": "MERGED", "ci": "success", "taskLink": str(folder)}]})
    (folder / "kanban.json").write_text(json.dumps(value))
    for kind in ("final-validation", "smoke"):
        result = invoke(folder, "run", "--repository", "second", "--kind", kind, "--", sys.executable, "-c", "print('second real check')")
        assert result.returncode == 0, result.stderr
    facts = json.loads((folder / "state" / "delivery-facts.json").read_text())["repositories"]
    facts["second"] = copy.deepcopy(facts["fixture"])
    record_facts(folder, {"repositories": facts, "noSource": None})
    return folder, json.loads((folder / "kanban.json").read_text()), [proof, second_proof]


@pytest.mark.parametrize("restriction", ["none", "missing-proof", "foreign-proof", "second-failure", "approval-isolation"])
def test_multi_repository_proof_and_approval_never_cross_scope(fixture, restriction):
    folder, value, proofs = two_repositories(fixture)
    if restriction == "missing-proof":
        proofs.pop()
    elif restriction == "foreign-proof":
        proofs[1]["url"] = "https://github.com/fixture/foreign/pull/8"
    elif restriction in {"second-failure", "approval-isolation"}:
        proofs[1]["statusCheckRollup"][0].update(conclusion="FAILURE", detailsUrl="https://github.com/fixture/second/actions/runs/202")
        if restriction == "approval-isolation":
            proofs[0]["statusCheckRollup"][0].update(conclusion="FAILURE", detailsUrl="https://github.com/fixture/fixture/actions/runs/101")
            value["operatorOverrides"] = [hosted_approval(folder)]
    answer = assess(value, folder, "close", pr_items=proofs)
    assert "metadata-invalid" not in {r["code"] for r in answer["reasons"]}, answer
    assert (answer["state"] == "eligible") == (restriction == "none"), answer
    if restriction in {"second-failure", "approval-isolation"}:
        assert any(r["code"] == "ci-failed" and r["repository"] == "second" for r in answer["reasons"])
    if restriction == "approval-isolation":
        assert not any(r["code"] == "ci-failed" and r["repository"] == "fixture" for r in answer["reasons"])
