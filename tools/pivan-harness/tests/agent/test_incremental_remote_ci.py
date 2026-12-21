from remote_ci_receipt_compat import RecordRefusal
import remote_ci_receipt_compat as rules
import remote_ci_receipt_compat as compat
import remote_ci_registration as registration
import copy
import json
from unittest.mock import patch

import pytest
import remote_ci_fixture as remote
from incremental_ci_jobs import CHECKS, CONDITIONAL, FRONTEND, RUST, job
import remote_ci_observation as observation



def fixture(tmp_path):
    helper = remote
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
    with patch.object(observation, "candidate_runs", return_value=runs), patch.object(observation, "base_sha_covered", return_value=True), patch.object(
        observation, "relevant_checks", side_effect=lambda repo, run, names: original if rules.run_id(run) == 100 else repair
    ):
        return observation.observe_request(request)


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


@pytest.mark.parametrize("gates", [True, False])
@pytest.mark.parametrize("newer", ["success", "in_progress"])
def test_superseded_cancelled_main_run_resolves_only_through_newer_success(tmp_path, newer, gates):
    _, request, runs, _, repair = fixture(tmp_path)
    runs[0]["conclusion"] = "cancelled"
    if newer == "in_progress":
        runs[1].update(status="in_progress", conclusion=None)
    cancelled = [job("Classify changed paths"), *(job(name, "cancelled") for name in RUST)]
    if gates:
        cancelled += [job("Harness tooling (Linux)", "failure"), job("Required CI", "failure")]
    action, updated, history = observe(request, runs, cancelled, repair)
    if newer == "success":
        assert action == "success-cleared" and updated is None
        assert [entry["conclusion"] for entry in history] == ["cancelled", "success"]
        assert history[0]["checks"] == cancelled
    else:
        assert action == "retained"
        assert updated["state"] == ("failed" if gates else "pending")
        assert updated["lastObservation"]["conclusion"] != "success"


@pytest.mark.parametrize("replacement", [None, "skipped", "neutral", "cancelled", "failure"])
def test_alarm_uses_current_outcome_not_historical_job_enumeration(tmp_path, replacement):
    _, request, runs, original, repair = fixture(tmp_path)
    request["requiredChecks"] = []
    request["requestId"] = compat.deterministic_request_id(request)
    repair[:] = [check for check in repair if check["name"] != "Rust Tests"]
    if replacement:
        repair.append(job("Rust Tests", replacement))
    assert (observe(request, runs, original, repair)[0] == "success-cleared") == (replacement in {None, "skipped", "neutral"})


@pytest.mark.parametrize("change", ["revision", "checks", "workflow", "pr", "repository"])
def test_changed_or_conflicting_contract_never_aliases_active_identity(tmp_path, change):
    task, request, _, _, _ = fixture(tmp_path)
    registration.upsert_request(task / "kanban.json", request)
    different = copy.deepcopy(request)
    if change == "revision": different["requiredSha"] = "new"
    elif change == "checks": different["requiredChecks"].append("Additional required job")
    elif change == "workflow": different["workflow"]["path"] = ".github/workflows/other.yaml"
    elif change == "pr": different["pullRequest"] = {"number": 740, "url": "https://github.com/example-org/repohub-gui/pull/740"}
    else: different["repository"]["owner"] = "foreign"
    different["requestId"] = compat.deterministic_request_id(different)
    registration.upsert_request(task / "kanban.json", different)
    active = json.loads((task / "kanban.json").read_text())["remoteCi"]["activeRequests"]
    if change == "checks":
        assert len(active) == 1
        assert active[0]["requiredChecks"] == sorted(set(different["requiredChecks"]))
        assert active[0]["requestId"] == request["requestId"]
        assert compat.deterministic_request_id(active[0]) == request["requestId"]
        assert active[0]["lastObservation"] == request["lastObservation"]
    else:
        assert len(active) == 2 and request in active


def test_concurrent_retirement_and_noop_registration_refuse_stale_facts(tmp_path):
    task, request, _, _, _ = fixture(tmp_path)
    path = task / "kanban.json"
    def concurrent(*args):
        raw = json.loads(path.read_text())
        raw["handoffEvidence"] = "concurrent unrelated writer"
        path.write_text(json.dumps(raw))
        return request["requestId"]
    before = json.loads(path.read_text())
    with patch.object(registration, "retired_request_id", side_effect=concurrent) as race, pytest.raises(RecordRefusal):
        registration.upsert_request(path, request)
    assert race.call_count == 1
    assert json.loads(path.read_text()) == {**before, "handoffEvidence": "concurrent unrelated writer"}
    original = path.read_text()
    path.write_text(original + " ")
    with pytest.raises(RecordRefusal):
        registration.atomic_write_if_changed(path, original, json.loads(original))
    assert path.read_text() == original + " "


def test_enrichment_reuses_immutable_active_id_and_preserves_failure(tmp_path):
    task, request, _, original, _ = fixture(tmp_path)
    request["lastObservation"] = {"runId": 100, "runUrl": "https://github.com/example-org/repohub-gui/actions/runs/100",
        "branch": "main", "headSha": "abc123", "status": "completed", "conclusion": "failure",
        "observedAt": "2026-07-22T12:00:00Z", "error": None, "checks": original}
    registration.upsert_request(task / "kanban.json", request)
    light = copy.deepcopy(request)
    light["repository"]["label"] = None
    light["workflow"]["path"] = None
    light["lastObservation"] = None
    light["state"] = "pending"
    light["requestId"] = compat.deterministic_request_id(light)
    provider = {"total_count": 1, "workflows": [{"id": 7, "name": "CI", "path": ".github/workflows/ci.yaml"}]}
    with patch.object(observation, "gh_json", return_value=provider):
        result = registration.upsert_request(task / "kanban.json", light)
    active = json.loads((task / "kanban.json").read_text())["remoteCi"]["activeRequests"]
    assert len(active) == 1
    assert active[0] == request
    assert result["requestId"] == request["requestId"] and not result["changed"]


def test_equivalent_retired_registration_is_noop_but_changed_scope_enrolls(tmp_path):
    task, request, runs, _, _ = fixture(tmp_path)
    checks = [job(name) for name in CHECKS]
    receipt = rules.history_from_observation(request, observation.observation_from_run(request, runs[0], checks))
    receipt.update(conclusion="success")
    raw = remote.canonical()
    raw["remoteCi"] = {"activeRequests": [], "runHistory": [receipt]}
    path = task / "kanban.json"
    path.write_text(json.dumps(raw, indent=2) + "\n")
    light = copy.deepcopy(request)
    light["repository"]["label"] = None
    light["workflow"]["path"] = None
    light["requestId"] = compat.deterministic_request_id(light)
    before = path.read_bytes()
    provider = {"total_count": 1, "workflows": [{"id": 7, "name": "CI", "path": ".github/workflows/ci.yaml"}]}
    with patch.object(observation, "gh_json", return_value=provider):
        result = registration.upsert_request(path, light)
    assert not result["changed"] and path.read_bytes() == before
    assert result["requestId"] == request["requestId"]
    changed = copy.deepcopy(light)
    changed["requiredSha"] = "new-release"
    changed["requestId"] = compat.deterministic_request_id(changed)
    assert registration.upsert_request(path, changed)["changed"]
    assert len(json.loads(path.read_text())["remoteCi"]["activeRequests"]) == 1
