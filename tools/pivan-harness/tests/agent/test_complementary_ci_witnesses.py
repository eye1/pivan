"""Ordered per-job composition under exact supported provider/input facts."""
import copy
import json
import subprocess
import sys
from unittest.mock import patch

import pytest
import test_incremental_remote_ci as incremental
import test_incremental_ci_inputs as inputs
from incremental_ci_jobs import CHECKS, FRONTEND, RUST, job

mod = incremental.mod


def scenario(tmp_path):
    _, request, runs, _, _ = incremental.fixture(tmp_path)
    request["requiredSha"] = "abc123"
    request["requestId"] = mod.deterministic_request_id(request)
    original = {**runs[0], "headSha": "abc123", "conclusion": "failure"}
    middle = {**runs[1], "databaseId": 200, "headSha": "def456", "conclusion": "success",
              "url": "https://github.com/example-org/repohub-gui/actions/runs/200", "createdAt": "2026-07-22T12:05:00Z"}
    final = {**middle, "databaseId": 300, "headSha": "ghi789",
             "url": "https://github.com/example-org/repohub-gui/actions/runs/300", "createdAt": "2026-07-22T12:10:00Z"}
    original["createdAt"] = "2026-07-22T12:00:00Z"
    runs = [original, middle, final]
    jobs = {100: [job(name, "failure" if name in {*RUST, "Harness tooling (Linux)", "Frontend Tests (Vitest 2/2)"} else "success") for name in CHECKS],
            200: [job(name) for name in CHECKS if name not in FRONTEND],
            300: [job(name) for name in CHECKS if name not in {*RUST, "Harness tooling (Linux)"}]}
    jobs[200].append(job("matrix.name", "skipped"))
    jobs[300].append(job("matrix.name", "skipped"))
    trees = {revision: inputs.tree({"src/App.tsx": "new" if revision == "ghi789" else "old",
                                   "src-tauri/src/measurement_storage.rs": "old" if revision == "abc123" else "repaired",
                                   "tools/pivan-harness/runtime/agent/example.py": "old" if revision == "abc123" else "repaired"})
             for revision in ("abc123", "def456", "ghi789")}
    responses = {}
    for run in runs:
        rid = run["databaseId"]
        responses[f"repos/example-org/repohub-gui/actions/runs/{rid}"] = {
            "id": rid, "head_sha": run["headSha"], "head_branch": "main", "event": "push",
            "path": ".github/workflows/ci.yaml", "run_attempt": 1, "name": "CI", "status": "completed",
            "conclusion": run["conclusion"], "created_at": run["createdAt"],
            "repository": {"full_name": "example-org/repohub-gui"}}
        responses[f"repos/example-org/repohub-gui/actions/runs/{rid}/jobs?per_page=100"] = {"total_count": len(jobs[rid]), "jobs": jobs[rid]}
    for revision, tree in trees.items():
        responses[f"repos/example-org/repohub-gui/git/trees/{revision}?recursive=1"] = tree
    for before, after in (("abc123", "def456"), ("abc123", "ghi789"), ("def456", "ghi789")):
        responses[f"repos/example-org/repohub-gui/compare/{before}...{after}"] = {"status": "ahead"}
    return request, runs, jobs, responses


def observe(request, runs, jobs, responses):
    with patch.object(mod, "candidate_runs", return_value=runs), patch.object(
        mod, "relevant_checks", side_effect=lambda repo, run, names: jobs[run["databaseId"]]
    ), patch.object(mod, "gh_json", side_effect=lambda args: copy.deepcopy(responses[args[1]])):
        return mod.observe_request(request)


def test_complementary_success_is_retained_as_raw_witness_without_fictional_jobs(tmp_path):
    request, runs, jobs, responses = scenario(tmp_path)
    action, updated, history = observe(request, runs, jobs, responses)
    assert action == "success-cleared" and updated is None
    # T1465 settles pinned delivery at its first applicable successful outcome.
    assert [entry["runId"] for entry in history] == [100, 200]
    assert all(entry["checks"] == jobs[entry["runId"]] for entry in history)
    assert not any(check["name"] in FRONTEND for check in history[-1]["checks"])


def test_retained_composition_restart_and_equivalent_registration_are_byte_noops(tmp_path):
    request, runs, jobs, responses = scenario(tmp_path)
    path = next(tmp_path.glob("epics/*/T*/kanban.json"))
    metadata = incremental.remote.canonical()
    metadata["remoteCi"] = {"activeRequests": [request], "runHistory": []}
    path.write_text(json.dumps(metadata))
    with patch.object(mod, "candidate_runs", return_value=runs), patch.object(
        mod, "relevant_checks", side_effect=lambda repo, run, names: jobs[run["databaseId"]]
    ), patch.object(mod, "gh_json", side_effect=lambda args: copy.deepcopy(responses[args[1]])):
        assert mod.observe_kanban(path)["resolved"] == 1
        settled = path.read_bytes()
        assert mod.retained_contract_passed(json.loads(settled), request)
        assert not mod.observe_kanban(path)["changed"]
        assert not mod.upsert_request(path, request)["changed"]
        assert path.read_bytes() == settled


