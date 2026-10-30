"""Sanitized cancelled-heavy → revised feature/main/nightly causal sequence.

The original event/attempt/jobs shape was read from the exact incident provider
on 2026-10-30. Repository, revisions and IDs below are synthetic. The enrolled workflow's later success retires the historical alarm without
job/content equivalence. A separate nightly workflow is not that witness.
"""
import copy
import json
import subprocess
import sys
from unittest.mock import patch

import pytest
import test_rh_kanban_remote_ci as remote
from fixtures.stranded_ci_workspace import stranded
from fixtures import async_ci_native, outcome_ci
import remote_ci_attempts as attempts

mod = remote.mod


def sequence(tmp_path, *, covered=False):
    task, metadata, pr, runs = stranded(tmp_path, "old-head")
    request = metadata["remoteCi"]["activeRequests"][0]
    repository = request["repository"]
    full_name = f"{repository['owner']}/{repository['name']}"
    heavy = "macOS quality, build and isolated smoke"
    light = "Lightweight Linux quality"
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
    success["checks"] = [{**original_job, "name": heavy if covered else light,
                          "conclusion": "success", "detailsUrl": success["runUrl"] + "/job/2010"}]
    revised = {**old, "databaseId": 101, "url": old["url"].rsplit("/", 1)[0] + "/101",
               "headSha": pr["headRefOid"], "conclusion": "success", "createdAt": "2026-10-06T12:05:00Z"}
    runs["feature"].append(revised)
    # Separate workflow is retained but cannot be borrowed by same-scope proof.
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


@pytest.mark.parametrize("route", ["feature-only", "main-only"])
@pytest.mark.parametrize("conclusion", ["cancelled", "failure"])
@pytest.mark.parametrize("legacy_checks", [False, True])
def test_public_observation_retires_renamed_outcome_independently(tmp_path, route, conclusion, legacy_checks):
    task, before, pr, runs, raw, job, query, success = sequence(tmp_path)
    request = before["remoteCi"]["activeRequests"][0]
    if legacy_checks:
        request["requiredChecks"] = ["macOS quality, build and isolated smoke"]
        old_id = request["requestId"]
        request["requestId"] = mod.deterministic_request_id(request)
        for entry in before["remoteCi"]["runHistory"]:
            entry["requestIds"] = [request["requestId"] if rid == old_id else rid for rid in entry["requestIds"]]
    raw["conclusion"] = job["conclusion"] = runs["feature"][0]["conclusion"] = conclusion
    request["lastObservation"]["conclusion"] = conclusion
    request["lastObservation"]["checks"][0]["conclusion"] = conclusion
    before["remoteCi"]["runHistory"][0]["conclusion"] = conclusion
    before["remoteCi"]["runHistory"][0]["checks"][0]["conclusion"] = conclusion
    if route == "feature-only":
        runs["main"] = []
        before["remoteCi"]["runHistory"] = before["remoteCi"]["runHistory"][:1]
        pr["state"] = "OPEN"
    else:
        runs["feature"] = runs["feature"][:1]
    (task / "kanban.json").write_text(json.dumps(before))
    request = before["remoteCi"]["activeRequests"][0]
    original_checks = before["remoteCi"]["runHistory"][0]["checks"]
    def checks(repo, run, names):
        return original_checks if mod.run_id(run) == 100 else success["checks"]
    with patch.object(mod, "candidate_runs", side_effect=lambda r: runs[r["targetBranch"]]), patch.object(
        mod, "gh_json", side_effect=query
    ), patch.object(mod, "pr_view_for_request", return_value=pr), patch.object(mod, "relevant_checks", side_effect=checks):
        result = mod.observe_kanban(task / "kanban.json")
        after = json.loads((task / "kanban.json").read_text())
        assert (result["active"], result["failed"], result["resolved"]) == (0, 0, 1)
        assert {k:v for k,v in before.items() if k != "remoteCi"} == {k:v for k,v in after.items() if k != "remoteCi"}
        for receipt in before["remoteCi"]["runHistory"]:
            assert any({k:v for k,v in saved.items() if k != "requestIds"} ==
                       {k:v for k,v in receipt.items() if k != "requestIds"} for saved in after["remoteCi"]["runHistory"])
        assert mod.retained_contract_passed(after, request)
        assert not mod.upsert_request(task / "kanban.json", request)["changed"]
        replacement = after["remoteCi"]["runHistory"][-1]
        assert replacement["checks"] == success["checks"]
        assert replacement["runId"] == (101 if route == "feature-only" else 201)
        assert request["requestId"] in replacement["requestIds"]
        saved = (task / "kanban.json").read_bytes()
        assert not mod.observe_kanban(task / "kanban.json")["changed"]
        assert (task / "kanban.json").read_bytes() == saved


