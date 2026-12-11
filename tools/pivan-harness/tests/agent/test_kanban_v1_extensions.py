import remote_ci_registration as registration
from copy import deepcopy
import json
import sys

import fcntl
import os
import pytest

from kanban_classification import classification_issue
from merge_delegation import validate as validate_merge_delegation
from kanban_schema import validate
from kanban_schema_runtime import validate as validate_runtime
from kanban_schema import ValidationError, VALIDATION_PROFILES
from test_rh_kanban_json_validate import ROOT
from test_attributed_task_completion import completion_task, public_finalize, snapshot
import kanban_transition as transition

FIXTURES = ROOT / "tools/pivan-harness/tests/fixtures"


def fixture():
    return json.loads((FIXTURES / "kanban-v1-extensions.json").read_text())


def without_deadline(value):
    value = deepcopy(value)
    value["scheduler"].pop("deadline", None)
    return value


@pytest.mark.parametrize("profile", sorted(VALIDATION_PROFILES))
def test_shared_extensions_are_valid_read_only_in_every_profile(profile):
    value = fixture()
    original = deepcopy(value)
    diagnostics = []
    validate_runtime(value, profile=profile, diagnostics=diagnostics)
    assert diagnostics == []
    assert value == original


@pytest.mark.parametrize("mutation", json.loads((FIXTURES / "kanban-v1-invalid.json").read_text()))
def test_shared_known_invalid_fields_refuse_even_with_extensions(mutation):
    value = fixture()
    parts = mutation["pointer"].strip("/").split("/")
    parent = value
    for part in parts[:-1]:
        parent = parent[int(part)] if isinstance(parent, list) else parent[part]
    if mutation.get("remove"):
        del parent[parts[-1]]
    else:
        parent[parts[-1]] = mutation["value"]
    before = deepcopy(value)
    if mutation["pointer"].startswith("/classification"):
        for profile in VALIDATION_PROFILES:
            for local_check in (False, True):
                with pytest.raises(ValidationError, match=r"classification.*#classify-existing-tasks"):
                    validate_runtime(value, profile=profile, local_check_noise_policy=local_check)
    else:
        with pytest.raises(ValidationError):
            validate_runtime(value)
    assert value == before


def test_normalizers_and_same_identity_upsert_retain_opaque_data():
    value = without_deadline(fixture())
    assert transition.normalize_metadata(value) == value
    repository = transition.normalize_repository(value["repositories"][0])
    assert repository == value["repositories"][0]
    incoming = {key: repository["pullRequests"][1][key] for key in
                ("number", "url", "state", "ci", "taskLink")}
    incoming["ci"] = "passed"
    transition.upsert_pull_request(repository, incoming)
    assert repository["pullRequests"][1]["future"] == {"id": "two"}
    assert repository["pullRequests"][0] == value["repositories"][0]["pullRequests"][0]


def test_actual_bookkeeping_and_reordered_repository_update(completion_task, monkeypatch):
    workspace, task = completion_task
    value = fixture()
    path = task / "kanban.json"
    path.write_text(json.dumps(value))
    monkeypatch.setattr(sys, "argv", ["kanban-transition", str(task), "--bookkeeping",
                                     "--next-action", "Unrelated note", "--evidence", "Observed"])
    assert transition.main(str(workspace)) == 0
    after = json.loads(path.read_text())
    for key in ("classification", "scheduler", "repositories", "remoteCi", "hitlGates", "guardrails",
                "pushback", "historicalExecutionEvidence", "future", "__proto__"):
        assert after[key] == value[key]
    assert after["transitions"][0] == value["transitions"][0]
    repository = deepcopy(value["repositories"][0])
    repository.pop("future")
    repository["pullRequests"].reverse()
    for pr in repository["pullRequests"]:
        pr.pop("future")
    monkeypatch.setattr(sys, "argv", ["kanban-transition", str(task), "--phase", "qa",
                                     "--next-action", "Validate", "--evidence", "Fixture",
                                     "--repository-json", json.dumps(repository)])
    assert transition.main(str(workspace)) == 0
    after = json.loads(path.read_text())
    assert after["repositories"][0]["future"] == value["repositories"][0]["future"]
    assert [pr["future"]["id"] for pr in after["repositories"][0]["pullRequests"]] == ["two", "one"]
    assert after["repositories"][1] == value["repositories"][1]
    assert after["scheduler"]["future"] == value["scheduler"]["future"]
    assert after["scheduler"]["stopRequested"] is True
    assert "deadline" not in after["scheduler"]


def test_actual_remote_registration_retains_extensions_and_existing_adverse_facts(completion_task):
    _, task = completion_task
    value = fixture()
    path = task / "kanban.json"
    path.write_text(json.dumps(value))
    request = deepcopy(value["remoteCi"]["activeRequests"][0])
    request["requestId"] = "new-request"
    request["requiredSha"] = "new-head"
    request["lastObservation"] = None
    request.pop("mergeDelegation")
    result = registration.upsert_request(path, request)
    assert result["changed"]
    after = json.loads(path.read_text())
    expected = deepcopy(value)
    expected["remoteCi"]["activeRequests"].append(request)
    assert after == expected


def test_retired_history_mutators_are_absent_and_opaque_packets_stay_readable():
    value = fixture()
    before = deepcopy(value)
    validate(value, profile="active", classify=classification_issue, validate_merge_delegation=validate_merge_delegation)
    assert value == before
    for name in ("dedupe_history", "retain_remote_ci_extensions", "observe_kanban"):
        assert not hasattr(registration, name)


def test_attributed_finalization_preserves_extensions_without_certifying_failures(completion_task):
    workspace, task = completion_task
    value = fixture()
    (task / "kanban.json").write_text(json.dumps(value))
    result = public_finalize(workspace, task, "--close-authorized", "--judgment",
                             "Fixture lifecycle acceptance, adverse facts remain observations.")
    assert result.returncode == 0, result.stdout + result.stderr
    after = json.loads((task / "kanban.json").read_text())
    for key in ("classification", "scheduler", "repositories", "remoteCi", "hitlGates", "guardrails",
                "pushback", "historicalExecutionEvidence", "future", "__proto__"):
        assert after[key] == value[key]
    assert after["transitions"][0] == value["transitions"][0]
    assert after["currentLane"] == "Done"
    assert after["scheduler"]["runState"] == "failed"


@pytest.mark.parametrize("refusal", ["foreign-workspace", "known-invalid"])
def test_actual_transition_refusal_preserves_extended_bytes(completion_task, monkeypatch, refusal):
    workspace, task = completion_task
    value = fixture()
    if refusal == "known-invalid":
        value["scheduler"]["stopRequested"] = "false"
    (task / "kanban.json").write_text(json.dumps(value))
    before = snapshot(task)
    monkeypatch.setattr(sys, "argv", ["kanban-transition", str(task), "--bookkeeping",
                                     "--next-action", "No write", "--evidence", "Refused"])
    with pytest.raises(SystemExit):
        transition.main(str(workspace / "foreign") if refusal == "foreign-workspace" else str(workspace))
    assert snapshot(task) == before


def test_extension_record_cannot_bypass_competing_writer(completion_task):
    workspace, task = completion_task
    (task / "kanban.json").write_text(json.dumps(fixture()))
    before = snapshot(task)
    fd = os.open(task, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        result = public_finalize(workspace, task, "--close-authorized")
    finally:
        os.close(fd)
    assert result.returncode != 0
    assert "writer is busy" in result.stdout
    assert snapshot(task) == before
