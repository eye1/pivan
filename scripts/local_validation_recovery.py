#!/usr/bin/env python3
"""Read-only local recovery ledger check; never executes commands or grants authority."""
import argparse
import json
import math
from pathlib import Path
import time

MAX_ATTEMPTS = 3
MAX_SECONDS = 3600


def text(record, key):
    value = record.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{key} must be nonempty text")
    return value


def evidence(record):
    if not isinstance(record, dict):
        raise ValueError("evidence must be an object")
    for key in ("repo", "head", "profile", "log"):
        text(record, key)
    command = record.get("command")
    if not isinstance(command, list) or not command or not all(
        isinstance(arg, str) for arg in command
    ) or not command[0]:
        raise ValueError("command must be a nonempty argv array")
    if record.get("outcome") not in ("failed", "incomplete", "passed"):
        raise ValueError("outcome must be failed, incomplete or passed")


def proposal(record):
    if not isinstance(record, dict):
        raise ValueError("proposal must be an object")
    for key in ("fingerprint", "diagnosis", "changedCondition"):
        text(record, key)
    classification = record.get("classification")
    if classification not in ("transient", "deterministic", "ambiguous", "unsafe"):
        raise ValueError("unknown classification")
    if record.get("action") not in ("supported-adjustment", "localized-repair", "escalate"):
        raise ValueError("unknown action")
    if record["action"] == "localized-repair":
        for key in ("necessity", "impact", "regression"):
            text(record, key)
    return (record["fingerprint"], record["changedCondition"])


def evaluate(record, now=None):
    """Check supplied evidence, not its truth/authenticity or native task permission."""
    if not isinstance(record, dict) or type(record.get("schemaVersion")) is not int or record["schemaVersion"] != 1:
        raise ValueError("expected schemaVersion 1 object")
    original = record.get("original")
    evidence(original)
    if original["outcome"] == "passed":
        raise ValueError("an episode starts with failed or incomplete validation")
    started = record.get("startedAt")
    now = time.time() if now is None else now
    if type(started) not in (int, float) or not math.isfinite(started) or not 0 < started <= now:
        raise ValueError("startedAt must be the original failure's finite Unix time, not future")
    limits = {}
    for key, maximum in (("maxAttempts", MAX_ATTEMPTS), ("maxSeconds", MAX_SECONDS)):
        value = record.get(key, maximum)
        if type(value) is not int or not 1 <= value <= maximum:
            raise ValueError(f"{key} must be an integer from 1 to {maximum}")
        limits[key] = value
    gates = record.get("gates")
    if not isinstance(gates, list) or not all(isinstance(g, str) and g.strip() for g in gates):
        raise ValueError("gates must be an array of explicit blocking reasons (empty if none)")
    if type(record.get("repairAuthorized")) is not bool:
        raise ValueError("repairAuthorized must reflect task authority as a boolean")
    attempts = record.get("attempts")
    if not isinstance(attempts, list):
        raise ValueError("attempts must retain the complete episode history")
    seen = set()
    repeated = False
    for attempt in attempts:
        key = proposal(attempt)
        evidence(attempt)
        repeated |= key in seen
        seen.add(key)
    candidate = record.get("next")
    key = proposal(candidate)
    reason = None
    if gates:
        reason = "explicit gate: " + "; ".join(gates)
    elif len(attempts) >= limits["maxAttempts"] or now - started >= limits["maxSeconds"]:
        reason = "episode budget exhausted; do not reset for a new failure, head or resume"
    elif repeated or key in seen:
        reason = "no progress: unchanged fingerprint/condition already attempted"
    elif candidate["classification"] in ("ambiguous", "unsafe") or candidate["action"] == "escalate":
        reason = "ambiguous or unsafe recovery requires escalation"
    elif candidate["classification"] == "deterministic" and candidate["action"] != "localized-repair":
        reason = "deterministic failure needs a necessary repair, not a retry"
    elif candidate["action"] == "localized-repair" and not record["repairAuthorized"]:
        reason = "localized repair not authorized by task; preserve narrower restrictions"
    return {
        "decision": "stop" if reason else "continue-diagnosis",
        "reason": reason or "distinct evidence-backed corrective attempt within budget",
        "attempt": len(attempts) + 1,
        "remainingAttempts": max(0, limits["maxAttempts"] - len(attempts)),
        "remainingSeconds": max(0, math.floor(limits["maxSeconds"] - (now - started))),
        "finalValidation": "required on final synchronized head; this is not a pass or permission",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("record", type=Path, help="task-scratch JSON ledger; read-only")
    args = parser.parse_args()
    try:
        result = evaluate(json.loads(args.record.read_text(encoding="utf-8")))
    except (OSError, ValueError, TypeError) as error:
        print(json.dumps({"decision": "stop", "reason": f"invalid recovery record: {error}"}))
        return 2
    print(json.dumps(result, indent=2))
    return 0 if result["decision"] == "continue-diagnosis" else 1


if __name__ == "__main__":
    raise SystemExit(main())
