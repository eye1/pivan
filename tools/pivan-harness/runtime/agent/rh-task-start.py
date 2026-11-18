#!/usr/bin/env python3
"""Shared planner/coding task start. Never spawn workers or manufacture operator authority."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import time

AGENT = Path(__file__).resolve().parent
THINKING_LEVELS = ("off", "minimal", "low", "medium", "high", "xhigh", "max")


class SelectionCapabilityUnavailable(ValueError):
    pass


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), AGENT / f"rh-{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def context():
    value = os.environ.get("PIVAN_TASK_START_CHANNEL")
    if not value:
        raise ValueError("Task-start capability unavailable; coordinate app/runtime upgrade, never use an alternate launch API")
    channel = Path(value)
    if not channel.is_absolute() or channel.resolve(strict=True) != channel:
        raise ValueError("Invalid task-start channel")
    record = load("task-successor").read_record(channel / "start-context.json")
    if record.get("schemaVersion") != 1:
        raise ValueError("Incompatible task-start capability")
    return channel, record


def canonical(task, workspace):
    if task.absolute() != task.resolve(strict=True) or not task.is_dir():
        raise ValueError("Use an existing canonical task directory")
    relative = task.relative_to(workspace).as_posix()
    if not re.fullmatch(r"epics/E[0-9]{4}-[a-z0-9]+(?:-[a-z0-9]+)*/T(?!0000)[0-9]{4}-[a-z0-9]+(?:-[a-z0-9]+)*", relative):
        raise ValueError("Use a canonical same-workspace task path")
    return task.absolute()


def snapshot(task, workspace):
    nodes = []
    while True:
        task = canonical(task, workspace)
        if len(nodes) >= 128 or any(node["taskPath"] == str(task) for node in nodes):
            raise ValueError("Successor chain is cyclic or exceeds 128 tasks")
        successor_reader = load("task-successor")
        metadata = successor_reader.read_record(task / "kanban.json", limit=successor_reader.TASK_METADATA_LIMIT) if (task / "kanban.json").exists() else {}
        reference = metadata.get("successor")
        if "successor" in metadata and (not isinstance(reference, str) or not re.fullmatch(r"epics/E[0-9]{4}-[a-z0-9]+(?:-[a-z0-9]+)*/T(?!0000)[0-9]{4}-[a-z0-9]+(?:-[a-z0-9]+)*", reference)):
            raise ValueError("Invalid successor declaration")
        successor = canonical(workspace / reference, workspace) if reference else None
        identity = task.stat()
        nodes.append({"taskPath": str(task), "identity": f"{identity.st_dev}:{identity.st_ino}", "successor": str(successor) if successor else None})
        if successor is None:
            return nodes
        task = successor


def request(task, operator_message, action, wait=15, selection=None):
    channel, binding = context()
    if selection is not None and (type(binding.get("startSelection")) is not int or binding["startSelection"] != 1):
        raise SelectionCapabilityUnavailable("Task-start choices require a coordinated app/runtime upgrade")
    successor = load("task-successor")
    workspace = Path(binding["workspaceRoot"])
    task = canonical(task, workspace)
    message = successor.read_record(channel / "operator-message.json")["id"] if operator_message == "latest" else operator_message
    if not isinstance(message, str) or not re.fullmatch(r"[0-9a-f]{64}", message):
        raise ValueError("Cite a native-recorded operator message; generated prompts are not consent")
    identity = task.stat()
    payload = {"taskStart": 1, "operatorMessageId": message, "target": str(task),
               "targetIdentity": f"{identity.st_dev}:{identity.st_ino}", "action": action,
               "snapshot": snapshot(task, workspace) if action == "approve-chain" else []}
    if selection is not None:
        payload["selection"] = selection
    payload["id"] = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    successor.publish(channel / f"request-{payload['id']}.json", payload, limit=successor.START_REQUEST_LIMIT)
    outcome = channel / f"outcome-{payload['id']}.json"
    deadline = time.monotonic() + wait
    while True:
        if outcome.exists():
            result = successor.read_record(outcome)
            if result.get("status") not in {"claimed", "launching"}:
                return result
        if time.monotonic() >= deadline:
            return {"status": "unknown", "taskPath": str(task), "requestId": payload["id"],
                    "message": "Request retained; not proof of startup. Inspect native/target session evidence, never blindly retry."}
        time.sleep(0.1)


def complete(task):
    """Only canonical successful finalizer tail calls this, after sync and lock release."""
    if not os.environ.get("PIVAN_TASK_START_CHANNEL"):
        return
    channel, binding = context()
    if binding.get("taskPath") is None:
        return  # Manual/resumed sessions never acquire fresh completion authority.
    if binding["taskPath"] != str(task.resolve(strict=True)):
        raise ValueError("Finalizer is not the channel-bound task")
    successor = load("task-successor")
    metadata = successor.read_record(task / "kanban.json", limit=successor.TASK_METADATA_LIMIT)
    scheduler = metadata.get("scheduler") or {}
    if metadata.get("currentLane") != "Done" or metadata.get("substate") != "Complete" or scheduler.get("runId") != binding["runId"] or scheduler.get("piSessionPath") != binding["sessionPath"] or scheduler.get("pauseRequested") or scheduler.get("stopRequested") or (task / ".lock").exists():
        raise ValueError("Incomplete finalizer release/run evidence")
    successor.publish(channel / "start-completion.json", binding)


HELP = """Ask the Pivan app to start a task or change its successor chain. This command never
starts a worker itself; the app checks consent and launches the session.

