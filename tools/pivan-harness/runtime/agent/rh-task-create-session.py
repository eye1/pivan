#!/usr/bin/env python3
"""Request a background guided Create session from a live Pivan GUI session.

Input is a JSON object via --input FILE (or --input - for stdin): epicId, idea,
optional taskType (general), frictionLookbackSessions, planningOverrides,
autostartImplementation (false), implementationOverrides. Overrides use
{model: {provider, id}, thinkingLevel}; App defaults apply when omitted.
Implementation overrides require explicit autostart true. No ticket is published.
Use --request-id to reconcile the SAME request; never use a new ID after unknown.
Unsupported app/runtime: upgrade together or use New AI Session → Create task.
"""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import time
import uuid

LIMIT = 32768
FIELDS = {"epicId", "idea", "taskType", "frictionLookbackSessions", "planningOverrides", "autostartImplementation", "implementationOverrides"}


def validate(value):
    if not isinstance(value, dict) or set(value) - FIELDS:
        raise ValueError("Expected a creation input object with only documented fields")
    if not isinstance(value.get("epicId"), str) or not re.fullmatch(r"E[0-9]{4}", value["epicId"]):
        raise ValueError("epicId must identify an existing epic, e.g. E0005")
    if not isinstance(value.get("idea"), str) or not value["idea"].strip() or len(value["idea"].encode()) > 24000:
        raise ValueError("idea must be nonblank and at most 24000 UTF-8 bytes")
    if "taskType" in value and (not isinstance(value["taskType"], str) or not 1 <= len(value["taskType"]) <= 128):
        raise ValueError("taskType must be a supported creator type or epic preset ID")
    if "autostartImplementation" in value and type(value["autostartImplementation"]) is not bool:
        raise ValueError("autostartImplementation must be Boolean")
    if "frictionLookbackSessions" in value and (type(value["frictionLookbackSessions"]) is not int or value["frictionLookbackSessions"] not in (5, 10, 20)):
        raise ValueError("frictionLookbackSessions must be 5, 10 or 20")
    if value.get("taskType") == "friction-scan" and "frictionLookbackSessions" not in value:
        raise ValueError("friction-scan requires frictionLookbackSessions")
    for key in ("planningOverrides", "implementationOverrides"):
        selection = value.get(key)
        if selection is None:
            continue
        if not isinstance(selection, dict) or set(selection) - {"model", "thinkingLevel"}:
            raise ValueError(f"Invalid {key} shape")
        model = selection.get("model")
        if model is not None:
            if not isinstance(model, dict) or set(model) != {"provider", "id"}:
                raise ValueError(f"Invalid {key} model")
            for field, size in (("provider", 128), ("id", 256)):
                if not isinstance(model[field], str) or not re.fullmatch(r"[A-Za-z0-9._\-/:@+]{1," + str(size) + "}", model[field]):
                    raise ValueError(f"Invalid {key} model identifier")
        level = selection.get("thinkingLevel")
        if level is not None and (not isinstance(level, str) or not re.fullmatch(r"[A-Za-z0-9._\-/:@+]{1,64}", level)):
            raise ValueError(f"Invalid {key} thinkingLevel")
    if value.get("implementationOverrides") is not None and value.get("autostartImplementation") is not True:
        raise ValueError("implementationOverrides requires explicit autostartImplementation: true")
    return value


def protocol():
    spec = importlib.util.spec_from_file_location("creator_records", Path(__file__).with_name("rh-task-successor.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def request(value, request_id, wait=15):
    validate(value)
    if not re.fullmatch(r"[a-f0-9]{32}", request_id):
        raise ValueError("request-id must be 32 lowercase hex characters")
    root = os.environ.get("PIVAN_TASK_START_CHANNEL")
    if not root:
        raise ValueError("Creator request unavailable: upgrade app/runtime together or use New AI Session → Create task")
    channel = Path(root)
    if not channel.is_absolute() or channel.resolve(strict=True) != channel:
        raise ValueError("Invalid creator channel; use manual Create")
    records = protocol()
    context = records.read_record(channel / "create-context.json", limit=LIMIT)
    if context.get("taskCreateSession") != 1:
        raise ValueError("Unsupported creator capability; upgrade app/runtime together or use manual Create")
    payload = {"version": 1, "id": request_id, "input": value}
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    if len(encoded) > LIMIT:
        raise ValueError("Creation request exceeds 32768 UTF-8 bytes")
    path = channel / f"create-request-{request_id}.json"
    if not path.exists():
        with os.scandir(channel) as entries:
            count = sum(1 for entry in entries if entry.name.startswith("create-request-"))
        if count >= 64:
            raise ValueError("Creator request capacity exhausted (64 per origin); inspect retained sessions and use manual Create")
    # Atomic no-replace publication rejects changed input under an existing ID.
    records.publish(path, payload, limit=LIMIT)
    outcome = channel / f"create-outcome-{request_id}.json"
    deadline = time.monotonic() + wait
    while True:
        if outcome.exists():
            result = records.read_record(outcome, limit=LIMIT)
            if result.get("requestId") != request_id:
                raise ValueError("Uncorrelated creator outcome; inspect retained request")
            if result.get("status") not in {"claimed", "launching"}:
                return result
        if time.monotonic() >= deadline:
            return {"status": "unknown", "requestId": request_id, "message": "Request retained, not proof of startup. Reconcile this exact request ID; inspect its creator session before any new request. Manual recovery: New AI Session → Create task."}
        time.sleep(0.1)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--input", required=True, help="UTF-8 JSON file, or - for stdin; never interpolate rough idea as shell code")
    parser.add_argument("--request-id", default=None, help="32 lowercase hex characters; reuse exact ID and input only for reconciliation")
    args = parser.parse_args()
    request_id = args.request_id or uuid.uuid4().hex
    try:
        if args.input == "-":
            raw = sys.stdin.buffer.read(LIMIT + 1)
        else:
            with open(args.input, "rb") as source:
                raw = source.read(LIMIT + 1)
        if len(raw) > LIMIT:
            raise ValueError("Input exceeds 32768 bytes")
        value = json.loads(raw)
        result = request(value, request_id)
        print(json.dumps(result))
        return 1 if result.get("status") in {"rejected", "unavailable"} else 0
    except (OSError, ValueError, KeyError, TypeError) as error:
        # Validation errors contain fixed field diagnostics, never raw idea/channel bytes.
        message = str(error) if isinstance(error, ValueError) and not isinstance(error, json.JSONDecodeError) else "Creation request unavailable or invalid; inspect input and app/runtime compatibility; use manual Create if needed"
        print(json.dumps({"status": "rejected", "requestId": request_id, "message": message}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
