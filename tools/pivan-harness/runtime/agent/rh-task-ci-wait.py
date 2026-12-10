#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import math
import os
import re
import signal
import subprocess
import sys
import tempfile
import time

import required_hosted_checks
import repo_ci_expectations


class ProviderError(RuntimeError):
    pass


class BudgetExpired(ProviderError):
    pass


class ChangedTarget(RuntimeError):
    pass


class Cancelled(BaseException):
    pass


CANCELLATION_INTERVAL_SECONDS = 0.1


class Cancellation:
    def __init__(self):
        self.requested = False

    def request(self, _signum, _frame):
        self.requested = True

    def check(self):
        if self.requested:
            raise Cancelled()

    def pause(self, seconds):
        deadline = time.monotonic() + seconds
        while True:
            self.check()
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return
            time.sleep(min(CANCELLATION_INTERVAL_SECONDS, remaining))


class Provider:
    def __init__(self, deadline, clock=time.monotonic, *, cancellation=None):
        self.deadline, self.clock, self.error = deadline, clock, None
        self.cancellation = cancellation if cancellation is not None else Cancellation()

    def wait_for_process(self, process, deadline, timeout):
        while True:
            self.cancellation.check()
            remaining = deadline - self.clock()
            if remaining <= 0:
                raise subprocess.TimeoutExpired(process.args, timeout)
            try:
                process.wait(timeout=min(CANCELLATION_INTERVAL_SECONDS, remaining))
            except subprocess.TimeoutExpired:
                continue
            self.cancellation.check()
            return

    def query(self, args):
        self.cancellation.check()
        started = self.clock()
        remaining = self.deadline - started
        if remaining <= 0:
            self.error = BudgetExpired("observation budget exhausted")
            raise self.error
        env = {key: value for key, value in os.environ.items()
               if not key.startswith("GIT_") and key not in {"GH_REPO", "GH_HOST"}}
        env["GIT_TERMINAL_PROMPT"] = "0"
        timeout = min(30, remaining)
        process = None
        try:
            with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
                process = subprocess.Popen(["gh", *args], env=env, stdout=out, stderr=err,
                                           start_new_session=True)
                self.wait_for_process(process, started + timeout, timeout)
                if out.tell() > 4 * 1024 * 1024 or err.tell() > 65536:
                    raise ProviderError("provider response exceeds observation bound")
                out.seek(0)
                err.seek(0)
                if process.returncode:
                    raise ProviderError("provider/auth/network refusal: " + err.read(1500).decode(errors="replace").strip())
                return json.load(out)
        except (OSError, ValueError, subprocess.TimeoutExpired, ProviderError) as exc:
            detail = str(exc)[:1600]
            if isinstance(exc, subprocess.TimeoutExpired) and remaining <= 30:
                self.error = BudgetExpired("observation budget exhausted: " + detail)
            else:
                self.error = ProviderError(detail)
            raise self.error from exc
        finally:
            if process is not None and process.poll() is None:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.wait()
            self.cancellation.check()


def identity(query, repository, number, head, base):
    pr = query(["pr", "view", str(number), "--repo", repository, "--json",
                "number,url,state,headRefOid,headRefName,baseRefName"])
    if (not isinstance(pr, dict) or pr.get("number") != number
            or str(pr.get("url", "")).lower() != f"https://github.com/{repository.lower()}/pull/{number}"):
        raise ProviderError("provider PR identity unavailable/mismatched")
    if pr.get("headRefOid") != head or pr.get("baseRefName") != base:
        raise ChangedTarget("PR head/base changed; revalidate the exact target, never silently rebind")
    if pr.get("state") != "OPEN" or not pr.get("headRefName"):
        raise ProviderError("PR is not open or branch identity is unavailable; reconcile provider delivery state")
    return pr


