#!/usr/bin/env python3
"""Inspect or request exact queued merge control through genuine operator chat."""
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
    message = successor.read_record(channel / "operator-message.json")["id"] if args.operator_message == "latest" else args.operator_message
    if not isinstance(message, str) or len(message) != 64:
        raise ValueError("Cite a genuine native operator message naming this exact merge action")
    identity = task.stat()
    payload = {"mergeControl": 1, "operatorMessageId": message, "target": str(task),
               "targetIdentity": f"{identity.st_dev}:{identity.st_ino}", "requestId": args.request_id,
               "action": args.action, "expectedHead": args.head, "baseBranch": args.base,
               "generation": str(args.generation)}
    payload["id"] = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    successor.publish(channel / f"merge-request-{payload['id']}.json", payload)
    outcome = channel / f"merge-outcome-{payload['id']}.json"
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if outcome.exists():
            result = successor.read_record(outcome)
            if result.get("status") != "unknown":
                return result
        time.sleep(0.1)
    return {"status": "unknown", "requestId": args.request_id,
            "message": "Request retained, not grant/revoke acknowledgment. Inspect control; never blindly retry."}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", type=Path)
    parser.add_argument("action", choices=["inspect", "grant", "revoke"])
    parser.add_argument("--request-id", required=True)
    parser.add_argument("--head")
    parser.add_argument("--base")
    parser.add_argument("--generation", type=int)
    parser.add_argument("--operator-message")
    args = parser.parse_args()
    try:
        if args.action == "inspect":
            remote = load("kanban-remote-ci")
            path = remote.resolve_kanban(args.task)
            result = remote.merge_control(path, args.request_id, "inspect", "", "", 0)
        else:
            if not args.operator_message or not args.head or not args.base or args.generation is None:
                raise ValueError("Grant/revoke requires exact displayed head/base/generation and an explicit operator-message reference")
            result = submit(args)
        print(json.dumps(result, sort_keys=True))
        return 1 if result.get("status") == "refused-or-unknown" else 0
    except (OSError, ValueError, KeyError, RuntimeError) as exc:
        print(json.dumps({"status": "refused", "message": str(exc)}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
