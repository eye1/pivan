"""Shared v1 compatibility matrix and actual lossless/refusal writer controls."""
from copy import deepcopy
import json
import sys

import fcntl
import os
import pytest

from test_rh_kanban_json_validate import ROOT, mod as validator
from test_rh_kanban_remote_ci import mod as remote
from test_attributed_task_completion import completion_task, public_finalize, snapshot
import kanban_transition as transition

FIXTURES = ROOT / "tools/pivan-harness/tests/fixtures"


def fixture():
    return json.loads((FIXTURES / "kanban-v1-extensions.json").read_text())


def without_deadline(value):
    value = deepcopy(value)
    value["scheduler"].pop("deadline", None)
    return value


@pytest.mark.parametrize("profile", sorted(validator.VALIDATION_PROFILES))
def test_shared_extensions_are_valid_read_only_in_every_profile(profile):
    value = fixture()
    original = deepcopy(value)
    diagnostics = []
    validator.validate(value, profile=profile, diagnostics=diagnostics)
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
    with pytest.raises(validator.ValidationError):
        validator.validate(value)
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
    for key in ("scheduler", "repositories", "remoteCi", "hitlGates", "guardrails",
                "pushback", "historicalExecutionEvidence", "future", "__proto__"):
        assert after[key] == value[key]
    assert after["transitions"][0] == value["transitions"][0]
    # Explicit list replacement changes membership/order only; kept PR identities
    # preserve distinct extensions, and the unrelated repository stays intact.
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
    result = remote.upsert_request(path, request)
    assert result["changed"]
    after = json.loads(path.read_text())
    # Remote commits now preserve the complete independent scheduler, including
    # inert legacy input, rather than normalizing it during an observation write.
    expected = deepcopy(value)
    expected["remoteCi"]["activeRequests"].append(request)
    assert after == expected


def test_same_receipt_retains_nested_extensions_without_backfilling_known_witnesses():
    history = fixture()["remoteCi"]["runHistory"]
    entry = deepcopy(history[0])
    entry.pop("future")
    for key in ("repository", "workflow", "coverage"):
        entry[key].pop("future")
    entry["checks"][0].pop("future")
    entry["coverage"]["merge"].pop("future")
    entry["observedAt"] = "2026-10-09T01:00:00Z"
    assert remote.dedupe_history(history, entry) == history
    entry.pop("coverage")
    after = remote.dedupe_history(history, entry)
    assert "coverage" not in after[-1]
    for key in ("future", "repository", "workflow", "checks"):
        assert after[-1][key] == history[0][key]


def test_actual_remote_observation_retains_same_run_extensions(completion_task, monkeypatch):
    _, task = completion_task
    value = fixture()
    # Ordinary CI observation, not the independent delegated-merge path.
    value["remoteCi"]["activeRequests"][0].pop("mergeDelegation")
    path = task / "kanban.json"
    path.write_text(json.dumps(value))

    def observed(request, **kwargs):
        updated = deepcopy(request)
        observation = updated["lastObservation"]
        observation.pop("future")
        observation["checks"][0].pop("future")
        observation["observedAt"] = "2026-10-09T01:00:00Z"
        observation["error"] = "Known failure detail"
        return "retained", updated, None

    monkeypatch.setattr(remote, "observe_request", observed)
    assert remote.observe_kanban(path)["changed"]
    after = json.loads(path.read_text())
    expected = deepcopy(value)
    expected["remoteCi"]["activeRequests"][0]["lastObservation"].update(
        observedAt="2026-10-09T01:00:00Z", error="Known failure detail")
    assert after == expected


def test_attributed_finalization_preserves_extensions_without_certifying_failures(completion_task):
    workspace, task = completion_task
    value = fixture()
    (task / "kanban.json").write_text(json.dumps(value))
    result = public_finalize(workspace, task, "--close-authorized", "--judgment",
                             "Fixture lifecycle acceptance, adverse facts remain observations.")
    assert result.returncode == 0, result.stdout + result.stderr
    after = json.loads((task / "kanban.json").read_text())
    for key in ("scheduler", "repositories", "remoteCi", "hitlGates", "guardrails",
                "pushback", "historicalExecutionEvidence", "future", "__proto__"):
        # Finalization preserves known legacy deadline input along with observations.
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
