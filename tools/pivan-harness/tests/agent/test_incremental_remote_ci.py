"""Real matrix omissions, semantic IDs and post-retirement enrollment (T1238)."""
import copy
import json
from unittest.mock import patch

import pytest
import test_rh_kanban_remote_ci as remote
from incremental_ci_jobs import CHECKS, CONDITIONAL, FRONTEND, RUST, job

mod = remote.mod


def fixture(tmp_path):
    helper = remote.RemoteCiRegistrationTests()
    task = helper.make_task(tmp_path)
    request = helper.make_base_request(task, required_checks=CHECKS)
    runs = helper.replacement_runs("main", status="completed")
    runs[0]["conclusion"] = "failure"
    runs[1]["conclusion"] = "success"
    original = [job(name, "failure" if name in RUST[:3] else "success") for name in CHECKS]
    repair = [job(name) for name in ["Classify changed paths", "Release-note fragments", *RUST]]
    repair += [job(name, "skipped") for name in CONDITIONAL]
    return task, request, runs, original, repair


def observe(request, runs, original, repair):
    with patch.object(mod, "candidate_runs", return_value=runs), patch.object(mod, "base_sha_covered", return_value=True), patch.object(
        mod, "relevant_checks", side_effect=lambda repo, run, names: original if mod.run_id(run) == 100 else repair
    ), patch.object(mod, "unchanged_check_inputs", return_value=True, create=True):
        return mod.observe_request(request)


@pytest.mark.parametrize("original_conclusion", ["failure", "cancelled"])
def test_real_failure_incremental_repair_composes_without_fictional_jobs(tmp_path, original_conclusion):
    _, request, runs, original, repair = fixture(tmp_path)
    runs[0]["conclusion"] = original_conclusion
    for check in original:
        if check["conclusion"] == "failure":
            check["conclusion"] = original_conclusion
    action, updated, history = observe(request, runs, original, repair)
    assert action == "success-cleared" and updated is None
    assert history[-1]["checks"] == repair
    assert history[0]["checks"] == original
    assert not any(check["name"] in FRONTEND for check in history[-1]["checks"])
    assert [check["conclusion"] for check in history[-1]["checks"] if check["name"] in CONDITIONAL] == ["skipped", "skipped"]


@pytest.mark.parametrize("replacement", [None, "skipped", "neutral", "cancelled", "failure"])
def test_alarm_uses_current_outcome_not_historical_job_enumeration(tmp_path, replacement):
    _, request, runs, original, repair = fixture(tmp_path)
    request["requiredChecks"] = []
    request["requestId"] = mod.deterministic_request_id(request)
    repair[:] = [check for check in repair if check["name"] != "Rust Tests"]
    if replacement:
        repair.append(job("Rust Tests", replacement))
    assert (observe(request, runs, original, repair)[0] == "success-cleared") == (replacement in {None, "skipped", "neutral"})


@pytest.mark.parametrize("checks", [[], [{"name": "CI", "status": "in_progress", "conclusion": None}],
    [{"name": "Unknown conditional", "status": "completed", "conclusion": "skipped"}]])
def test_green_badge_with_empty_scope_requires_complete_proven_jobs(tmp_path, checks):
    _, request, runs, _, _ = fixture(tmp_path)
    request["requiredChecks"] = []
    assert not mod.effective_checks_passed(request, runs[1], checks, [])[0]


def test_input_queries_are_cached_only_within_one_decision(tmp_path):
    _, request, runs, original, repair = fixture(tmp_path)
    import test_incremental_ci_inputs as inputs
    def query(args):
        return inputs.tree({"src-tauri/src/measurement_storage.rs": "old" if "abc123?" in args[1] else "new"})
    success = {**runs[1], "headSha": "def456"}
    failed = {**runs[0], "headSha": "abc123", "checks": original}
    with patch.object(mod, "_gh_json", side_effect=query) as provider:
        assert mod.effective_checks_passed(request, success, repair, [failed])[0]
        assert provider.call_count == 2
        assert mod.effective_checks_passed(request, success, repair, [failed])[0]
        assert provider.call_count == 4  # No cross-observation freshness assumption.


@pytest.mark.parametrize("change", ["revision", "checks", "workflow", "pr", "repository"])
def test_changed_or_conflicting_contract_never_aliases_active_identity(tmp_path, change):
    task, request, _, _, _ = fixture(tmp_path)
    mod.upsert_request(task / "kanban.json", request)
    different = copy.deepcopy(request)
    if change == "revision": different["requiredSha"] = "new"
    elif change == "checks": different["requiredChecks"].append("Additional required job")
    elif change == "workflow": different["workflow"]["path"] = ".github/workflows/other.yaml"
    elif change == "pr": different["pullRequest"] = {"number": 740, "url": "https://github.com/example-org/repohub-gui/pull/740"}
    else: different["repository"]["owner"] = "foreign"
    different["requestId"] = mod.deterministic_request_id(different)
    mod.upsert_request(task / "kanban.json", different)
    active = json.loads((task / "kanban.json").read_text())["remoteCi"]["activeRequests"]
    if change == "checks":
        # T1609 deliberately changes base enrollment: cumulative inventory is
        # one obligation while the original digest and adverse facts stay fixed.
        assert len(active) == 1
        assert active[0]["requiredChecks"] == sorted(set(different["requiredChecks"]))
        assert active[0]["requestId"] == request["requestId"]
        assert mod.deterministic_request_id(active[0]) == request["requestId"]
        assert active[0]["lastObservation"] == request["lastObservation"]
    else:
        assert len(active) == 2 and request in active


