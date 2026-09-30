import copy
from pathlib import Path
import sys

import pytest

RUNTIME = Path(__file__).resolve().parents[2] / "runtime/agent"
sys.path.insert(0, str(RUNTIME))
from operator_overrides import accepted_effects, refusal_reasons, validate_overrides


def record(**overrides):
    value = {
        "schemaVersion": 1,
        "id": "a" * 64,
        "gate": "hosted-ci.failed",
        "state": "accepted",
        "effects": ["allow-terminal-close"],
        "target": {"taskPath": "/workspace/task", "repository": "pivan", "pr": 42},
        "operator": {
            "provenance": "task-trace-explicit",
            "messageId": None,
            "summary": "Operator approved ignoring this hosted CI failure only.",
            "recordedAt": "2026-09-30T09:00:00Z",
        },
        "evidence": [
            {"kind": "failed-check", "ref": "gh-run-1", "summary": "Hosted CI failed."},
            {"kind": "local-proof", "ref": "local-ci", "summary": "Local validation/smoke passed."},
            {"kind": "operator-approval", "ref": "trace", "summary": "Scoped approval recorded."},
        ],
        "expires": {"mode": "on-target-change"},
        "consumedBy": [],
    }
    value.update(overrides)
    return value


def metadata(item=None):
    return {"schemaVersion": 1, "operatorOverrides": [item or record()]}


def test_valid_record_grants_only_matching_declared_effect():
    data = metadata()
    validate_overrides(data)
    assert accepted_effects(data, "hosted-ci.failed", {"taskPath": "/workspace/task", "repository": "pivan", "pr": 42}) == {"allow-terminal-close"}
    assert accepted_effects(data, "hosted-ci.failed", {"taskPath": "/workspace/task", "repository": "pivan", "pr": 43}) == set()
    assert accepted_effects(data, "local-validation.final", {"taskPath": "/workspace/task", "repository": "pivan", "revision": "b" * 40}) == set()


def test_invalid_missing_provenance_or_evidence_fails_closed():
    for mutate, message in [
        (lambda item: item["operator"].update(provenance="prose"), "provenance"),
        (lambda item: item["evidence"].pop(), "missing required"),
        (lambda item: item.update(schemaVersion=2), "Unsupported"),
        (lambda item: item["target"].update(pr="42"), "target.pr"),
    ]:
        item = record()
        mutate(item)
        with pytest.raises(ValueError, match=message):
            validate_overrides(metadata(item))


def test_impossible_and_unknown_gates_are_actionable_refusals():
    assert "impossible" in refusal_reasons({}, "protected-branch.refusal", {})[0]
    assert "unsupported gate" in refusal_reasons({}, "unknown.gate", {})[0]


def test_native_operator_message_and_single_use_replay_rules():
    item = record(
        gate="live-continuation.needs-operator",
        effects=["allow-continuation"],
        target={"taskPath": "/workspace/task", "runId": "run-1", "rpcSessionId": "rpc-1", "sessionPath": "/session"},
        operator={
            "provenance": "native-operator-message",
            "messageId": "b" * 64,
            "summary": "Operator resolved this gate.",
            "recordedAt": "2026-09-30T09:00:00Z",
        },
        evidence=[
            {"kind": "gate-state", "ref": "needs-operator", "summary": "Gate was active."},
            {"kind": "operator-approval", "ref": "b" * 64, "summary": "Operator approved continuation."},
        ],
        expires={"mode": "on-consumption"},
    )
    validate_overrides(metadata(item))
    replayed = copy.deepcopy(item)
    replayed["consumedBy"] = ["continue-request"]
    with pytest.raises(ValueError, match="already been consumed"):
        validate_overrides(metadata(replayed))
