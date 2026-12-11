from fixtures.retained_ci_contract import retained_contract_passed
import copy
import json
from unittest.mock import patch

import test_incremental_remote_ci as incremental
from incremental_ci_jobs import CHECKS, FRONTEND, RUST, job
import remote_ci_observation as observation

from remote_ci_receipt_compat import deterministic_request_id
from remote_ci_registration import upsert_request


def scenario(tmp_path):
    _, request, runs, _, _ = incremental.fixture(tmp_path)
    request["requiredSha"] = "abc123"
    request["requestId"] = deterministic_request_id(request)
    original = {**runs[0], "headSha": "abc123", "conclusion": "failure"}
    middle = {**runs[1], "databaseId": 200, "headSha": "def456", "conclusion": "success",
              "url": "https://github.com/example-org/repohub-gui/actions/runs/200", "createdAt": "2026-07-22T12:05:00Z"}
    final = {**middle, "databaseId": 300, "headSha": "ghi789",
             "url": "https://github.com/example-org/repohub-gui/actions/runs/300", "createdAt": "2026-07-22T12:10:00Z"}
    original["createdAt"] = "2026-07-22T12:00:00Z"
    runs = [original, middle, final]
    jobs = {100: [job(name, "failure" if name in {*RUST, "Harness tooling (Linux)", "Frontend Tests (Vitest 2/3)"} else "success") for name in CHECKS],
            200: [job(name) for name in CHECKS if name not in FRONTEND],
            300: [job(name) for name in CHECKS if name not in {*RUST, "Harness tooling (Linux)"}]}
    jobs[200].append(job("matrix.name", "skipped"))
    jobs[300].append(job("matrix.name", "skipped"))
    responses = {}
    for run in runs:
        rid = run["databaseId"]
        responses[f"repos/example-org/repohub-gui/actions/runs/{rid}"] = {
            "id": rid, "head_sha": run["headSha"], "head_branch": "main", "event": "push",
            "path": ".github/workflows/ci.yaml", "run_attempt": 1, "name": "CI", "status": "completed",
            "conclusion": run["conclusion"], "created_at": run["createdAt"],
            "repository": {"full_name": "example-org/repohub-gui"}}
        responses[f"repos/example-org/repohub-gui/actions/runs/{rid}/jobs?per_page=100"] = {"total_count": len(jobs[rid]), "jobs": jobs[rid]}
    for before, after in (("abc123", "def456"), ("abc123", "ghi789"), ("def456", "ghi789")):
        responses[f"repos/example-org/repohub-gui/compare/{before}...{after}"] = {"status": "ahead"}
    return request, runs, jobs, responses


def observe(request, runs, jobs, responses):
    with patch.object(observation, "candidate_runs", return_value=runs), patch.object(
        observation, "relevant_checks", side_effect=lambda repo, run, names: jobs[run["databaseId"]]
    ), patch.object(observation, "gh_json", side_effect=lambda args: copy.deepcopy(responses[args[1]])):
        return observation.observe_request(request)


def test_replacement_workflow_receipt_preserves_observed_job_results(tmp_path):
    request, runs, jobs, responses = scenario(tmp_path)
    action, updated, history = observe(request, runs, jobs, responses)
    assert action == "success-cleared" and updated is None
    assert [entry["runId"] for entry in history] == [100, 200]
    assert all(entry["checks"] == jobs[entry["runId"]] for entry in history)
    assert not any(check["name"] in FRONTEND for check in history[-1]["checks"])


def test_replacement_receipt_prevents_duplicate_enrollment_without_rewriting_history(tmp_path):
    request, runs, jobs, responses = scenario(tmp_path)
    path = next(tmp_path.glob("epics/*/T*/kanban.json"))
    metadata = incremental.remote.canonical()
    metadata["remoteCi"] = {"activeRequests": [request], "runHistory": []}
    path.write_text(json.dumps(metadata))
    with patch.object(observation, "candidate_runs", return_value=runs), patch.object(
        observation, "relevant_checks", side_effect=lambda repo, run, names: jobs[run["databaseId"]]
    ), patch.object(observation, "gh_json", side_effect=lambda args: copy.deepcopy(responses[args[1]])):
        action, _, proof = observation.observe_request(request)
        assert action == "success-cleared"
        metadata["remoteCi"] = {"activeRequests": [], "runHistory": proof}
        path.write_text(json.dumps(metadata))
        settled = path.read_bytes()
        assert retained_contract_passed(metadata, request)
        assert not upsert_request(path, request)["changed"]
        assert path.read_bytes() == settled
