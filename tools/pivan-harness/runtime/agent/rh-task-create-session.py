#!/usr/bin/env python3
"""Request a background guided Create session from a live Pivan GUI session.

Input is a JSON object via --input FILE (or --input - for stdin): epicId, idea,
optional slug, taskType (general), frictionLookbackSessions, planningOverrides,
autostartImplementation (false), implementationOverrides. Pass a proposed slug to
name the tab from launch (1–64 lowercase letters or digits, optional single
hyphens between words); guided Create can refine it. Overrides use
{model: {provider, id}, thinkingLevel}; App defaults apply when omitted.
Implementation overrides require explicit autostart true. No ticket is published.
Use --request-id to reconcile the SAME request; never use a new ID after unknown.
--observe --request-id ID only reads that request's retained outcome; it never submits.
Unsupported app/runtime: upgrade together or use New AI Session → Create task.

After a fork/new/switch, the conversation's old capability is revoked. An existing
request stays in its original origin and is only observed there. A new request uses
the resulting conversation's fresh capability once the app confirms it.

Prints JSON "status": started = creator session launched (no ticket yet; attend it in
Sidebar AI Sessions); uncertain/unknown = request kept but startup unconfirmed, so
reconcile with the same --request-id and never send a new request; unavailable =
nothing published by this invocation (delegation revoked/unconfirmed); not-found =
--observe found no such request. Exit 1 for rejected/unavailable/not-found.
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
FIELDS = {"epicId", "idea", "slug", "taskType", "frictionLookbackSessions", "planningOverrides", "autostartImplementation", "implementationOverrides"}
SLUG_ERROR = "slug must be 1–64 lowercase letters or digits separated by optional single hyphens"


def valid_slug(slug):
    return 1 <= len(slug) <= 64 and re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug) is not None


def validate(value):
    if not isinstance(value, dict) or set(value) - FIELDS:
        raise ValueError("Expected a creation input object with only documented fields")
    if not isinstance(value.get("epicId"), str) or not re.fullmatch(r"E[0-9]{4}", value["epicId"]):
        raise ValueError("epicId must identify an existing epic, e.g. E0005")
    if not isinstance(value.get("idea"), str) or not value["idea"].strip() or len(value["idea"].encode()) > 24000:
        raise ValueError("idea must be nonblank and at most 24000 UTF-8 bytes")
    slug = value.get("slug")
    if slug is not None and (not isinstance(slug, str) or not valid_slug(slug)):
        raise ValueError(SLUG_ERROR)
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
    pass

RECORD_ERRORS = (OSError, ValueError, KeyError, TypeError, RecursionError)
RECONCILE = "Reconcile this exact request ID and unchanged input; inspect its retained outcome/session before any new request. Never blindly retry with a new ID."
MAX_ORIGINS = 16
UNAVAILABLE = ("Delegation unavailable: this conversation's identity changed (fork/new/switch) and the app has not "
               "confirmed a fresh capability. Nothing was published by this invocation. Wait for the app to confirm "
               "the resulting conversation, then request again; or use New AI Session → Create task. Upgrade app and "
               "runtime together if this persists.")


def origins(channel, records):
    chain = [channel]
    while True:
        try:
            marker_path = chain[-1] / "create-revoked.json"
            if not marker_path.exists():
                return chain, False
            marker = records.read_record(marker_path, limit=LIMIT)
            if not isinstance(marker, dict) or marker.get("revoked") is not True:
                raise ValueError()
        except RECORD_ERRORS:
            raise LocalError("Local creator revocation read failed; inspect app/runtime compatibility. No request published by this invocation.") from None
        successor = marker.get("successor")
        if successor is None:
            return chain, True
        try:
            following = Path(successor)
            valid = (isinstance(successor, str) and following.is_absolute() and following.resolve(strict=True) == following
                     and following.parent == channel.parent and following.name.startswith("session-")
                     and following not in chain and len(chain) < MAX_ORIGINS)
        except (OSError, ValueError, RuntimeError, TypeError):
            valid = False
        if not valid:
            raise LocalError("Invalid fresh creator capability link; use manual Create. No request published by this invocation.")
        chain.append(following)


def request(value, request_id, wait=15, observe=False):
    try:
        validate(value)
    except UnicodeError:
        raise LocalError("Local input validation failed: text must be valid UTF-8") from None
    except ValueError as error:
        raise LocalError("Local input validation failed: " + str(error)) from None
    if value.get("slug") is None:
        value = {key: field for key, field in value.items() if key != "slug"}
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
    chain, revoked = origins(channel, records)
    existing = [origin for origin in chain if (origin / f"create-request-{request_id}.json").exists()]
    if existing:
        channel = existing[0]
    elif observe:
        return {"status": "not-found", "requestId": request_id, "message": "No request with this ID in this conversation's creator origins; nothing was submitted. Check the ID, or the session that originally sent it."}
    elif revoked:
        return {"status": "unavailable", "requestId": request_id, "message": UNAVAILABLE}
    else:
        channel = chain[-1]
        try:
            fresh = records.read_record(channel / "create-context.json", limit=LIMIT)
        except RECORD_ERRORS:
            raise LocalError("Local creator channel context read failed; inspect private records and app/runtime compatibility, not caller JSON") from None
        if not isinstance(fresh, dict) or fresh.get("taskCreateSession") != 1:
            raise LocalError("Unsupported creator capability; upgrade app/runtime together or use manual Create")
        if "slug" in value and fresh.get("slugHint") != 1:
            raise LocalError("Creator slug hints unavailable; upgrade app/runtime together or omit slug. Nothing was submitted.")
    payload = {"version": 1, "id": request_id, "input": value}
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    if len(encoded) > LIMIT:
        raise LocalError("Local input validation failed: Creation request exceeds 32768 UTF-8 bytes")
    path = channel / f"create-request-{request_id}.json"
    if observe:
        try:
            if records.read_record(path, limit=LIMIT) != payload:
                raise LocalError("Retained request differs from this input; reconcile with the exact original input. Nothing was submitted.")
        except LocalError:
            raise
        except RECORD_ERRORS:
            raise LocalError("Local creator request read failed; nothing was submitted. " + RECONCILE) from None
        wait = 0
    try:
        if not path.exists():
            with os.scandir(channel) as entries:
                count = sum(1 for entry in entries if entry.name.startswith("create-request-"))
            if count >= 64:
                raise LocalError("Creator request capacity exhausted (64 per origin); inspect retained sessions and use manual Create")
    except OSError:
        raise LocalError("Local creator channel request inspection failed; inspect channel availability and retained requests") from None
    try:
        if not observe:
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
            message = "Request retained, not proof of startup. Reconcile this exact request ID; inspect its creator session before any new request. Manual recovery: New AI Session → Create task."
            if (channel / "create-revoked.json").exists():
                message = ("Request retained in a revoked origin (conversation identity changed); no outcome yet. Startup is "
                           "unconfirmed, not refused. Observe with --observe and this exact ID; do not resubmit it from another "
                           "conversation.")
            return {"status": "unknown", "requestId": request_id, "message": message}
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
    parser.add_argument("--observe", action="store_true", help="Read the exact retained request's outcome only (requires --request-id and the original input); never submits")
    args = parser.parse_args()
    if args.observe and not args.request_id:
        parser.error("--observe requires --request-id")
    request_id = args.request_id or uuid.uuid4().hex
    try:
        value = read_input(args.input)
        result = request(value, request_id, observe=args.observe)
        print(json.dumps(result))
        return 1 if result.get("status") in {"rejected", "unavailable", "not-found"} else 0
    except LocalError as error:
        print(json.dumps({"status": "rejected", "requestId": request_id, "message": str(error)}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
