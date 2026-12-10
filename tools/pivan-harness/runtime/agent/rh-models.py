#!/usr/bin/env python3
"""List the live Pivan GUI model catalog as JSON. No model or task is started.

Output: `models` is an ordered list of refs (provider/id). `thinkingLevels` maps
each ref that reports levels to its list; it is {} when no model does. Use a ref
with task-start --model; for task-create-session overrides, split it into provider
and id by the longest known provider prefix (provider ids may contain "/"). Warnings describe partial catalog results.
Failures exit 1 with status unavailable, rejected or unknown.
"""
import argparse
import fcntl
import json
import os
from pathlib import Path
import runpy
import stat
import sys
import time
import uuid

REQUEST_LIMIT = 256
OUTCOME_LIMIT = 2 * 1024 * 1024
UPGRADE = "Model discovery requires a compatible live Pivan GUI session. Upgrade the app and runtime together if needed."
REVOKED = "Model discovery origin is no longer live. Run pivan-harness models from the current Pivan GUI session."
RETRY = "Model discovery outcome unconfirmed. Retry pivan-harness models; this command only reads the catalog."
RECORD_ERRORS = (OSError, ValueError, TypeError, RecursionError, RuntimeError)
MODEL_FIELDS = {"provider", "id", "ref", "reasoning", "thinkingLevels"}


def failure(status, message):
    return {"status": status, "message": message}


def valid_result(result):
    if not isinstance(result, dict):
        return False
    if result.get("status") in ("unavailable", "rejected"):
        return set(result) == {"status", "message"} and isinstance(result["message"], str)
    if set(result) != {"status", "models", "warnings"} or result["status"] != "ok":
        return False
    if not isinstance(result["warnings"], list) or not all(isinstance(s, str) for s in result["warnings"]):
        return False
    return isinstance(result["models"], list) and all(
        isinstance(model, dict) and set(model) == MODEL_FIELDS
        and all(isinstance(model[key], str) for key in ("provider", "id", "ref"))
        and model["ref"] == f'{model["provider"]}/{model["id"]}'
        and type(model["reasoning"]) is bool
        and isinstance(model["thinkingLevels"], list)
        and all(isinstance(level, str) for level in model["thinkingLevels"])
        for model in result["models"]
    )


def compact(result):
    if result["status"] != "ok":
        return result
    return {
        "status": "ok",
        "models": [model["ref"] for model in result["models"]],
        "thinkingLevels": {model["ref"]: model["thinkingLevels"] for model in result["models"] if model["thinkingLevels"]},
        "warnings": result["warnings"],
    }


def revoked(channel):
    return (channel / "create-revoked.json").exists() or (channel / "models-closed.json").exists()


def exchange(channel, records, wait):
    request = channel / "models-request.json"
    outcome = channel / "models-outcome.json"
    request_id = uuid.uuid4().hex
    if revoked(channel):
        return failure("rejected", REVOKED)
    try:
        for slot in (request, outcome):
            slot.unlink(missing_ok=True)
    except OSError:
        return failure("unavailable", UPGRADE)
    try:
        records.publish(request, {"version": 1, "id": request_id}, limit=REQUEST_LIMIT)
        deadline = time.monotonic() + wait
        while True:
            if revoked(channel):
                return failure("rejected", REVOKED)
            if outcome.exists():
                envelope = records.read_record(outcome, limit=OUTCOME_LIMIT)
                if not isinstance(envelope, dict) or set(envelope) != {"requestId", "result"}:
                    return failure("unknown", RETRY)
                if envelope["requestId"] == request_id:
                    result = envelope["result"]
                    return result if valid_result(result) else failure("unknown", RETRY)
            if time.monotonic() >= deadline:
                return failure("unknown", RETRY)
            time.sleep(0.1)
    except RECORD_ERRORS:
        return failure("unknown", RETRY)
    finally:
        for slot in (request, outcome):
            try:
                slot.unlink(missing_ok=True)
            except OSError:
                pass


def discover(wait=40):
    origin = os.environ.get("PIVAN_TASK_START_CHANNEL")
    if not origin:
        return failure("unavailable", UPGRADE)
    channel = Path(origin)
    try:
        if not channel.is_absolute() or channel.resolve(strict=True) != channel:
            return failure("unavailable", UPGRADE)
        creator = runpy.run_path(str(Path(__file__).with_name("rh-task-create-session.py")))
        records = creator["protocol"]()
        if records.read_record(channel / "models-context.json", limit=REQUEST_LIMIT) != {"models": 1}:
            return failure("unavailable", UPGRADE)
        origins, invalidated = creator["origins"](channel, records)
        if invalidated:
            return failure("rejected", REVOKED)
        channel = origins[-1]
        if (channel / "models-closed.json").exists():
            return failure("rejected", REVOKED)
        if records.read_record(channel / "models-context.json", limit=REQUEST_LIMIT) != {"models": 1}:
            return failure("unavailable", UPGRADE)
        fd = os.open(channel / "models-client.lock", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                return failure("unavailable", UPGRADE)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return failure("unavailable", "Model discovery is already in progress in this session. Try again after it completes.")
            return exchange(channel, records, wait)
        finally:
            os.close(fd)
    except RECORD_ERRORS:
        return failure("unavailable", UPGRADE)


def main(argv=None):
    args = sys.argv[1:] if argv is None else argv
    if args in (["--help"], ["-h"]):
        argparse.ArgumentParser(prog="pivan-harness models", description=__doc__).print_help()
        return 0
    result = failure("rejected", "pivan-harness models takes no arguments; see pivan-harness models --help.") if args else compact(discover())
    print(json.dumps(result, sort_keys=True))
    return 0 if result["status"] == "ok" else 1


if __name__ == "__main__":
    sys.exit(main())
