"""Evidence-backed current cohort, with original adverse observations retained."""
import copy
import json
import subprocess
import sys
from unittest.mock import patch

import pytest
import test_rh_kanban_remote_ci as remote
from fixtures import async_ci_native, current_ci_cohort as cohort, real_ci_incidents

mod = remote.mod


@pytest.mark.parametrize("task_id, resolved", [("T1239", 1), ("T1249", 2), ("T1251", 1)])
def test_four_current_obligations_settle_and_do_not_resurrect(tmp_path, task_id, resolved):
    task = cohort.setup(tmp_path)[task_id]
    before = json.loads((task / "kanban.json").read_text())
    requests = copy.deepcopy(before["remoteCi"]["activeRequests"])
    responses = cohort.load()["responses"]
    with patch.object(mod, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, responses)):
        result = mod.observe_kanban(task / "kanban.json")
        assert (result["active"], result["failed"], result["resolved"]) == (0, 0, resolved)
        after = json.loads((task / "kanban.json").read_text())
        assert {k:v for k,v in before.items() if k != "remoteCi"} == {k:v for k,v in after.items() if k != "remoteCi"}
        for old in before["remoteCi"]["runHistory"]:
            assert any({k:v for k,v in old.items() if k != "requestIds"} ==
                       {k:v for k,v in current.items() if k != "requestIds"}
                       for current in after["remoteCi"]["runHistory"])
        for request in requests:
            assert any(request["requestId"] in h["requestIds"] and h["conclusion"] == "success"
                       for h in after["remoteCi"]["runHistory"])
        settled = (task / "kanban.json").read_bytes()
        assert not mod.observe_kanban(task / "kanban.json")["changed"]
        for request in requests:
            assert not mod.upsert_request(task / "kanban.json", request)["changed"]
        assert (task / "kanban.json").read_bytes() == settled


def test_current_fixture_is_valid_for_ordinary_app_startup(tmp_path):
    cohort.setup(tmp_path)
    command = [sys.executable, "-S", str(async_ci_native.__file__), "--cli", "validate-harness"]
    result = subprocess.run(command, cwd=tmp_path, env=async_ci_native.environment(tmp_path),
                            capture_output=True, text=True, timeout=60)
    assert result.returncode == 0, result.stdout + result.stderr


def test_current_public_observe_restart(tmp_path):
    tasks = cohort.setup(tmp_path)
    command = [sys.executable, "-S", str(async_ci_native.__file__), "--provider-cli",
               "kanban-remote-ci", "observe", "--workspace", str(tmp_path)]
    def observe():
        result = subprocess.run(command, cwd=tmp_path, env=async_ci_native.environment(tmp_path),
                                capture_output=True, text=True, timeout=60)
        assert result.returncode == 0, result.stderr
        return json.loads(result.stdout)
    first = observe()
    assert (first["active"], first["failed"], first["resolved"]) == (0, 0, 4)
    settled = {key:(task / "kanban.json").read_bytes() for key,task in tasks.items()}
    second = observe()
    assert (second["active"], second["resolved"], second["changed"]) == (0, 0, 0)
    assert {key:(task / "kanban.json").read_bytes() for key,task in tasks.items()} == settled
    for task_id, contract in cohort.load()["contracts"].items():
        for request in contract["remoteCi"]["activeRequests"]:
            argv = [sys.executable, "-S", str(async_ci_native.__file__), "--provider-cli",
                    "kanban-remote-ci", "register", "--task", str(tasks[task_id]),
                    "--kind", request["kind"], "--repository", "eye1/pivan",
                    "--target-ref", request["targetRef"], "--target-branch", request["targetBranch"],
                    "--required-sha", request["requiredSha"], "--registered-at", request["registeredAt"],
                    "--pr-number", str(request["pullRequest"]["number"]), "--pr-url", request["pullRequest"]["url"]]
            for key in ("name", "path", "id"):
                if request["workflow"].get(key):
                    argv.extend(["--workflow-" + key, str(request["workflow"][key])])
            for name in request["requiredChecks"]:
                argv.extend(["--required-check", name])
            result = subprocess.run(argv, cwd=tmp_path, env=async_ci_native.environment(tmp_path),
                                    capture_output=True, text=True, timeout=60)
            assert result.returncode == 0, result.stderr
            assert not json.loads(result.stdout)["changed"]
    assert {key:(task / "kanban.json").read_bytes() for key,task in tasks.items()} == settled


@pytest.mark.parametrize("conclusion", ["failure", "timed_out", "action_required"])
def test_actual_scaffold_alarm_retires_by_later_outcome_without_claiming_na(tmp_path, conclusion):
    task = cohort.setup(tmp_path)["T1239"]
    metadata = json.loads((task / "kanban.json").read_text())
    for entry in metadata["remoteCi"]["runHistory"]:
        for job in entry["checks"]:
            if job["name"] == "Scaffold ownership" and job["conclusion"] == "cancelled":
                job["conclusion"] = conclusion
    (task / "kanban.json").write_text(json.dumps(metadata))
    responses = cohort.load()["responses"]
    with patch.object(mod, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, responses)):
        assert mod.observe_kanban(task / "kanban.json")["active"] == 0
        after = json.loads((task / "kanban.json").read_text())
        for old in metadata["remoteCi"]["runHistory"]:
            assert any({k:v for k,v in old.items() if k != "requestIds"} ==
                       {k:v for k,v in saved.items() if k != "requestIds"} for saved in after["remoteCi"]["runHistory"])


