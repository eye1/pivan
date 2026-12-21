#!/usr/bin/env python3
"""Request a background guided Create session from a live Pivan GUI session.

Pass JSON via --input FILE or --input - (stdin): epicId, detailed idea,
optional slug, taskType (general), frictionLookbackSessions, planningOverrides,
autostartImplementation (false), implementationOverrides and optional brief
(one short Cockpit outcome sentence, not creator context; maximum 320 UTF-8 bytes).
Pass a proposed slug to name the tab from launch (1–64 lowercase letters or digits, optional single
hyphens between words); guided Create can refine it. Overrides use
{model: "provider/id", thinkingLevel} or {model: {provider, id}, thinkingLevel};
string refs must match the live catalog. Implementation overrides require explicit
autostart true. No ticket is published.

--questionnaire prints launch questions; repeat --omit for stated choices (empty
stdout if all omitted). Start implementation: Don't start -> autostartImplementation
false, no implementation override; App default or a ref -> true (ref becomes
implementationOverrides.model). App default planning omits planningOverrides.model.
If a ref from Other is rejected, ask for a listed ref instead of guessing.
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

from model_discovery import discover
from caller_paths import resolve_arg
from task_create_input import LIMIT, LocalError, decode_input
from task_create_questionnaire import CHOICES, IMPLEMENTATION_MODEL, PLANNING_MODEL, build_questionnaire
from task_create_session import request


def read_input(source):
    where = "stdin" if source == "-" else resolve_arg(source)
    try:
        if source == "-":
            raw = sys.stdin.buffer.read(LIMIT + 1)
        else:
            with open(where, "rb") as stream:
                raw = stream.read(LIMIT + 1)
    except (OSError, ValueError):
        raise LocalError(f"Local input read failed for {where}; check the input file or stdin and read permissions. No request published by this invocation.") from None
    return decode_input(raw)


def print_questionnaire(omitted):
    models = []
    if not {PLANNING_MODEL, IMPLEMENTATION_MODEL}.issubset(omitted):
        catalog = discover(recent_task_models=True)
        if catalog["status"] == "ok":
            models = catalog["models"]
            diagnostics = catalog["warnings"]
        else:
            diagnostics = [catalog["message"]]
        if diagnostics:
            print(" ".join(" ".join(diagnostics).split()), file=sys.stderr)
    block = build_questionnaire(models, omitted)
    if block is None:
        print("No launch questions remain.", file=sys.stderr)
    else:
        print(json.dumps(block, indent=2))
    return 0


def main():
    parser = argparse.ArgumentParser(prog="pivan-harness task-create-session", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--input", help="UTF-8 JSON file, or - for stdin; never interpolate rough idea as shell code")
    mode.add_argument("--questionnaire", action="store_true", help="Print a pivan-questionnaire object for the unstated launch choices")
    parser.add_argument("--omit", action="append", choices=CHOICES, default=[], help="Omit an already stated choice (repeatable; requires --questionnaire)")
    parser.add_argument("--no-subscribe", action="store_true", help="Do not watch the delegated creator’s eventual task; use the same choice when reconciling")
    parser.add_argument("--request-id", default=None, help="32 lowercase hex characters; reuse exact ID and input only for reconciliation")
    parser.add_argument("--observe", action="store_true", help="Read the exact retained request's outcome only (requires --request-id and the original input); never submits")
    args = parser.parse_args()
    if args.questionnaire:
        if args.request_id is not None or args.observe or args.no_subscribe:
            parser.error("--questionnaire cannot be combined with --request-id, --observe or --no-subscribe")
        return print_questionnaire(set(args.omit))
    if args.omit:
        parser.error("--omit requires --questionnaire")
    if args.observe and not args.request_id:
        parser.error("--observe requires --request-id")
    request_id = args.request_id or uuid.uuid4().hex
    try:
        value = read_input(args.input)
        options = {"no_subscribe": True} if args.no_subscribe else {}
        result = request(value, request_id, observe=args.observe, **options)
        print(json.dumps(result))
        return 1 if result.get("status") in {"rejected", "unavailable", "not-found"} else 0
    except LocalError as error:
        print(json.dumps({"status": "rejected", "requestId": request_id, "message": str(error)}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