def test_legacy_optional_detail_duplicates_clear_with_all_history_and_no_foreign_changes(tmp_path):
    task, request, runs, original, repair = fixture(tmp_path)
    duplicate = copy.deepcopy(request)
    duplicate["repository"]["label"] = None
    duplicate["workflow"]["path"] = None
    duplicate["requestId"] = mod.deterministic_request_id(duplicate)
    raw = remote.canonical()
    raw["remoteCi"] = {"activeRequests": [request, duplicate], "runHistory": []}
    path = task / "kanban.json"
    path.write_text(json.dumps(raw, indent=2) + "\n")
    with patch.object(mod, "candidate_runs", return_value=runs), patch.object(mod, "base_sha_covered", return_value=True), patch.object(
        mod, "relevant_checks", side_effect=lambda repo, run, names: original if mod.run_id(run) == 100 else repair
    ), patch.object(mod, "unchanged_check_inputs", return_value=True):
        result = mod.observe_kanban(path)
    assert (result["active"], result["failed"], result["resolved"]) == (0, 0, 2)
    after = json.loads(path.read_text())
    assert {k: v for k, v in after.items() if k != "remoteCi"} == {k: v for k, v in raw.items() if k != "remoteCi"}
    failed_ids = {rid for entry in after["remoteCi"]["runHistory"] if entry["conclusion"] == "failure" for rid in entry["requestIds"]}
    assert failed_ids == {request["requestId"], duplicate["requestId"]}
    before = path.read_bytes()
    assert not mod.observe_kanban(path)["changed"] and path.read_bytes() == before


def test_concurrent_retirement_and_noop_registration_refuse_stale_facts(tmp_path):
    task, request, _, _, _ = fixture(tmp_path)
    path = task / "kanban.json"
    def concurrent(*args):
        raw = json.loads(path.read_text())
        raw["handoffEvidence"] = "concurrent unrelated writer"
        path.write_text(json.dumps(raw))
        return request["requestId"]
    with patch.object(mod, "retired_request_id", side_effect=concurrent), pytest.raises(SystemExit, match="concurrently changed"):
        mod.upsert_request(path, request)
    assert json.loads(path.read_text())["handoffEvidence"] == "concurrent unrelated writer"
    original = path.read_text()
    path.write_text(original + " ")
    with pytest.raises(SystemExit, match="concurrently changed"):
        mod.atomic_write_if_changed(path, original, json.loads(original))


def test_alarm_recovery_needs_no_input_equivalence_and_keeps_raw_failure(tmp_path):
    _, request, runs, original, repair = fixture(tmp_path)
    with patch.object(mod, "candidate_runs", return_value=runs), patch.object(mod, "base_sha_covered", return_value=True), patch.object(
        mod, "relevant_checks", side_effect=lambda repo, run, names: original if mod.run_id(run) == 100 else repair
    ), patch.object(mod, "unchanged_check_inputs", side_effect=RuntimeError("incremental CI proof unavailable: incomplete provider input tree")):
        action, updated, history = mod.observe_request(request)
    assert action == "success-cleared" and updated is None
    assert history[0]["checks"] == original and history[0]["conclusion"] == "failure"
    assert history[-1]["checks"] == repair and history[-1]["conclusion"] == "success"


def test_enrichment_reuses_immutable_active_id_and_preserves_failure(tmp_path):
    task, request, _, original, _ = fixture(tmp_path)
    request["lastObservation"] = {"runId": 100, "runUrl": "https://github.com/example-org/repohub-gui/actions/runs/100",
        "branch": "main", "headSha": "abc123", "status": "completed", "conclusion": "failure",
        "observedAt": "2026-07-22T12:00:00Z", "error": None, "checks": original}
    mod.upsert_request(task / "kanban.json", request)
    light = copy.deepcopy(request)
    light["repository"]["label"] = None
    light["workflow"]["path"] = None
    light["lastObservation"] = None
    light["state"] = "pending"
    light["requestId"] = mod.deterministic_request_id(light)
    provider = {"total_count": 1, "workflows": [{"id": 7, "name": "CI", "path": ".github/workflows/ci.yaml"}]}
    with patch.object(mod, "gh_json", return_value=provider):
        result = mod.upsert_request(task / "kanban.json", light)
    active = json.loads((task / "kanban.json").read_text())["remoteCi"]["activeRequests"]
    assert len(active) == 1
    assert active[0] == request
    assert result["requestId"] == request["requestId"] and not result["changed"]


def test_equivalent_retired_registration_is_noop_but_changed_scope_enrolls(tmp_path):
    task, request, runs, _, _ = fixture(tmp_path)
    checks = [job(name) for name in CHECKS]
    receipt = mod.history_from_observation(request, mod.observation_from_run(request, runs[0], checks))
    receipt.update(conclusion="success")
    raw = remote.canonical()
    raw["remoteCi"] = {"activeRequests": [], "runHistory": [receipt]}
    path = task / "kanban.json"
    path.write_text(json.dumps(raw, indent=2) + "\n")
    light = copy.deepcopy(request)
    light["repository"]["label"] = None
    light["workflow"]["path"] = None
    light["requestId"] = mod.deterministic_request_id(light)
    before = path.read_bytes()
    provider = {"total_count": 1, "workflows": [{"id": 7, "name": "CI", "path": ".github/workflows/ci.yaml"}]}
    with patch.object(mod, "gh_json", return_value=provider):
        result = mod.upsert_request(path, light)
    assert not result["changed"] and path.read_bytes() == before
    assert result["requestId"] == request["requestId"]
    changed = copy.deepcopy(light)
    changed["requiredSha"] = "new-release"
    changed["requestId"] = mod.deterministic_request_id(changed)
    assert mod.upsert_request(path, changed)["changed"]
    assert len(json.loads(path.read_text())["remoteCi"]["activeRequests"]) == 1
