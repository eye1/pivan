"""Script-owned journal2 recording. A report is a declaration, never execution proof."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time
import uuid

from kanban_checkpoint_policy import status_of, validate_metadata
from task_scratch import no_symlink_components, task_scratch_path, task_workspace
from task_state_io import atomic_text, task_writer

KINDS = ("focused", "final-validation", "smoke")
# Known validation inputs, not a claim to discover every command's dependencies.
ENVIRONMENT_KEYS = ("NODE_ENV", "PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV", "RUSTFLAGS", "CARGO_ENCODED_RUSTFLAGS", "CC", "CXX", "SDKROOT")


def known_environment():
    return {key: os.environ[key] for key in ENVIRONMENT_KEYS if key in os.environ}


def sha(content):
    return hashlib.sha256(content).hexdigest()


def git(root, *args):
    environment = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    result = subprocess.run(["git", "-C", str(root), *args], env=environment,
                            capture_output=True, text=True, timeout=15, check=True)
    return result.stdout.strip()


def source(task, metadata, repository):
    if repository not in {r["name"] for r in metadata.get("repositories", [])}:
        raise ValueError("Repository is not registered to this task")
    alias = task_scratch_path(task) / "source-worktrees" / repository
    root = alias.resolve(strict=True)
    if Path(git(root, "rev-parse", "--show-toplevel")).resolve() != root:
        raise ValueError("Source alias must identify a repository root")
    if git(root, "status", "--porcelain", "--untracked-files=normal"):
        raise ValueError("Source is not clean; commit reviewed inputs before recording")
    return root, git(root, "rev-parse", "HEAD")


def safe_log(task, path):
    scratch = task_scratch_path(task).resolve(strict=True)
    path = Path(path)
    if not path.is_absolute() or ".." in path.parts or not path.is_relative_to(scratch):
        raise ValueError("Log must have an absolute task-scratch path without traversal")
    no_symlink_components(path, scratch)
    if not path.resolve(strict=True).is_relative_to(scratch) or not path.is_file():
        raise ValueError("Log must be a regular task-scratch file")
    return path


def metadata_for_write(task):
    task_workspace(task)
    binding = os.environ.get("PIVAN_TASK_PATH")
    if binding and Path(binding).resolve() != task:
        raise ValueError("Foreign task writer binding")
    path = task / "kanban.json"
    if path.is_symlink():
        raise ValueError("Redirected task metadata")
    encoded = path.read_bytes()
    if len(encoded) > 1024 * 1024:
        raise ValueError("Task metadata exceeds 1 MiB")
    metadata = json.loads(encoded)
    status = status_of((task / "checklist.md").read_text())
    validate_metadata(metadata, status)
    if metadata.get("schemaVersion") != 3:
        raise ValueError("Durable evidence requires coordinated schema-v3 source support; no live migration")
    scheduler = metadata.get("scheduler") or {}
    if status in ("✅ Done", "❌ Cancelled") or scheduler.get("runState") == "cancelled":
        raise ValueError("Cannot record evidence for a terminal/cancelled task")
    if scheduler.get("taskPath") != str(task):
        raise ValueError("Scheduler task identity differs from writer task")
    session = os.environ.get("PI_SESSION_FILE")
    if session and scheduler.get("piSessionPath") != session:
        raise ValueError("Current writer session differs from scheduler owner")
    return metadata, status


def durable_journal(metadata, adopt_legacy):
    journal = metadata["localValidation"]
    if journal["version"] == 2:
        return journal
    retained = bool(journal["observations"] or journal["requirements"] or journal["legacyFailure"] or journal.get("exceptions"))
    if retained and not adopt_legacy:
        raise ValueError("Nonempty journal1 requires explicit --adopt-legacy; historical facts stay unchanged")
    new = {"version": 2, "legacyFailure": None, "requirements": [], "observations": []}
    if retained:
        new["legacyJournal"] = journal
    metadata["localValidation"] = new
    return new


def append(task, repository, kind, argv, revision, log, outcome, *, provenance="worker-report",
           submission=None, expected_sequence=None, adopt_legacy=False, execution_binding=None, execution_id=None):
    from local_validation import validate
    with task_writer(task):
        metadata, status = metadata_for_write(task)
        root, current = source(task, metadata, repository)
        if revision != current:
            raise ValueError("Report revision differs from current committed source")
        if execution_binding:
            expected_root, expected_revision, identity, actor = execution_binding
            current_identity = (task.stat().st_dev, task.stat().st_ino)
            current_actor = {k: (metadata.get("scheduler") or {}).get(k) for k in ("runId", "piSession", "piSessionPath")}
            if (expected_root, expected_revision, identity, actor) != (root, current, current_identity, current_actor):
                raise ValueError("Execution source/task/actor binding changed; incomplete observation retained")
        path = safe_log(task, log)
        journal = durable_journal(metadata, adopt_legacy)
        sequence = len(journal["observations"]) + 1
        if expected_sequence is not None and expected_sequence != sequence - 1:
            raise ValueError("Stale journal sequence; reread before writing")
        identifier = submission or sha(uuid.uuid4().bytes)
        if any(o["requestId"] == identifier for o in journal["observations"]):
            raise ValueError("Duplicate submission; inspect the retained result, do not replay")
        definition = {"id": sha(json.dumps([repository, kind, argv]).encode()), "repository": repository, "kind": kind, "argv": argv}
        if definition not in journal["requirements"]:
            journal["requirements"].append(definition)
        scheduler = metadata.get("scheduler") or {}
        observed = {"requestId": identifier, "requirementId": definition["id"], "taskPath": str(task),
                    "runId": scheduler.get("runId") or "script-writer", "rpcSessionId": str(scheduler.get("piSession") or "script-writer").split(" ")[0],
                    "sessionPath": scheduler.get("piSessionPath") or "script-writer", "worktree": str(root), "revision": revision,
                    "logPath": str(path), "logDigest": sha(path.read_bytes()), "sequence": sequence, "executionId": execution_id or identifier,
                    "observedAt": datetime.now(timezone.utc).isoformat(), "failureGeneration": 0, "environment": known_environment(),
                    "outcome": outcome, "provenance": provenance, "supersedesLegacy": None}
        journal["observations"].append(observed)
        validate(journal)
        validate_metadata(metadata, status)
        rendered = json.dumps(metadata, indent=2, ensure_ascii=False) + "\n"
        if len(rendered.encode()) > 1024 * 1024:
            raise ValueError("Task metadata journal budget exhausted; preserve evidence")
        atomic_text(task / "kanban.json", rendered)
        return observed


def execute(task, repository, kind, argv, timeout, adopt_legacy=False):
    """Own one child group; interruptions never terminate the task worker."""
    with task_writer(task):
        metadata, _ = metadata_for_write(task)
        scheduler = metadata.get("scheduler") or {}
        if scheduler.get("stopRequested") or scheduler.get("pauseRequested"):
            raise ValueError("Stop/Pause forbids new check execution; reporting remains observational")
        root, revision = source(task, metadata, repository)
        identity = (task.stat().st_dev, task.stat().st_ino)
        actor = {k: scheduler.get(k) for k in ("runId", "piSession", "piSessionPath")}
    log = task_scratch_path(task, create=True) / ("evidence-" + uuid.uuid4().hex + ".log")
    log.touch(exist_ok=False)
    initial = append(task, repository, kind, argv, revision, log, "incomplete",
                     provenance="helper-execution", adopt_legacy=adopt_legacy)
    interrupted = False
    child = None
    def cancel(_signal, _frame):
        nonlocal interrupted
        interrupted = True
    previous = {s: signal.signal(s, cancel) for s in (signal.SIGTERM, signal.SIGINT)}
    try:
        with log.open("ab") as output:
            child = subprocess.Popen(argv, cwd=root, stdout=output, stderr=subprocess.STDOUT,
                                     stdin=subprocess.DEVNULL, start_new_session=True)
            deadline = time.monotonic() + timeout
            while child.poll() is None:
                saved = json.loads((task / "kanban.json").read_text()).get("scheduler") or {}
                if interrupted or time.monotonic() >= deadline or saved.get("stopRequested") or saved.get("pauseRequested") or saved.get("runId") != metadata["scheduler"].get("runId"):
                    interrupted = True
                    break
                time.sleep(0.1)
    finally:
        if child is not None:
            # Descendants must not outlive this owned check, including on parent exit.
            try:
                os.killpg(child.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                child.wait(timeout=3)
            except subprocess.TimeoutExpired:
                pass
            # A cooperative parent can exit while a descendant ignores TERM.
            # Always finish the owned group, not only when the parent wait expires.
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            child.wait(timeout=3)
        for s, handler in previous.items():
            signal.signal(s, handler)
    outcome = "incomplete" if interrupted else ("passed" if child.returncode == 0 else "failed")
    observed = append(task, repository, kind, argv, revision, log, outcome,
                      provenance="helper-execution", execution_binding=(root, revision, identity, actor), execution_id=initial["executionId"])
    return observed


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    command = []
    if "--" in arguments:
        delimiter = arguments.index("--")
        command, arguments = arguments[delimiter + 1:], arguments[:delimiter]
    parser = argparse.ArgumentParser(description=__doc__)
    subs = parser.add_subparsers(dest="action", required=True)
    for action in ("record", "run", "assess"):
        p = subs.add_parser(action)
        p.add_argument("task", type=Path)
        if action == "assess":
            p.add_argument("--json", action="store_true")
            continue
        p.add_argument("--repository", required=True)
        p.add_argument("--kind", choices=KINDS, required=True)
        p.add_argument("--adopt-legacy", action="store_true")
        if action == "record":
            p.add_argument("--report-file", type=Path, required=True)
            p.add_argument("--submission")
            p.add_argument("--expected-sequence", type=int)
        else:
            p.add_argument("--timeout", type=float, default=3600)
    args = parser.parse_args(arguments)
    try:
        task = Path(os.path.abspath(args.task))
        if args.action == "assess":
            from durable_validation import assess
            metadata = json.loads((task / "kanban.json").read_text())
            result = assess(metadata, task)
            print(json.dumps(result) if args.json else result["summary"])
            return 0
        if args.action == "record":
            report = json.loads(args.report_file.read_text())
            if set(report) != {"revision", "logPath", "outcome", "argv"}:
                raise ValueError("Report accepts only revision, logPath, outcome, argv; provenance/order/identity belong to writer")
            observed = append(task, args.repository, args.kind, report["argv"], report["revision"], report["logPath"], report["outcome"],
                              submission=args.submission, expected_sequence=args.expected_sequence, adopt_legacy=args.adopt_legacy)
        else:
            if not command or not 0 < args.timeout <= 3600:
                raise ValueError("Exact command argv and finite timeout <=3600 required")
            observed = execute(task, args.repository, args.kind, command, args.timeout, args.adopt_legacy)
        print(json.dumps({"status": "evidence-recorded", "observation": observed}))
        return 0 if observed["outcome"] == "passed" else 1
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        print(f"Task evidence {args.action} rejected: {exc}", file=sys.stderr)
        return 2
