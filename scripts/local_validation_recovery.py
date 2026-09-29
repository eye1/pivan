#!/usr/bin/env python3
"""Read-only local recovery ledger check; never executes commands or grants authority."""
import argparse
import json
import math
import os
from pathlib import Path
import re
import subprocess
import time

CHECKPOINT_ATTEMPTS = 3
CHECKPOINT_SECONDS = 3600


def text(record, key):
    value = record.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{key} must be nonempty text")
    return value


def argv(record, key="command"):
    command = record.get(key)
    if not isinstance(command, list) or not command or not all(
        isinstance(arg, str) for arg in command
    ) or not command[0].strip():
        raise ValueError(f"{key} must be a nonempty argv array")
    return command


def evidence(record, version):
    if not isinstance(record, dict):
        raise ValueError("evidence must be an object")
    for key in ("repo", "head", "profile", "log"):
        text(record, key)
    argv(record)
    if record.get("outcome") not in ("failed", "incomplete", "passed"):
        raise ValueError("outcome must be failed, incomplete or passed")
    if version == 2:
        failures = record.get("failures")
        if (not isinstance(failures, list)
                or not all(isinstance(item, str) and item.strip() for item in failures)
                or len(set(failures)) != len(failures)):
            raise ValueError("failures must be unique stable check/failure identities")
        if bool(failures) != (record["outcome"] != "passed"):
            raise ValueError("failed/incomplete evidence needs failures; passed evidence needs none")


def proposal(record, version):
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
    if version == 2:
        argv(record)
        timeout = record.get("timeoutSeconds")
        if type(timeout) is not int or timeout <= 0:
            raise ValueError("timeoutSeconds must be a positive finite integer command deadline")
    return (record["fingerprint"], record["changedCondition"])


def hard_limits(record, version):
    limits = {}
    for key, maximum in (("maxAttempts", CHECKPOINT_ATTEMPTS), ("maxSeconds", CHECKPOINT_SECONDS)):
        # V1 saved records keep their implicit hard defaults. V2 is new-episode opt-in,
        # never an automatic migration of a saved task/operator restriction.
        value = record.get(key, maximum if version == 1 else None)
        if value is None and key not in record:
            limits[key] = None
            continue
        if type(value) is not int or not 1 <= value <= maximum:
            raise ValueError(f"{key} is a hard limit and must be an integer from 1 to {maximum}")
        limits[key] = value
    return limits


def commit_tree(entry, repositories, cache):
    """Verify only full commit IDs in caller-selected repos, never ledger paths/ref names."""
    repo, head = entry["repo"], entry["head"]
    key = (repo, head)
    if key not in cache:
        cache[key] = None
        if repo not in repositories or not re.fullmatch(r"(?:[0-9a-f]{40}|[0-9a-f]{64})", head):
            return None
        # Ambient Git routing/replacement/config must not change the selected repository.
        env = {name: value for name, value in os.environ.items() if not name.startswith("GIT_")}
        command = ["git", "--no-replace-objects", "-C", str(repositories[repo]), "rev-parse", "--verify"]
        try:
            commit = subprocess.run(command + [head + "^{commit}"], env=env, check=True,
                                    capture_output=True, text=True, timeout=5).stdout.strip()
            if commit != head:
                return None
            tree = subprocess.run(command + [head + "^{tree}"], env=env, check=True,
                                  capture_output=True, text=True, timeout=5).stdout.strip()
            if re.fullmatch(r"(?:[0-9a-f]{40}|[0-9a-f]{64})", tree):
                cache[key] = tree
        except (OSError, subprocess.SubprocessError):
            pass  # Missing/unverifiable evidence cannot authorize a repeated check.
    return cache[key]


def different_source(previous, current, repositories, cache):
    if previous["repo"] != current["repo"]:
        return False
    before = commit_tree(previous, repositories, cache)
    after = commit_tree(current, repositories, cache)
    return before is not None and after is not None and before != after


def progress_reason(original, attempts, repositories=None):
    """Retain repaired identities across stages; supplied coverage still needs verification."""
    previous = original
    repaired = set()
    successful_checks = []
    trees = {}
    for attempt in attempts:
        prior_failures = set(previous["failures"])
        current = set(attempt["failures"])
        if current & repaired:
            return "no progress: repaired observed failures recur in retained history"
        if prior_failures:
            eliminated = prior_failures - current
            if not eliminated:
                return "no progress: unchanged observed failures; adding failures is not repair"
            repaired.update(eliminated)
        elif any(prior["command"] == attempt["command"]
                 and not different_source(prior, attempt, repositories or {}, trees)
                 for prior in successful_checks):
            # A renamed HEAD/profile is not progress. Required revalidation of
            # genuinely different committed content is a distinct stage, but
            # never erases repaired failure identities or other gates.
            return "no progress: same check repeated after success; no new validation stage"
        if current:
            successful_checks.clear()
        else:
            successful_checks.append(attempt)
        previous = attempt
    return None


