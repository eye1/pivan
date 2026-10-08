"""One canonical producer/validator wire matrix shared with Rust and TypeScript."""
import copy
import json
from pathlib import Path

import pytest
import test_rh_kanban_remote_ci as remote

WIRE = json.loads((Path(__file__).parents[1] / "fixtures/remote-ci-coverage-v1.json").read_text())
validator = remote.mod.load_validator()


@pytest.mark.parametrize("coverage", WIRE["valid"])
def test_canonical_coverage_acceptance(coverage):
    metadata = copy.deepcopy(WIRE["metadata"])
    metadata["remoteCi"]["runHistory"][0]["coverage"] = coverage
    before = copy.deepcopy(metadata)
    validator.validate(metadata)
    assert metadata == before


@pytest.mark.parametrize("coverage", WIRE["invalid"])
def test_canonical_coverage_rejection(coverage):
    metadata = copy.deepcopy(WIRE["metadata"])
    metadata["remoteCi"]["runHistory"][0]["coverage"] = coverage
    with pytest.raises(validator.ValidationError, match="coverage"):
        validator.validate(metadata)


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
    validator.validate(metadata)