@pytest.mark.parametrize("conclusion,checks,category", [
    ("cancelled", [("cancelled", "completed")], "historical-cancellation"),
    ("cancelled", [("failure", "completed")], "executable-failure"),
    ("failure", [("timed_out", "completed")], "executable-failure"),
    ("failure", [], "unknown"),
    ("cancelled", [], "unknown"),
    ("cancelled", [(None, "in_progress")], "unknown"),
    ("failure", [("failure", "in_progress")], "unknown"),
])
def test_observation_classification_preserves_adverse_history_and_unknowns(tmp_path, conclusion, checks, category):
    _, metadata, _, _, _, _, _, _ = sequence(tmp_path)
    request = metadata["remoteCi"]["activeRequests"][0]
    observation = request["lastObservation"]
    observation.update(conclusion=conclusion, error="proof unavailable\ncontext",
                       checks=[{"name": "job", "conclusion": c, "status": s} for c, s in checks])
    before = copy.deepcopy(request)
    details = mod.request_diagnostics([request], [])
    assert details == [{"requestId": request["requestId"], "category": category,
                        "reason": "proof unavailable context", "runUrl": observation["runUrl"]}]
    assert request == before
    # A real failed job in retained history still leads over a later cancellation.
    history = metadata["remoteCi"]["runHistory"][:1]
    history[0]["conclusion"] = "failure"
    history[0]["checks"][0]["conclusion"] = "failure"
    assert mod.request_diagnostics([request], history)[0]["category"] == "executable-failure"


@pytest.mark.parametrize("route", ["feature-only", "main-only"])
def test_exact_incident_public_restart_registration_and_unrelated_alarm(tmp_path, route):
    task = outcome_ci.setup(tmp_path, route)["T0010"]
    path = task / "kanban.json"
    before = json.loads(path.read_text())
    target = before["remoteCi"]["activeRequests"][0]
    sentinel = before["remoteCi"]["activeRequests"][1]
    assert target["requestId"] == outcome_ci.TARGET
    command = [sys.executable, "-S", str(async_ci_native.__file__), "--provider-cli"]
    def invoke(args):
        result = subprocess.run(command + args, cwd=tmp_path, env=async_ci_native.environment(tmp_path),
                                capture_output=True, text=True, timeout=30)
        assert result.returncode == 0, result.stdout + result.stderr
        return json.loads(result.stdout)
    first = invoke(["kanban-remote-ci", "observe", "--workspace", str(tmp_path)])
    assert (first["active"], first["failed"], first["resolved"]) == (1, 1, 1), first
    after = json.loads(path.read_text())
    assert [r["requestId"] for r in after["remoteCi"]["activeRequests"]] == [sentinel["requestId"]]
    assert {k:v for k,v in before.items() if k != "remoteCi"} == {k:v for k,v in after.items() if k != "remoteCi"}
    for receipt in before["remoteCi"]["runHistory"]:
        assert any({k:v for k,v in saved.items() if k != "requestIds"} ==
                   {k:v for k,v in receipt.items() if k != "requestIds"} for saved in after["remoteCi"]["runHistory"])
    successful = [h for h in after["remoteCi"]["runHistory"] if outcome_ci.TARGET in h["requestIds"] and h["conclusion"] == "success"]
    assert len(successful) == 1
    assert successful[0]["runId"] == (41050018725 if route == "feature-only" else 41050189808)
    assert [j["name"] for j in successful[0]["checks"]] == ["Lightweight Linux quality"]
    settled = path.read_bytes()
    restarted = invoke(["kanban-remote-ci", "observe", "--workspace", str(tmp_path)])
    assert (restarted["active"], restarted["failed"], restarted["resolved"], restarted["changed"]) == (1, 1, 0, 0)
    args = ["kanban-remote-ci", "register", "--task", str(task), "--repository", "codexa-bh/family-adventure-books",
            "--repo-label", target["repository"]["label"], "--kind", "feature", "--workflow-name", "CI",
            "--workflow-path", target["workflow"]["path"], "--target-branch", target["targetBranch"],
            "--target-ref", target["targetRef"], "--required-sha", target["requiredSha"], "--pr-number", "2",
            "--pr-url", target["pullRequest"]["url"], "--registered-at", target["registeredAt"]]
    assert not invoke(args)["changed"]
    from fixtures import real_ci_incidents
    responses = outcome_ci.dataset(route)["responses"]
    with patch.object(mod, "gh_json", side_effect=lambda argv: real_ci_incidents.query(argv, responses)):
        assert mod.retained_contract_passed(after, target)
        assert not mod.upsert_request(path, target)["changed"]
    assert path.read_bytes() == settled
    calls = [json.loads(line) for line in (tmp_path / "queries.jsonl").read_text().splitlines()]
    assert not any("/git/trees/" in " ".join(call) for call in calls)
    assert all(call[:2] not in (["run", "rerun"], ["pr", "merge"]) for call in calls)


