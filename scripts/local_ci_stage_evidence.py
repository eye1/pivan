#!/usr/bin/env python3
"""Bounded same-task/checkout evidence. Never native check/recovery authority."""
from __future__ import annotations

import argparse
import fcntl
import hashlib
import hmac
import json
import os
from pathlib import Path
import signal
import selectors
import stat
import subprocess
import sys
import time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.local_ci_inputs import UnprovenInput, digest, git, source_snapshot
from scripts.local_ci_runtime_inputs import BUILD_STAGE, KNIP_STAGE, LINT_STAGE, artifact_identity, runtime_identity
from scripts.local_full_ci_applicability import FINAL_STAGES

SCHEMA = 1
REUSABLE = BUILD_STAGE
RECORDS = {BUILD_STAGE: "success", KNIP_STAGE: "knip-success", LINT_STAGE: "lint-success"}
MAX_JSON = 1024 * 1024
MAX_LOG = 32 * 1024 * 1024


def regular(path: Path, maximum: int) -> bytes:
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        metadata = os.fstat(descriptor)
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_size > maximum or metadata.st_uid != os.geteuid():
            raise ValueError("untrusted evidence file")
        with os.fdopen(descriptor, "rb", closefd=False) as stream:
            data = stream.read(maximum + 1)
        if len(data) > maximum:
            raise ValueError("evidence grew beyond limit")
        return data
    finally:
        os.close(descriptor)


def private_directory(path: Path) -> None:
    path.mkdir(mode=0o700, exist_ok=True)
    metadata = path.lstat()
    if not stat.S_ISDIR(metadata.st_mode) or metadata.st_uid != os.geteuid() or metadata.st_mode & 0o077:
        raise ValueError("evidence directory must be private and owned")


def atomic(path: Path, data: bytes) -> None:
    temporary = path.with_name(path.name + ".new")
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(descriptor, "wb", closefd=False) as stream:
            stream.write(data)
            stream.flush()
            os.fsync(descriptor)
        os.replace(temporary, path)
    finally:
        os.close(descriptor)
        temporary.unlink(missing_ok=True)


def key_at(directory: Path) -> bytes:
    value = regular(directory / "key", 32)
    if len(value) != 32:
        raise ValueError("invalid evidence signing key")
    return value


def publish(path: Path, payload: dict) -> None:
    body = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    envelope = {"body": payload, "signature": hmac.new(key_at(path.parent), body, hashlib.sha256).hexdigest()}
    atomic(path, json.dumps(envelope, sort_keys=True).encode())


