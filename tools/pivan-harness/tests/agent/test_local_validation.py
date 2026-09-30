"""Execution/checkpoint permission never substitutes for delivery evidence."""
import copy
import importlib.util
import json
from pathlib import Path
import sys

import pytest

RUNTIME = Path(__file__).resolve().parents[2] / "runtime/agent"
sys.path.insert(0, str(RUNTIME))
from local_validation import delivery_reasons, validate
from test_checklist_checkpoint import task, checkpoint, bytes_pair


def observed(check, *, outcome="passed", generation=0, revision="a" * 40):
    return {"requestId": "b" * 64, "requirementId": check, "taskPath": "/fixture/task", "runId": "run-1",
            "rpcSessionId": "rpc-1", "sessionPath": "/fixture/session", "worktree": "/fixture/repo",
            "revision": revision, "logPath": "/fixture/log", "observedAt": "2026-09-29T10:00:00Z",
            "failureGeneration": generation, "outcome": outcome, "provenance": "native-execution",
            "supersedesLegacy": None}


def metadata():
    return {"schemaVersion": 2, "scheduler": {"runId": "run-1", "piSession": "rpc-1 cockpit:1", "piSessionPath": "/fixture/session"},
            "repositories": [{"name": "fixture", "baseBranch": "main"}],
            "localValidation": {"version": 1, "legacyFailure": None,
                "requirements": [{"id": "final", "kind": "final-validation", "repository": "fixture", "argv": ["sh", "check.sh"]},
                                 {"id": "smoke", "kind": "smoke", "repository": "fixture", "argv": ["sh", "smoke.sh"]}],
                "observations": [observed("final"), observed("smoke")]}}


def reasons(value):
    return delivery_reasons(value, Path("/fixture/task"), inspect_source=False)


def test_missing_smoke_and_failed_or_incomplete_checks_block_delivery_not_execution():
    value = metadata()
    assert reasons(value) == []
    value["localValidation"]["observations"].pop()
    assert "smoke" in reasons(value)[0]
    for outcome in ("failed", "incomplete"):
        value["localValidation"]["observations"].append(observed("final", outcome=outcome))
        assert any(outcome in reason for reason in reasons(value))
    value["localValidation"]["observations"].extend([observed("final"), observed("smoke")])
    assert reasons(value) == []
    assert any(o["outcome"] == "failed" for o in value["localValidation"]["observations"])


def test_new_failure_generation_invalidates_older_final_even_after_smoke_pass():
    value = metadata()
    value["localValidation"]["observations"].extend([observed("smoke", outcome="failed", generation=1), observed("smoke", generation=1)])
    assert any("predates" in reason for reason in reasons(value))
    value["localValidation"]["observations"].append(observed("final", generation=1))
    assert reasons(value) == []


def test_legacy_failure_requires_explicit_final_supersession():
    value = metadata()
    value["localValidation"]["legacyFailure"] = "c" * 64
    assert any("Legacy" in reason for reason in reasons(value))
    value["localValidation"]["observations"][1]["supersedesLegacy"] = "c" * 64
    assert reasons(value)  # Smoke cannot resolve a generic final-validation failure.
    value["localValidation"]["observations"][0]["supersedesLegacy"] = "c" * 64
    assert reasons(value) == []


@pytest.mark.parametrize("field,value", [("taskPath", "/foreign"), ("runId", "foreign"), ("rpcSessionId", "foreign"), ("sessionPath", "/foreign")])
def test_foreign_observations_never_authorize_delivery(field, value):
    data = metadata()
    data["localValidation"]["observations"][0][field] = value
    assert any("another" in reason for reason in reasons(data))


def test_source_absence_is_not_a_pass():
    assert delivery_reasons(metadata(), Path("/fixture/task"))


def validation_exception_record(revision="a" * 40):
    return {
        "schemaVersion": 1,
        "id": "d" * 64,
        "gate": "local-validation.final",
        "state": "accepted",
        "effects": ["allow-publication", "allow-terminal-close"],
        "target": {"taskPath": "/fixture/task", "repository": "fixture", "revision": revision},
        "operator": {
            "provenance": "task-trace-explicit",
            "messageId": None,
            "summary": "Operator approved a scoped validation-environment exception.",
            "recordedAt": "2026-09-30T09:00:00Z",
        },
        "evidence": [
            {"kind": "failed-check", "ref": "/fixture/final.log", "summary": "Final validation failed under the diagnosed environment."},
            {"kind": "diagnosis", "ref": "trace", "summary": "Failure was deterministic tooling selection, not source behavior."},
            {"kind": "focused-proof", "ref": "/fixture/focused.log", "summary": "Focused proof covered the failing checks."},
            {"kind": "operator-approval", "ref": "trace", "summary": "Operator approved no further full rerun for this exact revision."},
        ],
        "expires": {"mode": "on-target-change"},
        "consumedBy": [],
    }


def test_local_validation_exception_allows_failed_final_without_calling_it_passed():
    value = metadata()
    value["localValidation"]["observations"][0]["outcome"] = "failed"
    assert any("failed local evidence" in reason for reason in reasons(value))
    value["operatorOverrides"] = [validation_exception_record()]
    assert reasons(value) == []
    assert value["localValidation"]["observations"][0]["outcome"] == "failed"
    value["operatorOverrides"][0]["target"]["revision"] = "f" * 40
    assert any("failed local evidence" in reason for reason in reasons(value))


def test_strict_versioned_journal_validation():
    base = metadata()["localValidation"]
    validate(base)
    for mutation in (lambda j: j.update(unknown=True), lambda j: j.update(version=2),
                     lambda j: j["requirements"].append(copy.deepcopy(j["requirements"][0])),
                     lambda j: j["observations"][0].update(outcome="cancelled"),
                     lambda j: j["observations"][0].update(provenance="native-forged")):
        changed = copy.deepcopy(base)
        mutation(changed)
        with pytest.raises(ValueError):
            validate(changed)


def test_failed_local_observation_survives_real_checkpoint_and_stale_write_refusal(task):
    path = task / "kanban.json"
    data = json.loads(path.read_text())
    data.update(schemaVersion=2, localValidation=metadata()["localValidation"])
    data["localValidation"]["observations"][0]["outcome"] = "failed"
    path.write_text(json.dumps(data))
    checkpoint(task)
    actual = json.loads(path.read_text())
    assert actual["scheduler"]["runState"] == "running"
    assert actual["localValidation"] == data["localValidation"]
    before = bytes_pair(task)
    with pytest.raises(ValueError, match="expected-kanban"):
        checkpoint(task, expected_kanban_sha256="stale")
    assert bytes_pair(task) == before


def test_terminal_verifier_reports_safe_repair_but_refuses_close(task):
    spec = importlib.util.spec_from_file_location("terminal_local", RUNTIME / "rh-kanban-terminal-state.py")
    terminal = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = terminal
    spec.loader.exec_module(terminal)
    path = task / "kanban.json"
    data = json.loads(path.read_text())
    data.update(schemaVersion=2, localValidation=metadata()["localValidation"])
    data["localValidation"]["observations"][0]["outcome"] = "failed"
    path.write_text(json.dumps(data))
    assert terminal.verify(path, task / "checklist.md").outcome == "safe-to-continue"
    data.update(currentLane="Review/PR", substate="Done evidence pending")
    data["scheduler"]["runState"] = "succeeded"
    path.write_text(json.dumps(data))
    assert terminal.verify(path, task / "checklist.md").outcome == "failed"