def public_dataset(tmp_path):
    request, runs, jobs, responses = scenario(tmp_path)
    request.update(epicId="E0005", taskId="T0998")
    request["requestId"] = mod.deterministic_request_id(request)
    captured = {json.dumps(["api", key], separators=(",", ":")): {"data": value} for key, value in responses.items()}
    args = ["run", "list", "--repo", "example-org/repohub-gui", "--workflow", ".github/workflows/ci.yaml",
            "--branch", "main", "--limit", "20", "--json",
            "databaseId,url,headSha,headBranch,status,conclusion,workflowName,name,displayTitle,createdAt,updatedAt"]
    captured[json.dumps(args, separators=(",", ":"))] = {"data": runs}
    for run in runs:
        args = ["run", "view", str(run["databaseId"]), "--repo", "example-org/repohub-gui", "--json", "jobs"]
        captured[json.dumps(args, separators=(",", ":"))] = {"data": {"jobs": jobs[run["databaseId"]]}}
    return {"contracts": {"T0998": {"remoteCi": {"activeRequests": [request], "runHistory": []}}}, "responses": captured}


def test_public_eligible_composition_restart_and_equivalent_registration(tmp_path):
    from fixtures import async_ci_native, real_ci_incidents
    dataset = public_dataset(tmp_path / "scenario")
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    task = real_ci_incidents.setup(workspace, dataset=dataset)["T0998"]
    argv = [sys.executable, "-S", str(async_ci_native.__file__), "--cli", "kanban-remote-ci", "observe", "--workspace", str(workspace)]
    def invoke(command):
        result = subprocess.run(command, cwd=workspace, env=async_ci_native.environment(workspace), capture_output=True, text=True, timeout=60)
        assert result.returncode == 0, result.stdout + result.stderr
        return json.loads(result.stdout)
    first = invoke(argv)
    assert (first["active"], first["failed"], first["resolved"]) == (0, 0, 1)
    settled = (task / "kanban.json").read_bytes()
    assert invoke(argv)["changed"] == 0
    request = dataset["contracts"]["T0998"]["remoteCi"]["activeRequests"][0]
    register = [sys.executable, "-S", str(async_ci_native.__file__), "--cli", "kanban-remote-ci", "register",
                "--task", str(task), "--kind", "base", "--repository", "example-org/repohub-gui", "--repo-label", "repohub-gui",
                "--workflow-name", "CI", "--workflow-path", ".github/workflows/ci.yaml", "--target-ref", "refs/heads/main",
                "--target-branch", "main", "--required-sha", "abc123", "--registered-at", request["registeredAt"],
                "--pr-number", "739", "--pr-url", request["pullRequest"]["url"]]
    for name in request["requiredChecks"]: register.extend(["--required-check", name])
    assert not invoke(register)["changed"]
    assert (task / "kanban.json").read_bytes() == settled


@pytest.mark.parametrize("fault", ["absent", "early", "later-failure", "changed-input", "attempt",
                                  "missing-jobs", "duplicate", "matrix-topology", "partial-matrix", "repository", "workflow", "branch", "sha", "inclusion"])
def test_no_composition_without_actual_ordered_input_bound_pass(tmp_path, fault):
    request, runs, jobs, responses = scenario(tmp_path)
    if fault == "absent": jobs[200] = [check for check in jobs[200] if check["name"] != "Rust Build"]
    if fault == "early":
        runs[1]["createdAt"] = responses["repos/example-org/repohub-gui/actions/runs/200"]["created_at"] = "2026-07-22T11:00:00Z"
    if fault == "later-failure":
        runs[1]["conclusion"] = responses["repos/example-org/repohub-gui/actions/runs/200"]["conclusion"] = "failure"
        next(check for check in jobs[200] if check["name"] == "Rust Build")["conclusion"] = "failure"
    if fault == "changed-input":
        next(x for x in responses["repos/example-org/repohub-gui/git/trees/ghi789?recursive=1"]["tree"]
             if x["path"] == "src-tauri/src/measurement_storage.rs")["sha"] = "changed"
    if fault in {"attempt", "repository", "workflow", "branch", "sha"}:
        field, value = {"attempt": ("run_attempt", 2), "repository": ("repository", {"full_name": "foreign/repo"}),
                        "workflow": ("path", "foreign.yaml"), "branch": ("head_branch", "foreign"), "sha": ("head_sha", "foreign")}[fault]
        responses["repos/example-org/repohub-gui/actions/runs/200"][field] = value
    if fault == "missing-jobs": responses["repos/example-org/repohub-gui/actions/runs/200/jobs?per_page=100"]["total_count"] += 1
    if fault == "duplicate":
        jobs[200].append(copy.deepcopy(next(check for check in jobs[200] if check["name"] == "Rust Build")))
        responses["repos/example-org/repohub-gui/actions/runs/200/jobs?per_page=100"]["total_count"] += 1
    if fault == "matrix-topology":
        jobs[200].append(job("matrix.name", "skipped"))
        responses["repos/example-org/repohub-gui/actions/runs/200/jobs?per_page=100"]["total_count"] += 1
    if fault == "partial-matrix":
        jobs[200][:] = [check for check in jobs[200] if check["name"] != "Rust Clippy"]
        responses["repos/example-org/repohub-gui/actions/runs/200/jobs?per_page=100"]["total_count"] -= 1
    if fault == "inclusion": responses["repos/example-org/repohub-gui/compare/def456...ghi789"]["status"] = "diverged"
    # Keep these per-job composition negatives at the coverage API. Historical
    # alarm retirement no longer consumes intermediate-job/input equivalence.
    with patch.object(mod, "gh_json", side_effect=lambda args: copy.deepcopy(responses[args[1]])):
        assert not mod.effective_checks_passed(request, {**runs[2], "checks": jobs[300]}, jobs[300],
            [{**runs[0], "checks": jobs[100]}], successes=[{**runs[1], "checks": jobs[200]}])[0]
