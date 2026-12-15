#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import sys

from task_reopen import run
from caller_paths import resolve_arg
from task_reopen_rules import Result


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise ValueError(message)


def emit(result, as_json):
    if as_json:
        print(json.dumps({"outcome": result.outcome, "effects": result.effects, "detail": result.detail,
                          "dryRun": result.dry_run, "chainApprovalUnaffected": result.successor}, ensure_ascii=False))
    else:
        print(f"RESULT: {result.outcome}" + (" (dry run)" if result.dry_run else ""))
        for effect, state in result.effects.items():
            print(f"{effect}: {state}")
        if result.detail:
            print(result.detail)
        if result.successor:
            print("Successor link and chain approval are unaffected.")
    return {"refused": 1, "partial": 2}.get(result.outcome, 0)


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    parser = Parser(prog="pivan-harness task-reopen", description="Reopen a Done task for follow-up without starting a worker.")
    parser.add_argument("task", type=resolve_arg, help="canonical task directory or checklist.md in the selected workspace")
    parser.add_argument("--reason", required=True, help="single-line reason for reopening")
    parser.add_argument("--item", required=True, action="append", help="single-line unchecked follow-up item; repeat as needed")
    parser.add_argument("--dry-run", action="store_true", help="report planned effects without writing")
    parser.add_argument("--json", action="store_true", help="emit a JSON result")
    result = Result(dry_run="--dry-run" in argv)
    try:
        args = parser.parse_args(argv)
        run(args.task, args.reason, args.item, result)
    except (OSError, ValueError) as error:
        result.detail = str(error)
    return emit(result, "--json" in argv)


if __name__ == "__main__":
    raise SystemExit(main())
