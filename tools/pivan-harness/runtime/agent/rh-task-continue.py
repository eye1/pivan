#!/usr/bin/env python3
"""Request native same-worker continuation after explicit operator gate resolution.

This is not Resume, Start, a phase checkpoint, or permission to waive remaining
HITL/validation gates. The model interprets the cited operator instruction; native
memory owns provenance, fresh gate/worker identity, serialization and acknowledgment.
"""
import argparse
import hashlib
import importlib.util
import json
from datetime import datetime, timezone
from pathlib import Path
import sys
import time

from operator_overrides import build_record


def start_module():
    spec = importlib.util.spec_from_file_location("task_start", Path(__file__).with_name("rh-task-start.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _checklist_status(task):
    try:
        for line in (task / "checklist.md").read_text(encoding="utf-8").splitlines():
            if line.startswith("## Status:"):
                return line.removeprefix("## Status:").strip()
    except OSError:
        return "unknown"
    return "unknown"


def _state_snapshot(task):
    try:
        metadata = json.loads((task / "kanban.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    scheduler = metadata.get("scheduler") or {}
    return {
        "status": _checklist_status(task),
        "lane": metadata.get("currentLane") or "unknown",
        "substate": metadata.get("substate") or "unknown",
        "runState": scheduler.get("runState") or "unknown",
    }


def _route_hint(task):
    snapshot = _state_snapshot(Path(task))
    if not snapshot:
        return "Inspect canonical checklist.md/kanban.json and retained native outcome; do not blindly retry or launch another worker."
    lane, substate, run_state = snapshot["lane"], snapshot["substate"], snapshot["runState"]
    summary = (
        f"Current task state: status={snapshot['status']}, lane={lane}, "
        f"substate={substate}, runState={run_state}."
    )
    if lane == "Review/PR" and substate == "Validation failed" and run_state == "failed":
        route = "This is a local validation/check failure; use task-check and supported task-recover, not task-continue."
    elif lane == "Review/PR" and substate == "Needs operator" and run_state == "needs-operator":
        route = "Use task-continue only after explicit operator gate resolution in this live conversation; saved HITL gates remain."
    elif run_state == "running":
        route = "The worker is not operator-gated; continue normal checkpoint/update flow."
    else:
        route = "Disconnected unfinished tasks use normal Resume; terminal tasks, failed guardrails/CI and unknown failures cannot be continued with this helper."
    return f"{summary} Next route: {route}"


def _with_route_guidance(message, task):
    if "Current task state:" in message and "Next route:" in message:
        return message
    return f"{message} {_route_hint(task)}"


def request(task, operator_message, phase, next_action, evidence, wait=15):
    start = start_module()
    channel, binding = start.context()
    if binding.get("taskContinue") != 1:
        raise ValueError("Live continuation capability unavailable; requires coordinated app/runtime adoption and a fresh bound session. Do not relaunch a live worker or copy channel records. Disconnected sessions retain normal Resume.")
    task = start.canonical(task, Path(binding["workspaceRoot"]))
    if binding.get("taskPath") != str(task) or not binding.get("runId") or not binding.get("sessionPath"):
        raise ValueError("Continuation target is not this live channel's task/run/session")
    records = start.load("task-successor")
    message = records.read_record(channel / "operator-message.json")["id"] if operator_message == "latest" else operator_message
    if not isinstance(message, str) or not start.re.fullmatch(r"[0-9a-f]{64}", message):
        raise ValueError("Cite a native-recorded explicit operator gate-resolution message")
    if phase not in {"implementation", "qa", "review-pr", "integrate"} or not next_action.strip() or not evidence.strip():
        raise ValueError("An active phase, next action and explicit gate-resolution evidence are required")
    identity = task.stat()
    override_basis = {
        "gate": "live-continuation.needs-operator",
        "taskPath": str(task),
        "runId": binding["runId"],
        "rpcSessionId": binding["rpcSessionId"],
        "sessionPath": binding["sessionPath"],
        "operatorMessageId": message,
        "phase": phase,
        "nextAction": next_action,
    }
    operator_override = build_record(
        record_id=hashlib.sha256(json.dumps(override_basis, sort_keys=True).encode()).hexdigest(),
        gate="live-continuation.needs-operator",
        effects=["allow-continuation"],
        target={
            "taskPath": str(task),
            "runId": binding["runId"],
            "rpcSessionId": binding["rpcSessionId"],
            "sessionPath": binding["sessionPath"],
        },
        provenance="native-operator-message",
        message_id=message,
        summary=evidence,
        recorded_at=datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        evidence=[
            {"kind": "gate-state", "ref": phase, "summary": next_action},
            {"kind": "operator-approval", "ref": message, "summary": evidence},
        ],
        expires="on-consumption",
    )
    payload = {
        "taskContinue": 1, "operatorMessageId": message,
        "operatorOverride": operator_override,
        "target": str(task), "targetIdentity": f"{identity.st_dev}:{identity.st_ino}",
        "runId": binding["runId"], "rpcSessionId": binding["rpcSessionId"],
        "sessionPath": binding["sessionPath"],
        "checklistSha256": hashlib.sha256((task / "checklist.md").read_bytes()).hexdigest(),
        "kanbanSha256": hashlib.sha256((task / "kanban.json").read_bytes()).hexdigest(),
        "phase": phase, "nextAction": next_action, "evidence": evidence,
    }
    payload["id"] = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    records.publish(channel / f"continue-{payload['id']}.json", payload, limit=records.REQUEST_LIMIT, category="request")
    outcome = channel / f"outcome-{payload['id']}.json"
    deadline = time.monotonic() + wait
    while True:
        if outcome.exists():
            result = records.read_record(outcome, limit=records.REQUEST_LIMIT, category="outcome")
            if result.get("status") != "committing":
                if result.get("status") == "rejected" and isinstance(result.get("message"), str):
                    result["message"] = _with_route_guidance(result["message"], task)
                return result
        if time.monotonic() >= deadline:
            return {"status": "unknown", "requestId": payload["id"],
                    "message": "Request retained, not continuation acknowledgment. Inspect native outcome and canonical task state; never blindly retry or launch another worker."}
        time.sleep(0.1)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", type=Path)
    parser.add_argument("--operator-message", required=True)
    parser.add_argument("--phase", required=True, choices=("implementation", "qa", "review-pr", "integrate"))
    parser.add_argument("--next-action", required=True)
    parser.add_argument("--evidence", required=True)
    args = parser.parse_args(argv)
    try:
        result = request(args.task, args.operator_message, args.phase, args.next_action, args.evidence)
    except ValueError as error:
        result = {"status": "rejected", "message": _with_route_guidance(str(error), args.task)}
    except (OSError, KeyError, TypeError):
        message = "Native continuation evidence is unavailable or incompatible; inspect the bound task and capability, never copy channel records or launch another worker."
        result = {"status": "rejected", "message": _with_route_guidance(message, args.task)}
    print(json.dumps(result))
    return 0 if result.get("status") == "applied" else 1


if __name__ == "__main__":
    sys.exit(main())
