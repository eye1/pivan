#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import math
import re
import signal
import sys
import time

from caller_paths import resolve_arg
from ci_wait import wait
from ci_wait_cancellation import Cancellation
from ci_wait_policy import Cancelled
from ci_wait_provider import Provider
import repo_ci_expectations


def positive(value):
    number = float(value)
    if not math.isfinite(number) or not 0 < number <= 3600:
        raise argparse.ArgumentTypeError("finite seconds in (0, 3600] required")
    return number


def exit_code(outcome):
    return {"ready": 0, "failed": 1, "pending-timeout": 2, "reobserve-eligible": 2,
            "changed-target": 3, "unknown-scope": 4, "provider-error": 5,
            "setup-unavailable": 5, "cancelled": 130}[outcome]


def progress(state, elapsed, reason, hint=None):
    suffix = f"; {hint['message']}" if hint else ""
    line = f"CI {state}; elapsed={elapsed:.1f}s; {reason}"
    print(line[:1200 - len(suffix)] + suffix, file=sys.stderr, flush=True)


def main(argv=None):
    parser = argparse.ArgumentParser(
        prog="pivan-harness task-ci-wait", allow_abbrev=False,
        formatter_class=argparse.RawDescriptionHelpFormatter,
        description="Watch the required hosted CI checks of one exact PR head for a bounded time.\n"
                    "Never merges, reruns or changes task state.\n\n"
                    "  pivan-harness task-ci-wait --repository eye1/pivan --pr 123 \\\n"
                    "      --head <full-sha> --base main\n\n"
                    "Prints progress on stderr and a JSON outcome on stdout:\n"
                    "  ready 0 | failed 1 | pending-timeout or reobserve-eligible 2 (call again with the\n"
                    "  same arguments) | changed-target 3 (PR head/base moved) | unknown-scope 4 |\n"
                    "  provider-error or setup-unavailable 5\n\n"
                    "A missing GitHub Actions check may show a failed workflow with no jobs on the same head.\n"
                    "This hint (missingCheckWorkflowHint in JSON) does not change the result or end the wait early.\n\n"
                    "On failure, the JSON failure block lists failed jobs and bounded annotations.\n"
                    "For completed attempts it gives a saved failed-step log path or a reason\n"
                    "the log was unavailable. Details use the original budget and do not change the exit code.")
    parser.add_argument("--repository", required=True, help="GitHub owner/name, e.g. eye1/pivan")
    parser.add_argument("--pr", type=int, help="PR number")
    parser.add_argument("--head", help="exact expected PR head SHA (full)")
    parser.add_argument("--task", type=lambda value: str(resolve_arg(value)), help="Absolute task in the admitted primary workspace (otherwise PIVAN_TASK_PATH)")
    parser.add_argument("--discover-setup", action="store_true", help="Explicit initial acquisition/operator-requested refresh: print a candidate only, never infer CI=no")
    parser.add_argument("--base", required=True, help="PR base branch, e.g. main")
    parser.add_argument("--max-seconds", type=positive, default=300, help="observation budget in seconds (default: 300)")
    parser.add_argument("--interval-seconds", type=positive, default=30, help="poll interval in seconds (default: 30)")
    args = parser.parse_args(argv)
    if (not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", args.repository)
            or (not args.discover_setup and (not args.pr or args.pr <= 0 or not re.fullmatch(r"[0-9a-f]{40}", args.head or "")))
            or not args.base or args.base.startswith("-") or any(c.isspace() for c in args.base)):
        parser.error("exact repository, positive PR, full lowercase head and base branch required")
    cancellation = Cancellation()
    if args.discover_setup:
        if args.pr is not None or args.head is not None or args.task is not None:
            parser.error("setup discovery accepts repository/base and budget only, not PR/head/task")
        old = {sig: signal.signal(sig, cancellation.request) for sig in (signal.SIGINT, signal.SIGTERM)}
        try:
            provider = Provider(time.monotonic() + args.max_seconds, cancellation=cancellation)
            print(json.dumps({"schemaVersion": 2,
                              "candidate": repo_ci_expectations.discover(provider.query, args.repository, args.base),
                              "persisted": False}, sort_keys=True))
            return 0
        except RuntimeError as exc:
            print(json.dumps({"outcome": "setup-unavailable", "reason": str(exc), "persisted": False}, sort_keys=True))
            return exit_code("setup-unavailable")
        except (Cancelled, KeyboardInterrupt):
            print(json.dumps({"outcome": "cancelled", "persisted": False}))
            return exit_code("cancelled")
        finally:
            for sig, handler in old.items():
                signal.signal(sig, handler)
    try:
        setup = repo_ci_expectations.load(args.task, args.repository, args.base)
    except RuntimeError as exc:
        print(json.dumps({"outcome": "unknown-scope", "reason": str(exc)}, sort_keys=True))
        return exit_code("unknown-scope")
    old = {sig: signal.signal(sig, cancellation.request) for sig in (signal.SIGINT, signal.SIGTERM)}
    setup.deadline = time.monotonic() + args.max_seconds
    try:
        result = wait(args.repository, args.pr, args.head, args.base, max_seconds=args.max_seconds,
                      interval=args.interval_seconds, clock=time.monotonic, pause=cancellation.pause,
                      provider_factory=lambda deadline, clock: Provider(deadline, clock, cancellation=cancellation),
                      progress=progress, setup=setup)
    finally:
        for sig, handler in old.items():
            signal.signal(sig, handler)
    print(json.dumps(result, sort_keys=True), flush=True)
    return exit_code(result["outcome"])


if __name__ == "__main__":
    sys.exit(main())
