#!/usr/bin/env python3
"""Request a background guided Create session from a live Pivan GUI session.

Input is a JSON object via --input FILE (or --input - for stdin): epicId, idea,
optional taskType (general), frictionLookbackSessions, planningOverrides,
autostartImplementation (false), implementationOverrides. Overrides use
{model: {provider, id}, thinkingLevel}; App defaults apply when omitted.
Implementation overrides require explicit autostart true. No ticket is published.
Use --request-id to reconcile the SAME request; never use a new ID after unknown.
Unsupported app/runtime: upgrade together or use New AI Session → Create task.

Prints JSON "status": started = creator session launched (no ticket yet; attend it in
Sidebar AI Sessions); uncertain/unknown = request kept but startup unconfirmed, so
reconcile with the same --request-id and never send a new request. Exit 1 only for
rejected/unavailable.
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


class LocalError(ValueError):
    """Only fixed, secret-safe helper diagnostics may cross the CLI boundary."""


RECORD_ERRORS = (OSError, ValueError, KeyError, TypeError, RecursionError)
RECONCILE = "Reconcile this exact request ID and unchanged input; inspect its retained outcome/session before any new request. Never blindly retry with a new ID."


def request(value, request_id, wait=15):
    try:
        validate(value)
    except UnicodeError:
        raise LocalError("Local input validation failed: text must be valid UTF-8") from None
    except ValueError as error:
        # validate owns these fixed messages; never forward arbitrary record errors.
        raise LocalError("Local input validation failed: " + str(error)) from None
    if not re.fullmatch(r"[a-f0-9]{32}", request_id):
        raise LocalError("Local input validation failed: request-id must be 32 lowercase hex characters")
    root = os.environ.get("PIVAN_TASK_START_CHANNEL")
    if not root:
        raise LocalError("Creator request unavailable: upgrade app/runtime together or use New AI Session → Create task")
    channel = Path(root)
    try:
        canonical = channel.is_absolute() and channel.resolve(strict=True) == channel
    except (OSError, ValueError, RuntimeError):
        raise LocalError("Local creator channel access failed; inspect channel availability and app/runtime compatibility") from None
    if not canonical:
        raise LocalError("Invalid creator channel; use manual Create")
    try:
        records = protocol()
        context = records.read_record(channel / "create-context.json", limit=LIMIT)
        if not isinstance(context, dict):
            raise ValueError()
    except RECORD_ERRORS:
        raise LocalError("Local creator channel context read failed; inspect private records and app/runtime compatibility, not caller JSON") from None
    if context.get("taskCreateSession") != 1:
        raise LocalError("Unsupported creator capability; upgrade app/runtime together or use manual Create")
    payload = {"version": 1, "id": request_id, "input": value}
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    if len(encoded) > LIMIT:
        raise LocalError("Local input validation failed: Creation request exceeds 32768 UTF-8 bytes")
    path = channel / f"create-request-{request_id}.json"
    try:
        if not path.exists():
            with os.scandir(channel) as entries:
                count = sum(1 for entry in entries if entry.name.startswith("create-request-"))
            if count >= 64:
                raise LocalError("Creator request capacity exhausted (64 per origin); inspect retained sessions and use manual Create")
    except OSError:
        raise LocalError("Local creator channel request inspection failed; inspect channel availability and retained requests") from None
    # publish can link the immutable request BEFORE failing on fsync/cleanup or replay.
    try:
        records.publish(path, payload, limit=LIMIT)
    except RECORD_ERRORS:
        raise LocalError("Local creator request publication failed or conflicts with a retained request; publication may have occurred. " + RECONCILE) from None
    outcome = channel / f"create-outcome-{request_id}.json"
    deadline = time.monotonic() + wait
    while True:
        try:
            if outcome.exists():
                result = records.read_record(outcome, limit=LIMIT)
                if not isinstance(result, dict):
                    raise ValueError()
                if result.get("requestId") != request_id:
                    raise LocalError("Uncorrelated creator outcome; request publication occurred. " + RECONCILE)
                if result.get("status") not in {"claimed", "launching"}:
                    return result
        except LocalError:
            raise
        except RECORD_ERRORS:
            raise LocalError("Local creator outcome read failed; request publication occurred, startup is unconfirmed. " + RECONCILE) from None
        if time.monotonic() >= deadline:
            return {"status": "unknown", "requestId": request_id, "message": "Request retained, not proof of startup. Reconcile this exact request ID; inspect its creator session before any new request. Manual recovery: New AI Session → Create task."}
        time.sleep(0.1)


def read_input(source):
    try:
        if source == "-":
            raw = sys.stdin.buffer.read(LIMIT + 1)
        else:
            with open(source, "rb") as stream:
                raw = stream.read(LIMIT + 1)
    except (OSError, ValueError):
        raise LocalError("Local input read failed; check the input file or stdin and read permissions. No request published by this invocation.") from None
    if len(raw) > LIMIT:
        raise LocalError("Local input size error: Input exceeds 32768 bytes; no request published by this invocation")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeError:
        raise LocalError("Local input encoding error: expected UTF-8 JSON; no request published by this invocation") from None
    try:
        return json.loads(text)
    except json.JSONDecodeError as error:
        # Exact fixed labels only: decoder messages can contain arbitrary token text.
        reasons = {
            "Expecting value", "Extra data", "Expecting property name enclosed in double quotes",
            "Expecting ':' delimiter", "Expecting ',' delimiter", "Invalid \\uXXXX escape",
        }
        reason = error.msg if error.msg in reasons else "invalid JSON syntax"
        if error.msg.startswith("Invalid control character"):
            reason = "unescaped control character (such as a literal newline) in a string"
        elif error.msg.startswith("Unterminated string"):
            reason = "unterminated string"
        raise LocalError(
            f"Local input error: invalid input JSON: {reason}; line {error.lineno}, column {error.colno}. "
            "Serialize/escape strings (including newlines) with a JSON serializer such as Python json.dumps, "
            "then validate the file. No request published by this invocation."
        ) from None
    except (ValueError, RecursionError):
        raise LocalError("Local input JSON decoding limit exceeded; simplify nesting or numeric values and validate the file. No request published by this invocation.") from None


def main():
    parser = argparse.ArgumentParser(prog="pivan-harness task-create-session", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--input", required=True, help="UTF-8 JSON file, or - for stdin; never interpolate rough idea as shell code")
    parser.add_argument("--request-id", default=None, help="32 lowercase hex characters; reuse exact ID and input only for reconciliation")
    args = parser.parse_args()
    request_id = args.request_id or uuid.uuid4().hex
    try:
        value = read_input(args.input)
        result = request(value, request_id)
        print(json.dumps(result))
        return 1 if result.get("status") in {"rejected", "unavailable"} else 0
    except LocalError as error:
        # This is a helper-local diagnostic, not an app-issued native rejection.
        print(json.dumps({"status": "rejected", "requestId": request_id, "message": str(error)}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