@pytest.mark.parametrize("fault", ["original-applicable", "no-original-witness", "attempt", "repository",
                                  "workflow", "branch", "head", "truncated", "unsupported", "no-replacement",
                                  "replacement-conclusion", "malformed-output"])
def test_alarm_no_longer_requires_auxiliary_scaffold_applicability(tmp_path, fault):
    task = cohort.setup(tmp_path)["T1239"]
    responses = cohort.load()["responses"]
    metadata = json.loads((task / "kanban.json").read_text())
    if fault in {"original-applicable", "no-original-witness"}:
        original_observations = [*metadata["remoteCi"]["runHistory"],
                                 metadata["remoteCi"]["activeRequests"][0]["lastObservation"]]
        for entry in original_observations:
            for job in entry.get("checks") or []:
                if job["name"] == "Scaffold ownership" and job["conclusion"] == "skipped":
                    job["conclusion"] = "success" if fault == "original-applicable" else "cancelled"
        (task / "kanban.json").write_text(json.dumps(metadata))
    for key, receipt in responses.items():
        args = json.loads(key)
        data = receipt.get("data")
        if not isinstance(data, dict):
            continue
        if args[:2] == ["run", "view"] and args[2] in {"37676093310", "37688395445"} and fault in {"original-applicable", "no-original-witness"}:
            for job in data["jobs"]:
                if job["name"] == "Scaffold ownership":
                    job["conclusion"] = "success" if fault == "original-applicable" else "cancelled"
        if args[0] == "api" and "/actions/runs/" in args[-1] and data.get("conclusion") == "success" and fault == "replacement-conclusion":
            data["conclusion"] = "failure"
        if args[:2] == ["run", "view"] and fault == "malformed-output":
            data["jobs"].append("malformed provider job")
        if args[:2] == ["run", "view"] and fault == "no-replacement":
            for job in data["jobs"]:
                if job["name"] == "Scaffold ownership":
                    job["conclusion"] = "cancelled"
        if "/git/trees/" in args[-1] and fault in {"truncated", "unsupported"}:
            if fault == "truncated":
                data["truncated"] = True
            else:
                next(item for item in data["tree"] if item["path"] == ".github/workflows/ci.yaml")["sha"] = "unknown"
        if args == ["api", "repos/eye1/pivan/actions/runs/37676093310"] and fault in {"attempt", "repository", "workflow", "branch", "head"}:
            field, value = {"attempt": ("run_attempt", 2), "repository": ("repository", {"full_name": "foreign/repo"}),
                            "workflow": ("path", "foreign.yaml"), "branch": ("head_branch", "foreign"),
                            "head": ("head_sha", "foreign")}[fault]
            data[field] = value
    with patch.object(mod, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, responses)):
        # Auxiliary applicability witness identity/trees are not alarm proof.
        # Actual current cancellation/malformed jobs still refuse settlement.
        assert mod.observe_kanban(task / "kanban.json")["active"] == (1 if fault in {"no-replacement", "malformed-output"} else 0)


@pytest.mark.parametrize("task_id", ["T1249", "T1251"])
def test_harness_alarm_accepts_successful_workflow_with_legitimate_skip(tmp_path, task_id):
    task = cohort.setup(tmp_path)[task_id]
    responses = cohort.load()["responses"]
    for key, receipt in responses.items():
        if json.loads(key)[:2] == ["run", "view"]:
            for job in receipt["data"]["jobs"]:
                if job["name"] == "Harness tooling (Linux)" and job["conclusion"] == "success":
                    job["conclusion"] = "skipped"
    with patch.object(mod, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, responses)):
        assert mod.observe_kanban(task / "kanban.json")["active"] == 0


@pytest.mark.parametrize("fault", ["nonzero", "boolean-count", "incomplete", "attempt", "unavailable"])
def test_pre_enumeration_cancellation_is_not_missing_failed_jobs(tmp_path, fault):
    task = cohort.setup(tmp_path)["T1251"]
    responses = cohort.load()["responses"]
    key = json.dumps(["api", "repos/eye1/pivan/actions/runs/37759808450/attempts/1/jobs?per_page=100"], separators=(",", ":"))
    if fault == "nonzero":
        responses[key]["data"]["total_count"] = 1
    elif fault == "boolean-count":
        responses[key]["data"]["total_count"] = False
    elif fault == "incomplete":
        del responses[key]["data"]["jobs"]
    elif fault == "unavailable":
        responses[key] = {"error": "provider witness unavailable"}
    else:
        runkey = json.dumps(["api", "repos/eye1/pivan/actions/runs/37759808450"], separators=(",", ":"))
        responses[runkey]["data"]["run_attempt"] = 2
    with patch.object(mod, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, responses)):
        assert mod.observe_kanban(task / "kanban.json")["active"] == 1


def test_unrelated_intake_enrollment_is_not_a_fifth_oracle():
    data = cohort.load()
    unrelated = data["unrelatedRequest"]
    assert unrelated["requestId"] == "E0005-T1239-eye1-pivan-feature-d7e85460d77d65b5"
    assert all(unrelated not in c["remoteCi"]["activeRequests"] for c in data["contracts"].values())
