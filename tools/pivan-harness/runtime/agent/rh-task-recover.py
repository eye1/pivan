#!/usr/bin/env python3
"""Publish native required-check/recovery requests; never write task authority."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import secrets
import sys
import time


def start_module():
    spec = importlib.util.spec_from_file_location("task_start", Path(__file__).with_name("rh-task-start.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def request(task, *, requirement=None, phase="qa", next_action="Record required check evidence",
            evidence="Native execution of the captured required-check contract", cancel_smoke=None,
            operator_message=None, wait=15, kind=None, repository=None, argv=None, supersedes_legacy=None, report_file=None):
    start = start_module()
    channel, binding = start.context()
    capability = binding.get("taskRecover")
    if capability not in (1, 2):
        raise ValueError("Native recovery capability unavailable in this live channel; source delivery does not upgrade it. Do not backfill authority or prescribe disconnected Resume while the worker is live.")
    task = start.canonical(task, Path(binding["workspaceRoot"]))
    if binding.get("taskPath") != str(task) or not binding.get("runId") or not binding.get("sessionPath"):
        raise ValueError("Recovery target is not this native task/run/session")
    if phase not in {"implementation", "qa", "review-pr", "integrate"} or not next_action.strip() or not evidence.strip():
        raise ValueError("Recovery requires an active phase, next action and evidence context")
    if bool(cancel_smoke) != bool(operator_message) or requirement and cancel_smoke:
        raise ValueError("Only recovery can cite explicit operator cancellation of a smoke requirement")
    check = None
    if kind or repository or argv:
        if capability != 2 or not requirement or not kind or not repository or not argv:
            raise ValueError("Ordinary checks require native capability 2 and --requirement, --kind, --repository and command after --")
        if argv[0] == "--":
            argv = argv[1:]
        check = {"id": requirement, "kind": kind, "repository": repository, "argv": argv}
        from local_validation import validate
        validate({"version": 1, "legacyFailure": None, "requirements": [check], "observations": []})
    if supersedes_legacy and (capability != 2 or not requirement):
        raise ValueError("Legacy supersession requires an ordinary v2 final check")
    records = start.load("task-successor")
    message = None
    if operator_message:
        message = records.read_record(channel / "operator-message.json")["id"] if operator_message == "latest" else operator_message
        if not isinstance(message, str) or not start.re.fullmatch(r"[0-9a-f]{64}", message):
            raise ValueError("Smoke cancellation requires a native operator message reference")
    identity = task.stat()
    payload = {
        "taskRecover": capability, "id": secrets.token_hex(32), "target": str(task),
        "targetIdentity": f"{identity.st_dev}:{identity.st_ino}",
        "runId": binding["runId"], "rpcSessionId": binding["rpcSessionId"], "sessionPath": binding["sessionPath"],
        "checklistSha256": hashlib.sha256((task / "checklist.md").read_bytes()).hexdigest(),
        "kanbanSha256": hashlib.sha256((task / "kanban.json").read_bytes()).hexdigest(),
        "phase": phase, "nextAction": next_action, "evidence": evidence,
        "requirement": requirement, "cancelSmoke": cancel_smoke, "operatorMessageId": message,
    }
    if report_file is not None:
        if capability != 2 or not requirement:
            raise ValueError("Worker reports require native v2 check binding")
        report = json.loads(Path(report_file).read_text())
        if not isinstance(report, dict) or set(report) != {"revision", "logPath", "outcome"}:
            raise ValueError("Report requires exactly revision, logPath, outcome; this is not a native execution receipt")
        payload["report"] = report
    if check is not None:
        payload["check"] = check
    if supersedes_legacy:
        payload["supersedesLegacy"] = supersedes_legacy
    prefix = "check" if requirement else "recover"
    records.publish(channel / f"{prefix}-{payload['id']}.json", payload, limit=records.REQUEST_LIMIT, category="request")
    outcome = channel / f"outcome-{payload['id']}.json"
    deadline = time.monotonic() + wait
    while True:
        if outcome.exists():
            result = records.read_record(outcome, limit=records.REQUEST_LIMIT, category="outcome")
            if result.get("status") not in {"checking", "committing"}:
                return result
        if time.monotonic() >= deadline:
            return {"status": "unknown", "requestId": payload["id"],
                    "message": "Request retained, not acknowledged. Inspect its native outcome; do not blindly retry or launch another worker."}
        time.sleep(0.1)


def main(argv=None, *, check=False):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", type=Path)
    if check:
        parser.add_argument("--requirement", required=True)
        parser.add_argument("--kind", choices=("focused", "final-validation", "smoke"))
        parser.add_argument("--repository")
        parser.add_argument("--supersedes-legacy")
        parser.add_argument("--report-file", type=Path)
    else:
        parser.add_argument("--phase", required=True, choices=("implementation", "qa", "review-pr", "integrate"))
        parser.add_argument("--next-action", required=True)
        parser.add_argument("--evidence", required=True)
        parser.add_argument("--cancel-smoke")
        parser.add_argument("--operator-message")
    arguments = list(sys.argv[1:] if argv is None else argv)
    command = None
    if check and "--" in arguments:
        boundary = arguments.index("--")
        command, arguments = arguments[boundary + 1:], arguments[:boundary]
    args = vars(parser.parse_args(arguments))
    if check:
        args["argv"] = command
    task = args.pop("task")
    try:
        result = request(task, **args, wait=3615 if check else 15)
    except (ValueError, OSError, KeyError, TypeError) as error:
        result = {"status": "rejected", "message": str(error)}
    print(json.dumps(result))
    success = result.get("status") == "evidence-recorded" and result.get("passed") is True if check else result.get("status") == "applied"
    return 0 if success else 1


if __name__ == "__main__":
    sys.exit(main())
