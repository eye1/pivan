#!/usr/bin/env python3
"""List the live Pivan GUI model catalog as JSON. No model or task is started.

Output: `models` is an ordered list of refs (provider/id). `thinkingLevels` maps
each ref that reports levels to its list; it is {} when no model does. Use a ref
with task-start --model; for task-create-session overrides, split it into provider
and id by the longest known provider prefix (provider ids may contain "/"). Warnings describe partial catalog results.
Failures exit 1 with status unavailable, rejected or unknown.
"""
import argparse
import json
import sys

from model_discovery import discover, failure


def compact(result):
    if result["status"] != "ok":
        return result
    return {
        "status": "ok",
        "models": [model["ref"] for model in result["models"]],
        "thinkingLevels": {model["ref"]: model["thinkingLevels"] for model in result["models"] if model["thinkingLevels"]},
        "warnings": result["warnings"],
    }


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
