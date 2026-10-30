"""Disconnected retired-history reconciliation, not connected base observation."""
import copy
import json
import subprocess
import sys
from contextlib import contextmanager
from unittest.mock import patch

import pytest
import test_rh_kanban_remote_ci as remote
from fixtures.stranded_ci_workspace import stranded
from fixtures import async_ci_native

mod = remote.mod


@contextmanager
def provider(root, pr, runs, *, inclusion=True):
    jobs = json.loads((root / "jobs.json").read_text())
    with patch.object(mod, "candidate_runs", side_effect=lambda request: runs[request["targetBranch"]]), patch.object(
        mod, "gh_json", side_effect=RuntimeError("fixture historical witness unavailable")
    ), patch.object(mod, "pr_view_for_request", return_value=pr
    ), patch.object(mod, "relevant_checks", side_effect=lambda repo, run, names: jobs[str(mod.run_id(run))]), patch.object(
        mod, "base_sha_covered", return_value=inclusion
    ), patch.object(mod, "unchanged_check_inputs", return_value=True):
        yield


@pytest.mark.parametrize("scenario", ["repair", "old-head", "release"])
@pytest.mark.parametrize("base_first", [False, True])
def test_history_only_incidents_converge_and_reregister_without_resurrection(tmp_path, scenario, base_first):
    task, before, pr, runs = stranded(tmp_path, scenario)
    feature = before["remoteCi"]["activeRequests"][0]
    raw_failure, raw_success = copy.deepcopy(before["remoteCi"]["runHistory"])
    assert feature["requestId"] not in raw_success["requestIds"]
    if base_first:
        before["remoteCi"]["runHistory"].reverse()
        (task / "kanban.json").write_text(json.dumps(before))
    with provider(tmp_path, pr, runs):
        result = mod.observe_kanban(task / "kanban.json")
        assert (result["active"], result["failed"], result["resolved"]) == (0, 0, 1)
        after = json.loads((task / "kanban.json").read_text())
        assert {k: v for k, v in after.items() if k != "remoteCi"} == {k: v for k, v in before.items() if k != "remoteCi"}
        assert raw_failure in after["remoteCi"]["runHistory"]
        success = after["remoteCi"]["runHistory"][-1]
        assert {k: v for k, v in success.items() if k != "requestIds"} == {k: v for k, v in raw_success.items() if k != "requestIds"}
        assert feature["requestId"] in success["requestIds"]
        settled = (task / "kanban.json").read_bytes()
        assert not mod.observe_kanban(task / "kanban.json")["changed"]
        light = copy.deepcopy(feature)
        light["repository"]["label"] = None
        light["workflow"]["path"] = None
        light["requestId"] = mod.deterministic_request_id(light)
        assert not mod.upsert_request(task / "kanban.json", light)["changed"]
        assert (task / "kanban.json").read_bytes() == settled


@pytest.mark.parametrize("mismatch", ["pr", "base", "inclusion", "order", "same-run", "evicted", "jobs", "failed-job", "later-failure", "provider-repo", "provider-workflow", "provider-branch", "provider-head"])
def test_missing_proof_keeps_feature_and_concrete_diagnostic(tmp_path, mismatch):
    task, raw, pr, runs = stranded(tmp_path, "old-head")
    success = raw["remoteCi"]["runHistory"][-1]
    if mismatch == "provider-repo": runs["main"][0]["url"] = "https://github.com/foreign/repo/actions/runs/201"
    elif mismatch == "provider-workflow": runs["main"][0]["workflowName"] = "foreign"
    elif mismatch == "provider-branch": runs["main"][0]["headBranch"] = "other"
    elif mismatch == "provider-head": runs["main"][0]["headSha"] = "other"
    elif mismatch == "pr": pr["number"] = 99
    elif mismatch == "base": pr["baseRefName"] = "other"
    elif mismatch == "order": runs["main"][0]["createdAt"] = "2026-10-06T11:00:00Z"
    elif mismatch == "same-run": success["runId"] = runs["main"][0]["databaseId"] = 100
    elif mismatch == "evicted": runs["feature"] = []
    elif mismatch in {"jobs", "failed-job"}:
        jobs = json.loads((tmp_path / "jobs.json").read_text())
        jobs["201"] = [] if mismatch == "jobs" else [job for job in jobs["201"] if job["name"] != "Rust Tests"]
        (tmp_path / "jobs.json").write_text(json.dumps(jobs))
    elif mismatch == "later-failure":
        later = {**runs["feature"][0], "databaseId": 102, "url": "https://github.com/example-org/repohub-gui/actions/runs/102",
                 "createdAt": "2026-10-06T12:10:00Z"}
        runs["feature"].insert(0, later)
        jobs = json.loads((tmp_path / "jobs.json").read_text())
        jobs["102"] = jobs["100"]
        (tmp_path / "jobs.json").write_text(json.dumps(jobs))
    (task / "kanban.json").write_text(json.dumps(raw))
    with provider(tmp_path, pr, runs, inclusion=mismatch not in {"inclusion", "provider-head"}):
        result = mod.observe_kanban(task / "kanban.json")
    assert result["active"] == 1
    after = json.loads((task / "kanban.json").read_text())
    assert "stranded CI" in after["remoteCi"]["activeRequests"][0]["lastObservation"]["error"]
    assert raw["remoteCi"]["runHistory"][0] in after["remoteCi"]["runHistory"]
    assert not any(raw["remoteCi"]["activeRequests"][0]["requestId"] in entry["requestIds"]
                   for entry in after["remoteCi"]["runHistory"] if entry["conclusion"] == "success")


