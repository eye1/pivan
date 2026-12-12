#!/usr/bin/env python3
"""Request a background guided Create session from a live Pivan GUI session.

Input is a JSON object via --input FILE (or --input - for stdin): epicId, idea,
optional slug, taskType (general), frictionLookbackSessions, planningOverrides,
autostartImplementation (false), implementationOverrides. Pass a proposed slug to
name the tab from launch (1–64 lowercase letters or digits, optional single
hyphens between words); guided Create can refine it. Overrides use
{model: {provider, id}, thinkingLevel}; App defaults apply when omitted.
Implementation overrides require explicit autostart true. No ticket is published.
For epicId, use an existing epic ID (E0005) or exact folder name (E0005-pivan).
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
import json
import sys
import uuid

from task_create_input import LIMIT, LocalError, decode_input
from task_create_session import request


def read_input(source):
    try:
        if source == "-":
            raw = sys.stdin.buffer.read(LIMIT + 1)
        else:
            with open(source, "rb") as stream:
                raw = stream.read(LIMIT + 1)
    except (OSError, ValueError):
        raise LocalError("Local input read failed; check the input file or stdin and read permissions. No request published by this invocation.") from None
    return decode_input(raw)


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
