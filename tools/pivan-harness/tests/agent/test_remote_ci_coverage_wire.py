import copy
import json
from pathlib import Path

import pytest
from kanban_classification import classification_issue
from merge_delegation import validate as validate_merge_delegation
from kanban_schema import ValidationError, validate
import test_rh_kanban_remote_ci as remote

WIRE = json.loads((Path(__file__).parents[1] / "fixtures/remote-ci-coverage-v1.json").read_text())


@pytest.mark.parametrize("coverage", WIRE["valid"])
def test_canonical_coverage_acceptance(coverage):
    metadata = copy.deepcopy(WIRE["metadata"])
    metadata["remoteCi"]["runHistory"][0]["coverage"] = coverage
    before = copy.deepcopy(metadata)
    validate(metadata, classify=classification_issue, validate_merge_delegation=validate_merge_delegation)
    assert metadata == before


@pytest.mark.parametrize("coverage", WIRE["invalid"])
def test_canonical_coverage_rejection(coverage):
    metadata = copy.deepcopy(WIRE["metadata"])
    metadata["remoteCi"]["runHistory"][0]["coverage"] = coverage
    with pytest.raises(ValidationError, match="coverage"):
        validate(metadata, classify=classification_issue, validate_merge_delegation=validate_merge_delegation)


def test_fixture_history_is_canonical_producer_output_and_absence_stays_absent():
    history = WIRE["metadata"]["remoteCi"]["runHistory"][0]
    request = {key: history[key] for key in ("repository", "workflow", "epicId", "taskId")}
    request.update(requestId=history["requestIds"][0], requiredSha=history["coverage"]["requiredSha"], requiredChecks=history["coverage"]["requiredChecks"])
    observation = {key: history[key] for key in ("runId", "runUrl", "branch", "headSha", "status", "conclusion", "observedAt", "checks")}
    observation["error"] = None
    run = dict(databaseId=history["runId"], createdAt=history["coverage"]["createdAt"])
    assert remote.mod.history_from_observation(request, observation, run=run) == history
    for unproven in (None, {**run, "databaseId": 999}, {**run, "createdAt": "2026-10-08T11:00:00"}):
        assert "coverage" not in remote.mod.history_from_observation(request, observation, run=unproven)
    metadata = copy.deepcopy(WIRE["metadata"])
    del metadata["remoteCi"]["runHistory"][0]["coverage"]
    metadata["warnings"] = ["genuine diagnostic"]
    validate(metadata, classify=classification_issue, validate_merge_delegation=validate_merge_delegation)