def reassessment_reason(record, attempts, candidate):
    receipt = record.get("reassessment")
    if receipt is None:
        return "checkpoint requires evidence-backed reassessment, not automatic budget exhaustion"
    if not isinstance(receipt, dict) or set(receipt) != {
        "afterAttempt", "originalLog", "latestLog", "nextCommand", "progress", "necessity", "boundedImpact"
    }:
        raise ValueError("reassessment needs exact attempt/log/command bindings and progress/necessity/boundedImpact")
    for key in ("originalLog", "latestLog", "progress", "necessity", "boundedImpact"):
        text(receipt, key)
    argv(receipt, "nextCommand")
    if type(receipt["afterAttempt"]) is not int or receipt["afterAttempt"] < 0:
        raise ValueError("reassessment afterAttempt must be a nonnegative integer")
    latest = attempts[-1] if attempts else record["original"]
    if (receipt["afterAttempt"] != len(attempts)
            or receipt["originalLog"] != record["original"]["log"]
            or receipt["latestLog"] != latest["log"]
            or receipt["nextCommand"] != candidate["command"]):
        return "checkpoint reassessment is stale; bind original/current evidence and the next command"
    if not attempts:
        return "no progress: checkpoint has no observed corrective outcome to reassess"
    return None


def evaluate(record, now=None, repositories=None):
    """Check supplied evidence, not its truth/authenticity or native task permission."""
    if (not isinstance(record, dict) or type(record.get("schemaVersion")) is not int
            or record["schemaVersion"] not in (1, 2)):
        raise ValueError("expected schemaVersion 1 (legacy hard limits) or 2 (progress-aware) object")
    version = record["schemaVersion"]
    if version == 2:
        unknown = set(record) - {
            "schemaVersion", "startedAt", "original", "attempts", "next", "gates",
            "repairAuthorized", "maxAttempts", "maxSeconds", "reassessment",
        }
        if unknown:
            raise ValueError("unsupported recovery fields: " + ", ".join(sorted(unknown)))
    original = record.get("original")
    evidence(original, version)
    if original["outcome"] == "passed":
        raise ValueError("an episode starts with failed or incomplete validation")
    started = record.get("startedAt")
    now = time.time() if now is None else now
    if type(started) not in (int, float) or not math.isfinite(started) or not 0 < started <= now:
        raise ValueError("startedAt must be the original failure's finite Unix time, not future")
    limits = hard_limits(record, version)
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
        key = proposal(attempt, version)
        evidence(attempt, version)
        repeated |= key in seen
        seen.add(key)
    candidate = record.get("next")
    key = proposal(candidate, version)
    elapsed = now - started
    due = version == 2 and (len(attempts) >= CHECKPOINT_ATTEMPTS or elapsed >= CHECKPOINT_SECONDS)
    checkpoint = "required" if due else "not-due"
    # Validate a supplied receipt even before its checkpoint; unsupported/malformed
    # evidence must not appear accepted just because a different gate also stops.
    receipt_reason = None
    if version == 2 and (due or "reassessment" in record):
        receipt_reason = reassessment_reason(record, attempts, candidate)
    reason = None
    if gates:
        reason = "explicit gate: " + "; ".join(gates)
    elif ((limits["maxAttempts"] is not None and len(attempts) >= limits["maxAttempts"])
          or (limits["maxSeconds"] is not None and elapsed >= limits["maxSeconds"])):
        reason = "hard episode budget exhausted; preserve legacy/explicit limits, do not reset or relabel"
    elif repeated or key in seen:
        reason = "no progress: unchanged fingerprint/condition already attempted"
    elif candidate["classification"] in ("ambiguous", "unsafe") or candidate["action"] == "escalate":
        reason = "ambiguous or unsafe recovery requires escalation"
    elif candidate["classification"] == "deterministic" and candidate["action"] != "localized-repair":
        reason = "deterministic failure needs a necessary repair, not a retry"
    elif candidate["action"] == "localized-repair" and not record["repairAuthorized"]:
        reason = "localized repair not authorized by task; preserve narrower restrictions"
    elif version == 2:
        reason = progress_reason(original, attempts, repositories) or receipt_reason
    if due and reason is None:
        checkpoint = "reviewed"
    return {
        "decision": "stop" if reason else "continue-diagnosis",
        "reason": reason or "distinct evidence-backed corrective action; verify supplied progress and authority",
        "attempt": len(attempts) + 1,
        "remainingAttempts": (None if limits["maxAttempts"] is None else
                              max(0, limits["maxAttempts"] - len(attempts))),
        "remainingSeconds": (None if limits["maxSeconds"] is None else
                             max(0, math.floor(limits["maxSeconds"] - elapsed))),
        "checkpoint": checkpoint if version == 2 else "legacy-hard-limits",
        "finalValidation": "required on final synchronized head; this is not a pass or permission",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("record", type=Path, help="task-scratch JSON ledger; read-only")
    parser.add_argument("--repository", action="append", default=[], metavar="NAME=PATH",
                        help="explicit repo-name/absolute-root binding for read-only commit/tree verification")
    args = parser.parse_args()
    try:
        repositories = {}
        for binding in args.repository:
            name, separator, path = binding.partition("=")
            if not name or not separator or not Path(path).is_absolute() or name in repositories:
                raise ValueError("repository needs a unique NAME=absolute-path binding")
            root = Path(path).resolve(strict=True)
            if not root.is_dir():
                raise ValueError("repository root must be a directory")
            repositories[name] = root
        result = evaluate(json.loads(args.record.read_text(encoding="utf-8")), repositories=repositories)
    except (OSError, ValueError, TypeError) as error:
        print(json.dumps({"decision": "stop", "reason": f"invalid recovery record: {error}"}))
        return 2
    print(json.dumps(result, indent=2))
    return 0 if result["decision"] == "continue-diagnosis" else 1


if __name__ == "__main__":
    raise SystemExit(main())