def load(path: Path) -> dict:
    envelope = json.loads(regular(path, MAX_JSON))
    body = json.dumps(envelope["body"], sort_keys=True, separators=(",", ":")).encode()
    signature = hmac.new(key_at(path.parent), body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(signature, envelope["signature"]):
        raise ValueError("evidence signature mismatch")
    payload = envelope["body"]
    if not isinstance(payload, dict) or type(payload.get("schema")) is not int or payload["schema"] != SCHEMA:
        raise ValueError("incompatible evidence schema")
    return payload


def context(path: Path) -> dict:
    private_directory(path.parent)
    value = load(path)
    if path.name != "current.json" or value["root"] != str(ROOT) or value["owner"] != os.geteuid():
        raise ValueError("foreign evidence context")
    os.kill(value["coordinator"], 0)
    return value


def observed_inputs() -> tuple[str, str, str]:
    source = source_snapshot(ROOT)
    lint = source_snapshot(ROOT, lint=True)
    runtime = runtime_identity(ROOT)
    return (digest((source.content, runtime.content)),
            digest((source.observation, runtime.observation)),
            digest((lint.content, runtime.content)))


def invalidate(directory: Path, stage: str) -> None:
    publish(directory / (RECORDS[stage] + ".json"), {"schema": SCHEMA, "outcome": "unsatisfied"})


def choose_reuse(path: Path, value: dict) -> int:
    stage = value["stages"][-1]
    name = stage["name"]
    if name not in RECORDS or stage["outcome"] != "running" or not value.get("final", True):
        raise ValueError("reuse requested outside an eligible final stage")
    started = time.monotonic()
    reason = "missing evidence"
    record = path.parent / (RECORDS[name] + ".json")
    try:
        if value.get("sourceUnproven"):
            raise UnprovenInput("source snapshot unsupported; all stages execute")
        # Share the runtime/full-source observation, not a scope classification.
        # Only ESLint excludes Rust bodies: Vite can import those as raw assets.
        # All hits remain provisional until the last eligible stage seals it.
        if "inputSnapshot" not in value:
            value["inputSnapshot"] = observed_inputs()
        identity, observation, lint_identity = value["inputSnapshot"]
        if name == LINT_STAGE:
            identity = lint_identity
        stage.update(input=identity, observation=observation)
        previous = value.get("priorRecords", {}).get(name) or load(record)
        log_hash = hashlib.sha256(regular(record.with_suffix(".log"), MAX_LOG)).hexdigest()
        if value["forceFresh"]:
            reason = "forced fresh"
        elif previous.get("namespace") != value["namespace"] or previous.get("stage") != name:
            reason = "foreign evidence"
        elif previous.get("input") != identity:
            reason = "input changed"
        elif previous.get("outcome") != "passed" or previous.get("logHash") != log_hash:
            reason = "incomplete retained evidence"
        elif previous.get("artifact") != artifact_identity(ROOT, name):
            reason = "missing or changed artifact"
        else:
            stage.update(disposition="reused", origin=previous["origin"],
                         originGitDirty=previous.get("gitDirty", True),
                         historicalSeconds=previous["seconds"], previous=previous)
            reason = "verified input-equivalent success"
    except UnprovenInput as error:
        reason = "unproven input/artifact: " + str(error)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        reason = "missing, corrupt or incompatible evidence"
    stage["reason"] = reason
    stage["verificationSeconds"] = time.monotonic() - started
    # A provisional hit also invalidates the old slot until current verification
    # completes. Failure/interruption cannot expose an older green on resume.
    invalidate(path.parent, name)
    publish(path, value)
    if stage["disposition"] == "reused":
        print(f"Local CI evidence: {name}: reused; original={stage['origin']}; verification={stage['verificationSeconds']:.3f}s", flush=True)
        return 0
    print(f"Local CI evidence: {name}: execute; {reason}", flush=True)
    return 10


def event(path: Path, action: str, arguments: list[str]) -> int:
    value = context(path)
    value.setdefault("childGroup", os.getpgrp())
    if action == "configure":
        decision = json.loads(regular(Path(arguments[0]), MAX_JSON))
        if value["final"]:
            profile = decision["profile"]
            if decision["tier"] != "final" or decision["stages"] != list(FINAL_STAGES[profile]):
                raise ValueError("required-stage decision mismatch")
            if type(decision.get("applicable")) is not bool:
                raise ValueError("invalid applicability decision")
            value.update(profile=profile, required=list(FINAL_STAGES[profile]), applicable=decision["applicable"])
    elif action == "begin":
        value["stages"].append({"name": arguments[0], "disposition": "executed",
                                "outcome": "running", "started": time.monotonic()})
    elif action == "finish":
        if value["stages"] and value["stages"][-1]["outcome"] == "running":
            stage = value["stages"][-1]
            status = int(arguments[0])
            stage.update(status=status, outcome="passed" if status == 0 else "unsatisfied",
                         seconds=time.monotonic() - stage["started"])
            if stage["name"] in RECORDS and status == 0 and stage.get("input"):
                eligible = [name for name in value.get("required", [stage["name"]]) if name in RECORDS]
                if stage["name"] == eligible[-1]:
                    started = time.monotonic()
                    identity, observation, lint_identity = observed_inputs()
                    if stage["name"] == LINT_STAGE:
                        identity = lint_identity
                    if identity != stage["input"] or observation != stage["observation"]:
                        raise UnprovenInput("stage inputs changed during verification/execution")
                    stage["verificationSeconds"] += time.monotonic() - started
                    value["inputVerified"] = True
                stage["artifact"] = artifact_identity(ROOT, stage["name"])
                stage["seconds"] = time.monotonic() - stage["started"]
    elif action == "reuse":
        return choose_reuse(path, value)
    else:
        raise ValueError("unknown evidence event")
    publish(path, value)
    return 0


def settle(directory: Path, value: dict, status: int, retained: int, started: float) -> int:
    selected = [stage for stage in value["stages"] if stage["name"] in value["required"]]
    if value["final"] and not (value["profile"] is not None and
            [stage["name"] for stage in selected] == value["required"] and
            all(stage["outcome"] == "passed" and stage["status"] == 0 for stage in selected)):
        status = status or 1
    if any(stage.get("input") for stage in selected) and not value.get("inputVerified"):
        status = status or 1
    # Verify every retained original before publishing any new success.
    for stage in selected:
        if stage.get("previous"):
            log = regular(directory / (RECORDS[stage["name"]] + ".log"), MAX_LOG)
            if hashlib.sha256(log).hexdigest() != stage["previous"]["logHash"]:
                status = status or 1
    outcome = "passed" if status == 0 else "unsatisfied"
    if status == 0 and value["final"] and not value.get("applicable", True):
        outcome = "not-applicable"
    value.update(outcome=outcome, status=status,
                 elapsedSeconds=time.monotonic() - started, retainedCompleteLog=retained <= MAX_LOG)
    if status:
        for name in RECORDS:
            invalidate(directory, name)
    elif value["final"]:
        for stage in selected:
            if stage["name"] not in RECORDS or not stage.get("input"):
                continue
            record = directory / (RECORDS[stage["name"]] + ".json")
            if stage.get("previous"):
                publish(record, stage["previous"])
            elif retained <= MAX_LOG:
                log = regular(directory / "last.log", MAX_LOG)
                atomic(record.with_suffix(".log"), log)
                publish(record, {"schema": SCHEMA, "namespace": value["namespace"], "stage": stage["name"],
                    "outcome": "passed", "input": stage["input"], "origin": value["head"],
                    "gitDirty": value["gitDirty"],
                    "seconds": stage["seconds"], "artifact": stage["artifact"],
                    "logHash": hashlib.sha256(log).hexdigest()})
    # Publish completion last: an interrupted/failed record publication leaves
    # the current generation incomplete, never an apparent completed success.
    publish(directory / "last.json", value)
    print(f"Local CI manifest: {directory / 'last.json'}")
    if outcome == "not-applicable":
        print(f"Local CI evidence: profile not applicable ({value['profile']}); no stages reused")
    elif status == 0 and value["final"]:
        executed = sum(stage["disposition"] == "executed" for stage in selected)
        print(f"Local CI evidence: complete current profile ({value['profile']}); executed={executed} reused={len(selected)-executed}; elapsed={value['elapsedSeconds']:.3f}s")
        print(f"\n✅ Pivan final local CI profile passed ({value['profile']})")
    return status


def run(task: Path, scratch: Path, force_fresh: bool, argv: list[str], *, final: bool = True, python: str | None = None) -> int:
    task = task.resolve(strict=True)
    scratch = scratch.resolve(strict=True)
    expected = task.parents[2] / "tmp" / task.parent.name.split("-", 1)[0] / task.name.split("-", 1)[0]
    if scratch != expected or not (task / "checklist.md").is_file():
        raise ValueError("evidence requires canonical task scratch")
    git_dir = Path(os.fsdecode(git(ROOT, "rev-parse", "--absolute-git-dir")).strip()).resolve()
    # Fixed slots for this task/checkout path. Inode changes invalidate records
    # without accumulating another directory on each checkout recreation.
    slot = digest((str(task), str(ROOT)))
    namespace = digest((slot, str(git_dir), ROOT.stat().st_ino, ROOT.stat().st_dev))
    parent = scratch / "local-ci-stage-evidence"
    private_directory(parent)
    directory = parent / slot
    if not directory.exists() and len(list(parent.iterdir())) >= 4:
        raise ValueError("task evidence checkout limit reached; review retained evidence")
    private_directory(directory)
    lock = os.open(git_dir / "pivan-local-ci-evidence.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    child = None
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        # Known partial publications are never successes; after exclusive checkout
        # admission they can be discarded without inspecting another task's data.
        for name in ("key", "current.json", "last.json", "last.log", "success.json", "success.log",
                     "knip-success.json", "knip-success.log", "lint-success.json", "lint-success.log"):
            partial = directory / (name + ".new")
            if partial.exists():
                regular(partial, MAX_LOG)
                partial.unlink()
        try:
            key_at(directory)
        except (OSError, ValueError):
            atomic(directory / "key", os.urandom(32))
        try:
            before = source_snapshot(ROOT) if final else None
        except (OSError, UnprovenInput):
            before = None
        head = os.fsdecode(git(ROOT, "rev-parse", "HEAD")).strip()
        value = {"schema": SCHEMA, "namespace": namespace, "root": str(ROOT), "owner": os.geteuid(),
                 "coordinator": os.getpid(), "head": head, "forceFresh": force_fresh, "final": final,
                 "gitDirty": bool(git(ROOT, "status", "--porcelain", "--untracked-files=all").strip()),
                 "profile": None, "required": [], "stages": [], "started": time.time(),
                 "sourceUnproven": final and before is None, "priorRecords": {}}
        try:
            previous = load(directory / "last.json")
            completed = (previous.get("namespace") == namespace and
                         previous.get("outcome") == "passed" and previous.get("status") == 0)
        except (OSError, ValueError, KeyError, TypeError):
            completed = False
        # Fence the generation before inspecting/fencing individual slots.
        publish(directory / "last.json", dict(value, outcome="running"))
        for name, filename in RECORDS.items():
            if completed:
                try:
                    value["priorRecords"][name] = load(directory / (filename + ".json"))
                except (OSError, ValueError, KeyError, TypeError):
                    pass
            # Any new failed/incomplete invocation, including focused diagnosis,
            # makes older success unavailable. No command runs before this fence.
            invalidate(directory, name)
        path = directory / "current.json"
        publish(path, value)
        # Only the owned shell receives routing; it captures task identity then
        # scrubs it before every test/selection child. The outer shell scrub must
        # not lose the canonical task needed by targeted admission.
        environment = dict(os.environ, PIVAN_LOCAL_CI_EVIDENCE=str(path),
                           PIVAN_TASK_PATH=str(task), PIVAN_TASK_SCRATCH=str(scratch))
        if python:
            environment["PIVAN_HARNESS_PYTHON"] = python
        started = time.monotonic()
        # Replace the owned name; never truncate a retained hardlink elsewhere.
        atomic(directory / "last.log", b"")
        child = subprocess.Popen(argv, cwd=ROOT, env=environment, stdout=subprocess.PIPE,
                                 stderr=subprocess.STDOUT, start_new_session=True, pass_fds=(lock,))
        interrupted = []
        def forward(number, _frame):
            if not interrupted:
                interrupted.extend((number, time.monotonic() + 5))
            try:
                os.killpg(child.pid, number)
            except ProcessLookupError:
                pass
        for number in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
            signal.signal(number, forward)
        retained = 0
        descriptor = os.open(directory / "last.log", os.O_WRONLY | os.O_NOFOLLOW)
        with os.fdopen(descriptor, "wb") as output, selectors.DefaultSelector() as selector:
            selector.register(child.stdout, selectors.EVENT_READ)
            while selector.get_map():
                if interrupted and time.monotonic() >= interrupted[1]:
                    try:
                        os.killpg(child.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                    if time.monotonic() >= interrupted[1] + 1:
                        break
                for ready, _ in selector.select(0.25):
                    chunk = os.read(ready.fileobj.fileno(), 65536)
                    if not chunk:
                        selector.unregister(ready.fileobj)
                        continue
                    sys.stdout.buffer.write(chunk)
                    sys.stdout.buffer.flush()
                    if retained < MAX_LOG:
                        output.write(chunk[:MAX_LOG - retained])
                    retained += len(chunk)
        status = child.wait(timeout=10)
        status = 128 + interrupted[0] if interrupted else (status if status >= 0 else 128 - status)
        value = load(path)
        if final and ((before is not None and before != source_snapshot(ROOT)) or os.fsdecode(git(ROOT, "rev-parse", "HEAD")).strip() != head):
            print("Local CI evidence: source changed during invocation; final result unsatisfied", file=sys.stderr)
            status = status or 1
        if not final and status == 0:
            # Successful diagnostic feedback neither creates nor consumes final
            # proof; restore only the unchanged originals it provisionally fenced.
            for name, previous in value["priorRecords"].items():
                publish(directory / (RECORDS[name] + ".json"), previous)
        return settle(directory, value, status, retained, started)
    finally:
        if child is not None:
            if child.poll() is None:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                child.wait(timeout=10)
            child.stdout.close()
        os.close(lock)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    events = commands.add_parser("event")
    events.add_argument("context", type=Path)
    events.add_argument("event")
    events.add_argument("arguments", nargs="*")
    runner = commands.add_parser("run")
    runner.add_argument("--task", required=True, type=Path)
    runner.add_argument("--scratch", required=True, type=Path)
    runner.add_argument("--force-fresh", action="store_true")
    runner.add_argument("--iteration", action="store_true")
    runner.add_argument("--python")
    runner.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if args.action == "event":
        return event(args.context, args.event, args.arguments)
    argv = args.command[1:] if args.command[:1] == ["--"] else args.command
    if not argv:
        parser.error("run requires explicit command argv")
    return run(args.task, args.scratch, args.force_fresh, argv, final=not args.iteration, python=args.python)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, TypeError, UnprovenInput, subprocess.SubprocessError) as error:
        print(f"Local CI evidence unsatisfied: {error}", file=sys.stderr)
        sys.exit(2)
