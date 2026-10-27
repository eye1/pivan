#!/usr/bin/env python3
"""Hand off one exact delayed merge from a live delivery session; inspect/revoke controls."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import time


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), Path(__file__).with_name(f"rh-{name}.py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def submit(args):
    start = load("task-start")
    channel, binding = start.context()
    task = start.canonical(args.task, Path(binding["workspaceRoot"]))
    successor = load("task-successor")
    identity = task.stat()
    payload = {"target": str(task), "targetIdentity": f"{identity.st_dev}:{identity.st_ino}",
               "requestId": args.request_id, "expectedHead": args.head, "baseBranch": args.base,
               "generation": str(args.generation)}
    prefix = "merge"
    if args.action == "handoff":
        # Wire support only, never authority; native memory admits the live binding.
        if binding.get("mergeHandoff") != 1:
            raise ValueError("Live app lacks merge-handoff v1 support; coordinate matching app/runtime/readers/guidance. Delivery remains unfinished; never fabricate a legacy grant")
        prefix = "handoff"
        payload.update(mergeHandoff=1, repository=args.repository, prNumber=str(args.pr),
                       pendingRefusal=args.pending_refusal)
    else:
        message = successor.read_record(channel / "operator-message.json")["id"] if args.operator_message == "latest" else args.operator_message
        if not isinstance(message, str) or len(message) != 64:
            raise ValueError("Cite a genuine native operator message naming this exact merge action")
        payload.update(mergeControl=1, operatorMessageId=message, action=args.action)
    # Bind duplicate submission identity to this native channel, not editable task state.
    payload["id"] = hashlib.sha256((str(channel) + json.dumps(payload, sort_keys=True)).encode()).hexdigest()
    successor.publish(channel / f"{prefix}-request-{payload['id']}.json", payload)
    outcome = channel / f"{prefix}-outcome-{payload['id']}.json"
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if outcome.exists():
            result = successor.read_record(outcome)
            if result.get("status") != "unknown":
                return result
        time.sleep(0.1)
    if outcome.exists():
        return successor.read_record(outcome)
    return {"status": "unknown", "requestId": args.request_id, "submissionId": payload["id"],
            "message": "Request retained, not acknowledgment. Inspect exact control and retained outcome; never blindly retry."}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", type=Path)
    parser.add_argument("action", choices=["inspect", "handoff", "grant", "revoke"])
    parser.add_argument("--request-id", required=True)
    parser.add_argument("--head")
    parser.add_argument("--base")
    parser.add_argument("--generation", type=int)
    parser.add_argument("--operator-message")
    parser.add_argument("--repository")
    parser.add_argument("--pr", type=int)
    parser.add_argument("--pending-refusal", help="Actual pending-required-check-only foreground merge refusal")
    args = parser.parse_args()
    try:
        if args.action == "inspect":
            remote = load("kanban-remote-ci")
            path = remote.resolve_kanban(args.task)
            result = remote.merge_control(path, args.request_id, "inspect", "", "", 0)
        else:
            if not args.head or not args.base or args.generation is None:
                raise ValueError("Exact displayed head/base/generation required")
            if args.action == "handoff":
                if not args.repository or not args.pr or not args.pending_refusal or args.operator_message:
                    raise ValueError("Handoff requires exact repository/PR and pending-only foreground refusal, not an operator message")
            elif not args.operator_message:
                raise ValueError("Grant/revoke requires an explicit operator-message reference")
            result = submit(args)
        print(json.dumps(result, sort_keys=True))
        return 2 if result.get("status") == "unknown" else (1 if result.get("status") in {"refused", "refused-or-unknown"} else 0)
    except (OSError, ValueError, KeyError, RuntimeError) as exc:
        print(json.dumps({"status": "refused", "message": str(exc)}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