@pytest.mark.parametrize("fault", ["repo", "workflow", "branch", "inclusion", "older", "equal", "missing-order",
                                   "pending", "failed", "foreign-head-repo", "unavailable", "later-failure", "nightly-only"])
def test_exact_incident_rejects_unrelated_unordered_or_unavailable_success(tmp_path, fault):
    from fixtures import real_ci_incidents
    task = outcome_ci.setup(tmp_path, "feature-only")["T0010"]
    before = json.loads((task / "kanban.json").read_text())
    data = outcome_ci.dataset("feature-only")
    for key, response in list(data["responses"].items()):
        args, raw = json.loads(key), response["data"]
        if args[:2] == ["run", "list"] and isinstance(raw, list) and len(raw) == 2:
            newer = raw[1]
            if fault == "repo": newer["url"] = newer["url"].replace("codexa-bh", "foreign")
            elif fault == "workflow": newer["workflowName"] = "Nightly macOS"
            elif fault == "branch": newer["headBranch"] = "other"
            elif fault in {"older", "equal", "missing-order"}:
                newer["createdAt"] = {"older": "2026-10-29T11:20:11Z", "equal": raw[0]["createdAt"], "missing-order": None}[fault]
            elif fault in {"pending", "failed"}:
                newer.update(status="in_progress" if fault == "pending" else "completed",
                             conclusion=None if fault == "pending" else "failure")
            elif fault == "nightly-only": raw.pop()
            elif fault == "later-failure":
                raw.append({**raw[0], "databaseId": 999, "url": raw[0]["url"].rsplit("/", 1)[0] + "/999",
                            "createdAt": "2026-10-30T13:00:00Z"})
        if "/compare/" in args[-1] and fault == "inclusion": raw["status"] = "diverged"
        if args[:1] == ["api"] and args[-1].endswith("/41050018725/attempts/1"):
            if fault == "foreign-head-repo": raw["head_repository"]["full_name"] = "foreign/repo"
            elif fault in {"older", "equal", "missing-order"}:
                raw["created_at"] = {"older": "2026-10-29T11:20:11Z", "equal": "2026-10-30T11:20:11Z", "missing-order": None}[fault]
            elif fault == "unavailable": response.clear(); response["error"] = "provider unavailable"
    if fault == "later-failure":
        args = ["run", "view", "999", "--repo", "codexa-bh/family-adventure-books", "--json", "jobs"]
        data["responses"][json.dumps(args, separators=(",", ":"))] = {"data": {"jobs": before["remoteCi"]["runHistory"][0]["checks"]}}
    with patch.object(mod, "_gh_json", side_effect=lambda args: real_ci_incidents.query(args, data["responses"])):
        result = mod.observe_kanban(task / "kanban.json")
    after = json.loads((task / "kanban.json").read_text())
    assert outcome_ci.TARGET in {r["requestId"] for r in after["remoteCi"]["activeRequests"]}, result
    assert before["remoteCi"]["runHistory"][0] in after["remoteCi"]["runHistory"]
    assert not any(h["conclusion"] == "success" and outcome_ci.TARGET in h["requestIds"] for h in after["remoteCi"]["runHistory"])
