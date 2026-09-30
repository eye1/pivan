"""Versioned operator override authority records for Pivan-owned gates.

This module validates scoped operator decisions. It never marks failed checks as
passed and never grants authority for non-Pivan/system/tool/protection boundaries.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime
from typing import Any

HEX64 = re.compile(r"^[0-9a-fA-F]{64}$")
HEX40 = re.compile(r"^[0-9a-fA-F]{40}$")
IDENT = re.compile(r"^[a-zA-Z0-9_.:-]{1,120}$")

PROVENANCE = {"native-operator-message", "task-trace-explicit", "creation-contract"}
BOUNDARIES = {
    "protected-branch.refusal": "protected branch/API refusal is outside operator override authority; use an ordinary checked merge or resolve the protection gate",
    "missing-credentials": "missing credentials/network/tool capability cannot be overridden by Pivan task metadata",
    "manual-deploy-release": "manual deploy/release/install/production mutation requires explicit task scope and cannot be created by an override record",
    "security-secret-boundary": "security, secret and destructive-data boundaries are not overrideable through Pivan operator override records",
}


@dataclass(frozen=True)
class Gate:
    label: str
    effects: frozenset[str]
    required_target: frozenset[str]
    evidence_kinds: frozenset[str]
    single_use: bool = False


CATALOG: dict[str, Gate] = {
    "local-validation.final": Gate(
        "final local validation exception",
        frozenset({"allow-publication", "allow-terminal-close"}),
        frozenset({"taskPath", "repository", "revision"}),
        frozenset({"failed-check", "diagnosis", "focused-proof", "operator-approval"}),
    ),
    "hosted-ci.failed": Gate(
        "hosted CI exception",
        frozenset({"allow-terminal-close"}),
        frozenset({"taskPath", "repository", "pr"}),
        frozenset({"failed-check", "local-proof", "operator-approval"}),
    ),
    "live-continuation.needs-operator": Gate(
        "same-worker operator-gate continuation",
        frozenset({"allow-continuation"}),
        frozenset({"taskPath", "runId", "rpcSessionId", "sessionPath"}),
        frozenset({"gate-state", "operator-approval"}),
        single_use=True,
    ),
}

RECORD_KEYS = {"schemaVersion", "id", "gate", "state", "effects", "target", "operator", "evidence", "expires", "consumedBy"}
OPERATOR_KEYS = {"provenance", "messageId", "summary", "recordedAt"}
EVIDENCE_KEYS = {"kind", "ref", "summary"}
EXPIRES_KEYS = {"mode"}
TARGET_KEYS = {"taskPath", "runId", "rpcSessionId", "sessionPath", "repository", "revision", "pr", "checkRunId", "failureGeneration"}


def _require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def _exact(value: Any, keys: set[str], label: str) -> dict[str, Any]:
    _require(isinstance(value, dict), f"{label} must be an object")
    actual = set(value)
    _require(actual == keys, f"{label} schema drift: missing={sorted(keys-actual)}, extra={sorted(actual-keys)}")
    return value


def _bounded_text(value: Any, label: str, *, nullable: bool = False, max_len: int = 4096) -> str | None:
    if value is None and nullable:
        return None
    _require(isinstance(value, str) and value.strip() and len(value) <= max_len and "\0" not in value, f"{label} must be a bounded non-empty string")
    return value


def _timestamp(value: Any, label: str) -> None:
    _bounded_text(value, label, max_len=80)
    try:
        stamp = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        _require(stamp.tzinfo is not None, f"{label} must include timezone")
    except (TypeError, ValueError) as error:
        raise ValueError(f"{label} must be an ISO-8601 timestamp with timezone") from error


def _target_matches(record_value: Any, target_value: Any) -> bool:
    return str(record_value) == str(target_value)


def validate_record(record: Any) -> dict[str, Any]:
    item = _exact(record, RECORD_KEYS, "operator override")
    _require(item["schemaVersion"] == 1 and not isinstance(item["schemaVersion"], bool), "Unsupported operator override version; coordinated app/runtime adoption required")
    _require(isinstance(item["id"], str) and HEX64.fullmatch(item["id"]), "Invalid operator override id")
    gate_id = item["gate"]
    if gate_id in BOUNDARIES:
        raise ValueError(f"Impossible operator override for {gate_id}: {BOUNDARIES[gate_id]}")
    _require(gate_id in CATALOG, f"Unsupported operator override gate {gate_id!r}; upgrade or use the gate-specific workflow")
    gate = CATALOG[gate_id]
    _require(item["state"] == "accepted", "Only accepted operator override records can grant effects; invalid/impossible outcomes must be reported as refusals")
    _require(isinstance(item["effects"], list) and 1 <= len(item["effects"]) <= len(gate.effects), "operator override effects must be a non-empty list")
    effects = set()
    for effect in item["effects"]:
        _require(isinstance(effect, str) and effect in gate.effects, f"Unsupported effect {effect!r} for gate {gate_id}")
        effects.add(effect)
    _require(len(effects) == len(item["effects"]), "Duplicate operator override effect")

    target = item["target"]
    _require(isinstance(target, dict), "operator override target must be an object")
    unknown = set(target) - TARGET_KEYS
    missing = gate.required_target - set(target)
    _require(not unknown and not missing, f"operator override target schema drift: missing={sorted(missing)}, extra={sorted(unknown)}")
    for key, value in target.items():
        if key == "revision":
            _require(isinstance(value, str) and HEX40.fullmatch(value), "target.revision must be a 40-hex source revision")
        elif key == "pr":
            _require(isinstance(value, int) and not isinstance(value, bool) and value > 0, "target.pr must be a positive integer")
        elif key == "failureGeneration":
            _require(isinstance(value, int) and not isinstance(value, bool) and value >= 0, "target.failureGeneration must be a non-negative integer")
        else:
            _bounded_text(value, f"target.{key}")

    operator = _exact(item["operator"], OPERATOR_KEYS, "operator override provenance")
    _require(operator["provenance"] in PROVENANCE, "Invalid operator override provenance")
    if operator["provenance"] == "native-operator-message":
        _require(isinstance(operator["messageId"], str) and HEX64.fullmatch(operator["messageId"]), "native operator-message provenance requires a 64-hex messageId")
    else:
        _require(operator["messageId"] is None or (isinstance(operator["messageId"], str) and HEX64.fullmatch(operator["messageId"])), "operator messageId must be 64-hex or null")
    _bounded_text(operator["summary"], "operator.summary", max_len=1000)
    _timestamp(operator["recordedAt"], "operator.recordedAt")

    evidence = item["evidence"]
    _require(isinstance(evidence, list) and 1 <= len(evidence) <= 16, "operator override evidence must be a bounded non-empty list")
    kinds = set()
    for index, entry in enumerate(evidence):
        ev = _exact(entry, EVIDENCE_KEYS, f"operator override evidence[{index}]")
        kind = _bounded_text(ev["kind"], f"evidence[{index}].kind", max_len=120)
        _require(IDENT.fullmatch(kind), f"evidence[{index}].kind is invalid")
        kinds.add(kind)
        _bounded_text(ev["ref"], f"evidence[{index}].ref")
        _bounded_text(ev["summary"], f"evidence[{index}].summary", max_len=1000)
    missing_kinds = gate.evidence_kinds - kinds
    _require(not missing_kinds, f"operator override evidence missing required kind(s): {', '.join(sorted(missing_kinds))}")

    expires = _exact(item["expires"], EXPIRES_KEYS, "operator override expiry")
    _require(expires["mode"] in {"on-target-change", "on-consumption", "session-end"}, "Unsupported operator override expiry mode")
    consumed = item["consumedBy"]
    _require(isinstance(consumed, list) and len(consumed) <= 32 and all(isinstance(value, str) and value and len(value) <= 4096 and "\0" not in value for value in consumed), "operator override consumedBy must be a bounded string list")
    if gate.single_use and consumed:
        raise ValueError(f"operator override {item['id']} for {gate_id} has already been consumed")
    return item


def validate_overrides(metadata: dict[str, Any]) -> None:
    records = metadata.get("operatorOverrides", [])
    _require(isinstance(records, list) and len(records) <= 64, "operatorOverrides must be a bounded array")
    seen: set[str] = set()
    for record in records:
        item = validate_record(record)
        _require(item["id"] not in seen, f"Duplicate operator override id: {item['id']}")
        seen.add(item["id"])


def accepted_effects(metadata: dict[str, Any], gate_id: str, target: dict[str, Any]) -> set[str]:
    if gate_id in BOUNDARIES:
        return set()
    if gate_id not in CATALOG:
        return set()
    records = metadata.get("operatorOverrides", [])
    if not records:
        return set()
    validate_overrides(metadata)
    accepted: set[str] = set()
    for record in records:
        if record["gate"] != gate_id or record["state"] != "accepted":
            continue
        record_target = record["target"]
        if all(key in target and _target_matches(value, target[key]) for key, value in record_target.items()):
            accepted.update(record["effects"])
    return accepted


def refusal_reasons(metadata: dict[str, Any], gate_id: str, target: dict[str, Any]) -> list[str]:
    if gate_id in BOUNDARIES:
        return [f"impossible: {BOUNDARIES[gate_id]}"]
    if gate_id not in CATALOG:
        return [f"unsupported gate {gate_id!r}; coordinated app/runtime adoption required"]
    try:
        effects = accepted_effects(metadata, gate_id, target)
    except ValueError as error:
        return [f"invalid override: {error}"]
    if effects:
        return []
    required = ", ".join(sorted(CATALOG[gate_id].required_target))
    return [f"no accepted operator override for {gate_id} matching target ({required})"]


def build_record(*, record_id: str, gate: str, effects: list[str], target: dict[str, Any], provenance: str,
                 message_id: str | None, summary: str, recorded_at: str, evidence: list[dict[str, str]],
                 expires: str = "on-target-change") -> dict[str, Any]:
    record = {
        "schemaVersion": 1,
        "id": record_id,
        "gate": gate,
        "state": "accepted",
        "effects": effects,
        "target": target,
        "operator": {
            "provenance": provenance,
            "messageId": message_id,
            "summary": summary,
            "recordedAt": recorded_at,
        },
        "evidence": evidence,
        "expires": {"mode": expires},
        "consumedBy": [],
    }
    validate_record(record)
    return record