Modes:
  pivan-harness task-start <task>
      Creator handoff: a guided Create session hands its finished ticket to implementation.
      An already-started worker must never run this on itself.
  pivan-harness task-start <task> --operator-message latest [--model provider/model] [--thinking-level level]
      Start that task in a separate background session, only when the operator's chat
      explicitly named it. A specific native message ID may replace latest. Omitted
      choices use defaults; rejected explicit choices stop before task input.
  pivan-harness task-start <predecessor> --approve-chain --operator-message latest
  pivan-harness task-start <predecessor> --revoke --operator-message latest
      Approve or revoke the successor chain declared in the predecessor's kanban.json.

Prints a JSON result. Exit 0 accepted/submitted; exit 1 rejected (inspect "reason"/"recovery";
never retry blindly or start another way). Missing capability needs an app/runtime upgrade."""


def main():
    parser = argparse.ArgumentParser(prog="pivan-harness task-start", description=HELP,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("task", type=Path, help="Absolute canonical task directory (epics/E000N-*/TNNNN-*)")
    parser.add_argument("--operator-message", help="Native message ID or latest; you attest that this explicit operator message names this action and target")
    parser.add_argument("--model", help="Explicit provider/model identity for this start")
    parser.add_argument("--thinking-level", help="Explicit Pi thinking level: " + ", ".join(THINKING_LEVELS))
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--approve-chain", action="store_true",
                         help="Approve the successor chain currently declared in this task's kanban.json")
    actions.add_argument("--revoke", action="store_true", help="Revoke this task's approved successor chain")
    args = parser.parse_args()
    try:
        selection = {}
        if args.model is not None:
            provider, separator, model = args.model.partition("/")
            if not separator or not re.fullmatch(r"[A-Za-z0-9._:@+-]{1,128}", provider) or not re.fullmatch(r"[A-Za-z0-9._/:@+-]{1,256}", model):
                print(json.dumps({"status": "rejected", "message": "Use a nonempty provider/model identity with no whitespace."}))
                return 1
            selection["model"] = {"provider": provider, "id": model}
        if args.thinking_level is not None:
            if args.thinking_level not in THINKING_LEVELS:
                print(json.dumps({"status": "rejected", "message": "Choose a Pi thinking level: " + ", ".join(THINKING_LEVELS) + "."}))
                return 1
            selection["thinkingLevel"] = args.thinking_level
        if selection and (not args.operator_message or args.approve_chain or args.revoke):
            print(json.dumps({"status": "rejected", "message": "Model and thinking choices require an operator-message immediate start."}))
            return 1
        if args.operator_message:
            action = "approve-chain" if args.approve_chain else "revoke" if args.revoke else "start"
            result = request(args.task, args.operator_message, action, selection=selection) if selection else request(args.task, args.operator_message, action)
        elif args.approve_chain or args.revoke:
            raise ValueError("Link approval/revocation requires explicit operator-message consent")
        else:
            ready = load("task-ready")
            try:
                result = ready.handoff(args.task)
            except (OSError, ValueError, KeyError, TypeError) as error:
                result = ready.rejection(error)
        print(json.dumps(result))
        return 1 if result.get("status") == "rejected" else 0
    except SelectionCapabilityUnavailable:
        print(json.dumps({"status": "rejected", "message": "Task-start choices require a coordinated app/runtime upgrade; no request was published."}))
        return 1
    except (OSError, ValueError, KeyError, TypeError):
        print(json.dumps({"status": "rejected", "message": "No compatible session/operator consent or canonical target. Inspect task-start capability and task metadata; do not fabricate consent or use another launch API."}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