def wait(repository, number, head, base, *, max_seconds=300, interval=30,
         clock=time.monotonic, pause=time.sleep, provider_factory=Provider, progress=None, setup=None):
    start = clock()
    deadline = start + max_seconds
    reserve = min(15, max_seconds / 5)
    final_at = deadline - reserve
    result = {"repository": repository, "pr": number, "head": head, "base": base,
              "maxSeconds": max_seconds, "observations": 0, "finalObservation": False}
    evidence = None
    binding = None
    transitions = []
    try:
        while True:
            final = clock() >= final_at
            provider = provider_factory(deadline if final else final_at, clock)
            observed = evaluation_error = None
            try:
                pr = identity(provider.query, repository, number, head, base)
                if setup is not None:
                    setup.recheck()
                observed = required_hosted_checks.evaluate(provider.query, repository, pr,
                                                           setup.record if setup is not None else None)
                evidence = observed
                evaluation_error = provider.error
                identity(provider.query, repository, number, head, base)
                if setup is not None:
                    setup.recheck()
            except BudgetExpired as exc:
                if evidence and evidence["state"] == "failed":
                    raise
                if final:
                    last_complete = result.get("checks")
                    budget_only = (isinstance(evaluation_error, BudgetExpired) or (
                        evaluation_error is None and (observed is None or "observationError" not in observed)
                    ))
                    if not (budget_only and last_complete and last_complete["state"] == "pending"):
                        raise
                    evidence = last_complete
                    result.update(outcome="pending-timeout",
                                  reason="The final observation ran out of time after pending CI. Run the same wait again if jobs are progressing; diagnose stalls.",
                                  incompleteObservation=str(evaluation_error or exc))
                    break
                result["incompleteObservation"] = str(exc)
                pause(max(0, final_at - clock()))
                continue
            result["observations"] += 1
            result["finalObservation"] = final
            result["checks"] = observed
            state = observed["state"]
            if provider.error and state != "failed":
                result.update(outcome="provider-error", reason=str(provider.error))
                break
            rebindable = state in {"pending", "success"} or observed.get("reobserveEligible")
            if binding is not None and rebindable and observed.get("identityBinding") != binding:
                result.update(outcome="unknown-scope", reason="required check identity changed or could not be rebound after result transition")
                break
            if observed.get("reobserveEligible"):
                binding = observed["identityBinding"]
                if observed.get("resultTransitionsTruncated"):
                    result["transitionHistoryTruncated"] = True
                if len(transitions) < 8:
                    transitions.append(observed["resultTransitions"])
                else:
                    result["transitionHistoryTruncated"] = True
            if progress:
                progress(f"CI {state}; elapsed={clock() - start:.1f}s; {observed['reason']}"[:1200])
            if state == "failed":
                result.update(outcome="failed", reason=observed["reason"])
                break
            if state == "success":
                result.update(outcome="ready", reason=observed["reason"])
                break
            if state == "unknown":
                if not observed.get("reobserveEligible"):
                    result.update(outcome="unknown-scope", reason=observed["reason"])
                    break
                if final:
                    result.update(outcome="reobserve-eligible",
                                  reason="Verified required check identity, but its result was still transitioning "
                                         "at the final observation. Not success. Run the same wait again; "
                                         "diagnose if this repeats.")
                    break
            if final:
                result.update(outcome="pending-timeout", reason="Required CI remains pending. Another bounded invocation is useful if jobs are progressing; diagnose stalls rather than blindly looping. No delegation or lifecycle effect.")
                break
            pause(max(0, min(interval, final_at - clock())))
    except ChangedTarget as exc:
        result.update(outcome="changed-target", reason=str(exc))
    except ProviderError as exc:
        result.update(outcome="failed" if evidence and evidence["state"] == "failed" else "provider-error",
                      reason=str(exc), incompleteObservation=True)
    except RuntimeError as exc:
        result.update(outcome="failed" if evidence and evidence["state"] == "failed" else "unknown-scope",
                      reason=str(exc), incompleteObservation=True)
    except (Cancelled, KeyboardInterrupt):
        result.update(outcome="cancelled", reason="Observation cancelled; no merge, handoff or lifecycle effect")
    if transitions:
        result["resultTransitionHistory"] = transitions
    if evidence:
        result["checks"] = evidence
    result["elapsedSeconds"] = round(clock() - start, 3)
    return result


def positive(value):
    number = float(value)
    if not math.isfinite(number) or not 0 < number <= 3600:
        raise argparse.ArgumentTypeError("finite seconds in (0, 3600] required")
    return number


def main(argv=None):
    parser = argparse.ArgumentParser(
        prog="pivan-harness task-ci-wait", allow_abbrev=False,
        formatter_class=argparse.RawDescriptionHelpFormatter,
        description="Watch the required hosted CI checks of one exact PR head for a bounded time.\n"
                    "Observation only: it never merges, reruns or changes anything.\n\n"
                    "  pivan-harness task-ci-wait --repository eye1/pivan --pr 123 \\\n"
                    "      --head <full-sha> --base main\n\n"
                    "Prints progress on stderr and a JSON outcome on stdout:\n"
                    "  ready 0 | failed 1 | pending-timeout or reobserve-eligible 2 (call again with the\n"
                    "  same arguments) | changed-target 3 (PR head/base moved) | unknown-scope 4 |\n"
                    "  provider-error or setup-unavailable 5")
    parser.add_argument("--repository", required=True, help="GitHub owner/name, e.g. eye1/pivan")
    parser.add_argument("--pr", type=int, help="PR number")
    parser.add_argument("--head", help="exact expected PR head SHA (full)")
    parser.add_argument("--task", help="Absolute task in the admitted primary workspace (otherwise PIVAN_TASK_PATH)")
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
            return 5
        except (Cancelled, KeyboardInterrupt):
            print(json.dumps({"outcome": "cancelled", "persisted": False}))
            return 130
        finally:
            for sig, handler in old.items():
                signal.signal(sig, handler)
    try:
        setup = repo_ci_expectations.load(args.task, args.repository, args.base)
    except RuntimeError as exc:
        print(json.dumps({"outcome": "unknown-scope", "reason": str(exc)}, sort_keys=True))
        return 4
    old = {sig: signal.signal(sig, cancellation.request) for sig in (signal.SIGINT, signal.SIGTERM)}
    try:
        result = wait(args.repository, args.pr, args.head, args.base, max_seconds=args.max_seconds,
                      interval=args.interval_seconds, pause=cancellation.pause,
                      provider_factory=lambda deadline, clock: Provider(deadline, clock, cancellation=cancellation),
                      progress=lambda line: print(line, file=sys.stderr, flush=True), setup=setup)
    finally:
        for sig, handler in old.items():
            signal.signal(sig, handler)
    print(json.dumps(result, sort_keys=True), flush=True)
    return {"ready": 0, "failed": 1, "pending-timeout": 2, "reobserve-eligible": 2,
            "changed-target": 3, "unknown-scope": 4, "provider-error": 5, "cancelled": 130}[result["outcome"]]


if __name__ == "__main__":
    sys.exit(main())