@pytest.mark.parametrize("mismatch", ["task", "repo", "workflow", "branch", "head"])
def test_independent_provider_proof_does_not_borrow_unusable_receipt(tmp_path, mismatch):
    task, raw, pr, runs = stranded(tmp_path, "old-head")
    success = raw["remoteCi"]["runHistory"][-1]
    if mismatch == "task": success["taskId"] = "T0001"
    elif mismatch == "repo": success["repository"]["owner"] = "foreign"
    elif mismatch == "workflow": success["workflow"]["path"] = ".github/workflows/other.yaml"
    elif mismatch == "branch": success["branch"] = "other"
    else: success["headSha"] = "other"
    saved = copy.deepcopy(success)
    (task / "kanban.json").write_text(json.dumps(raw))
    with provider(tmp_path, pr, runs):
        result = mod.observe_kanban(task / "kanban.json")
    assert result["active"] == 0
    after = json.loads((task / "kanban.json").read_text())
    assert saved in after["remoteCi"]["runHistory"]
    assert raw["remoteCi"]["activeRequests"][0]["requestId"] not in saved["requestIds"]
    assert after["remoteCi"]["runHistory"][-1] != saved


@pytest.mark.parametrize("scenario", ["repair", "old-head", "release"])
def test_public_observe_restart_and_equivalent_registration(tmp_path, scenario):
    (tmp_path / "provider-stranded").write_text(scenario)
    async_ci_native.setup(tmp_path)
    task = tmp_path / "epics/E9999-fixture/T0999-fixture"
    original = json.loads((task / "kanban.json").read_text())
    pr = json.loads((tmp_path / "pr.json").read_text())
    (tmp_path / "prs.json").write_text(json.dumps({"12": pr}))
    (tmp_path / "pr.json").write_text(json.dumps({**pr, "number": 99}))  # Keyed provider scope owns the DTO.
    command = [sys.executable, "-S", str(async_ci_native.__file__), "--cli",
               "kanban-remote-ci", "observe", "--workspace", str(tmp_path)]
    def observe():
        result = subprocess.run(command, cwd=tmp_path, env=async_ci_native.environment(tmp_path),
                                capture_output=True, text=True, timeout=30)
        assert result.returncode == 0, result.stdout + result.stderr
        return json.loads(result.stdout)
    first = observe()
    assert (first["active"], first["resolved"], first["failed"]) == (0, 1, 0)
    restarted = observe()
    assert (restarted["active"], restarted["resolved"], restarted["changed"]) == (0, 0, 0)
    after = json.loads((task / "kanban.json").read_text())
    assert original["remoteCi"]["runHistory"][0] in after["remoteCi"]["runHistory"]
    assert {k: v for k, v in original.items() if k != "remoteCi"} == {k: v for k, v in after.items() if k != "remoteCi"}
    settled = (task / "kanban.json").read_bytes()
    result = subprocess.run([sys.executable, str(async_ci_native.__file__), "register-feature", str(tmp_path)],
                            cwd=tmp_path, env=async_ci_native.environment(tmp_path), capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stdout + result.stderr
    assert (task / "kanban.json").read_bytes() == settled
    assert not observe()["changed"]
    queries = [json.loads(line) for line in (tmp_path / "queries.jsonl").read_text().splitlines()]
    assert sum(args[:2] == ["pr", "view"] for args in queries) == 1
    assert all(args[:2] in (["run", "list"], ["run", "view"], ["pr", "view"]) or args[0] in {"api", "--version"} for args in queries)


@pytest.mark.parametrize("negative", ["nonincluded", "pending", "cancelled", "truncated-inputs", "unknown-mapping"])
def test_public_identity_negatives_and_obsolete_input_equivalence(tmp_path, negative):
    (tmp_path / "provider-stranded").write_text("old-head" if negative == "nonincluded" else "repair")
    async_ci_native.setup(tmp_path)
    task = tmp_path / "epics/E9999-fixture/T0999-fixture"
    before = json.loads((task / "kanban.json").read_text())
    if negative == "nonincluded":
        (tmp_path / "comparisons.json").write_text("{}")
    elif negative in {"pending", "cancelled"}:
        runs = json.loads((tmp_path / "runs.json").read_text())
        runs["main"][0].update(status="in_progress" if negative == "pending" else "completed",
                               conclusion=None if negative == "pending" else "cancelled")
        (tmp_path / "runs.json").write_text(json.dumps(runs))
    else:
        trees = json.loads((tmp_path / "trees.json").read_text())
        if negative == "truncated-inputs": trees["correction123"]["truncated"] = True
        else:
            for item in trees["correction123"]["tree"]:
                if item["path"] == ".github/workflows/ci.yaml": item["sha"] = "unsupported-workflow"
        (tmp_path / "trees.json").write_text(json.dumps(trees))
    result = subprocess.run([sys.executable, "-S", str(async_ci_native.__file__), "--cli", "kanban-remote-ci", "observe", "--workspace", str(tmp_path)],
                            cwd=tmp_path, env=async_ci_native.environment(tmp_path), capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stdout + result.stderr
    # T1465: tree/classifier equivalence no longer owns alarm retirement.
    recovered = negative in {"truncated-inputs", "unknown-mapping"}
    assert json.loads(result.stdout)["active"] == (0 if recovered else 1)
    after = json.loads((task / "kanban.json").read_text())
    if not recovered:
        assert "stranded CI" in after["remoteCi"]["activeRequests"][0]["lastObservation"]["error"]
    assert before["remoteCi"]["runHistory"][0] in after["remoteCi"]["runHistory"]
    assert (before["remoteCi"]["activeRequests"][0]["requestId"] in after["remoteCi"]["runHistory"][-1]["requestIds"]) == recovered
    assert {k:v for k,v in before.items() if k != "remoteCi"} == {k:v for k,v in after.items() if k != "remoteCi"}


@pytest.mark.parametrize("variant", ["optional-details", "same-base-attempt", "later-base-failure", "later-original-failure", "incomplete-inputs", "concurrent"])
def test_retrospective_identity_inputs_and_write_guards(tmp_path, variant):
    task, raw, pr, runs = stranded(tmp_path, "repair")
    feature = raw["remoteCi"]["activeRequests"][0]
    if variant == "optional-details":
        feature["repository"]["label"] = None
        feature["workflow"]["path"] = None
        feature["requestId"] = mod.deterministic_request_id(feature)
        raw["remoteCi"]["runHistory"][0] = mod.history_from_observation(feature, feature["lastObservation"])
    elif variant in {"same-base-attempt", "later-base-failure", "later-original-failure"}:
        failed = copy.deepcopy(raw["remoteCi"]["runHistory"][-1])
        failed["conclusion"] = "failure"
        if variant in {"later-base-failure", "later-original-failure"}:
            failed["runId"] = 202
            failed["runUrl"] = "https://github.com/example-org/repohub-gui/actions/runs/202"
            if variant == "later-original-failure": failed["headSha"] = "merge123"
            runs["main"].append({**runs["main"][0], "databaseId": 202, "headSha": failed["headSha"],
                                "url": "https://github.com/example-org/repohub-gui/actions/runs/202",
                                "conclusion": "failure", "createdAt": "2026-10-06T12:10:00Z"})
            jobs = json.loads((tmp_path / "jobs.json").read_text())
            jobs["202"] = jobs["100"]
            (tmp_path / "jobs.json").write_text(json.dumps(jobs))
        raw["remoteCi"]["runHistory"].insert(1, failed)
    (task / "kanban.json").write_text(json.dumps(raw))
    with provider(tmp_path, pr, runs):
        if variant == "incomplete-inputs":
            with patch.object(mod, "unchanged_check_inputs", side_effect=RuntimeError("incomplete provider input tree")):
                result = mod.observe_kanban(task / "kanban.json")
        elif variant == "concurrent":
            write = mod.atomic_write_if_changed
            def concurrent(path, original, metadata, **kwargs):
                current = json.loads(path.read_text())
                current["handoffEvidence"] = "concurrent writer"
                path.write_text(json.dumps(current))
                return write(path, original, metadata, **kwargs)
            with patch.object(mod, "atomic_write_if_changed", side_effect=concurrent), pytest.raises(SystemExit, match="concurrently changed"):
                mod.observe_kanban(task / "kanban.json")
            assert json.loads((task / "kanban.json").read_text())["remoteCi"] == raw["remoteCi"]
            return
        else:
            result = mod.observe_kanban(task / "kanban.json")
    assert result["active"] == (0 if variant in {"optional-details", "later-base-failure", "incomplete-inputs"} else 1)
