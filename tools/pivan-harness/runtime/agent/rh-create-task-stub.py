#!/usr/bin/env python3
"""Create, commit, and publish a minimal Pivan task stub to origin/main.

Usage:
    pivan-harness create-task-stub epics/E0007-repohub-gui my-task-slug --title "My task" --json

The helper intentionally commits only the new stub files plus generated summary
files (epic INDEX.md, README.md, epic.md), then pushes immediately to
origin/main so the reserved task ID is visible to other operators before the LLM
expands the task details.
"""

from __future__ import annotations

import argparse
from contextlib import contextmanager
import uuid
import fcntl
import hashlib
import stat
import tempfile
import time
import os
import importlib.util
import json
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

WORKSPACE = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", Path.cwd())).resolve()
RUNTIME_ROOT = Path(os.environ.get("PIVAN_HARNESS_RUNTIME_ROOT", Path(__file__).resolve().parents[1])).resolve()
RESERVE_SCRIPT = RUNTIME_ROOT / "agent" / "rh-reserve-task-id.py"
CHECKLIST_SCRIPT = RUNTIME_ROOT / "agent" / "rh-checklist.py"
SYNC_SCRIPT = RUNTIME_ROOT / "agent" / "rh-sync-progress.py"
README = WORKSPACE / "README.md"
INDEX_LOCK_CONTEXT = (
    "The workspace index is shared with other Git operations, including Pivan native sync when enabled; "
    "lock owner unknown. No Git lock was removed."
)


class StubError(RuntimeError):
    """Raised when the task stub cannot be safely published."""


class CreationMutationBusy(StubError):
    """No effect admitted: native publication may observe a later normal opportunity."""


class CommitSafetyError(StubError):
    """Commit outcome/inputs are uncertain; never roll back concurrent work."""


@dataclass
class CommandResult:
    args: list[str]
    returncode: int
    stdout: str
    stderr: str


def run(args: list[str], *, check: bool = True, env: dict[str, str] | None = None) -> CommandResult:
    proc = subprocess.run(
        args,
        cwd=WORKSPACE,
        env=env,
        text=True,
        capture_output=True,
        check=False,
        timeout=120,
    )
    result = CommandResult(args=args, returncode=proc.returncode, stdout=proc.stdout, stderr=proc.stderr)
    if check and proc.returncode != 0:
        cmd = " ".join(args)
        detail = (proc.stderr or proc.stdout).strip()
        raise StubError(f"command failed ({proc.returncode}): {cmd}\n{detail}")
    return result


@contextmanager
def managed_creation_mutation(*, wait: bool = True):
    """Share native managed exclusion, never unlink it or nest it in its parent.

    All mutable observations follow acquisition. Native pending reconciliation
    delegates this exclusion to its child, avoiding recursive-owner deadlock.
    """
    before = WORKSPACE.stat()
    common = Path(run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout.strip())
    path = common / "pivan-creation-mutation.lock"
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(descriptor, "a") as lock:
        deadline = time.monotonic() + 10
        while True:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if not wait or time.monotonic() >= deadline:
                    raise CreationMutationBusy("managed creation mutation owner busy; no task effects admitted")
                time.sleep(0.02)
        after = WORKSPACE.stat()
        held = os.fstat(lock.fileno())
        named = path.lstat()
        if ((before.st_dev, before.st_ino) != (after.st_dev, after.st_ino)
                or not stat.S_ISREG(held.st_mode)
                or (held.st_dev, held.st_ino) != (named.st_dev, named.st_ino)):
            raise StubError("managed creation mutation workspace/lock identity changed")
        yield


def is_index_lock_contention(result: CommandResult) -> bool:
    """Recognize Git's C-locale index acquisition failure, not arbitrary lock text."""
    return result.returncode == 128 and re.match(
        r"\Afatal: Unable to create '([^\r\n]+/index\.lock)': File exists\.?(?:\r?\n|\Z)",
        result.stderr,
    ) is not None


class IndexLockRecovery:
    """One invocation's local contention budget, separate from publication attempts."""

    def __init__(self, *, clock=time.monotonic, sleep=time.sleep):
        self.clock = clock
        self.sleep = sleep
        self.remaining = 10.0

    def wait_before_initial_sync(self, lock: Path, verify) -> None:
        """Wait before effects, never replay a merge that Git has attempted."""
        started = self.clock()
        delay = 0.1
        waits = 0
        try:
            while os.path.lexists(lock):
                remaining = self.remaining - (self.clock() - started)
                if remaining <= 0:
                    raise StubError(f"initial sync recovery exhausted (10s invocation budget, {waits} waits): {lock}")
                wait = min(delay, remaining)
                print(f"initial sync: waiting {wait:.2f}s before merge for index-lock contention "
                      f"({remaining:.2f}s recovery budget left)", file=sys.stderr)
                if waits == 0:
                    print(INDEX_LOCK_CONTEXT, file=sys.stderr)
                self.sleep(wait)
                waits += 1
                if self.clock() - started >= self.remaining:
                    raise StubError(f"initial sync recovery exhausted (10s invocation budget, {waits} waits): {lock}")
                delay = min(delay * 2, 1.0)
            verify()
            if self.clock() - started >= self.remaining:
                raise StubError("initial sync recovery exhausted during input revalidation; merge not attempted")
            print(f"initial sync recovery continued after {waits} waits; unchanged inputs; merge not yet attempted",
                  file=sys.stderr)
        finally:
            self.remaining = max(0.0, self.remaining - (self.clock() - started))

    def stage(self, paths: list[str]) -> None:
        args = ["git", "add", "--", *paths]
        env = {**os.environ, "LC_ALL": "C"}
        self.recover(args, lambda: run(args, check=False, env=env), "staging")

    def recover(self, args, invoke, operation, before_retry=lambda: None) -> None:
        # Callers must establish their own replay boundary. Generic run(), push,
        # merge and cleanup remain single-shot.
        result = invoke()
        started = None
        retries = 0
        delay = 0.1
        try:
            while result.returncode != 0:
                if not is_index_lock_contention(result):
                    raise StubError(
                        f"{operation} recovery not eligible; command failed ({result.returncode}): {' '.join(args)}\n"
                        f"{(result.stderr or result.stdout).strip()}"
                    )
                if started is None:
                    started = self.clock()
                    print(INDEX_LOCK_CONTEXT, file=sys.stderr)
                remaining = self.remaining - (self.clock() - started)
                if remaining > 0:
                    wait = min(delay, remaining)
                    print(f"git index-lock contention: retrying {operation} in {wait:.2f}s "
                          f"({remaining:.2f}s recovery budget left)", file=sys.stderr)
                    self.sleep(wait)
                # Sleep can overshoot (or be interrupted); never start a retry
                # at/after exhaustion. Ordinary Git commands have no new timeout.
                if self.clock() - started >= self.remaining:
                    raise StubError(
                        f"git index-lock recovery exhausted (10s invocation budget, {retries} {operation} retries): "
                        f"{' '.join(args)}\n{result.stderr.strip()}\n"
                        "Let the owning Git operation finish; inspect HEAD, index and any retained helper paths "
                        "before another invocation; no Git lock was removed."
                    )
                before_retry()
                # State validation itself can take time; it cannot authorize a
                # late replay after the shared deadline.
                if self.clock() - started >= self.remaining:
                    continue
                retries += 1
                result = invoke()
                delay = min(delay * 2, 1.0)
            if retries:
                print(f"{operation} recovery continued after {retries} retries", file=sys.stderr)
        finally:
            if started is not None:
                self.remaining = max(0.0, self.remaining - (self.clock() - started))


def safe_commit_acquisition_trace(text: str, result: CommandResult) -> bool:
    """Positive evidence of Git dying in read-only commit preparation.

    A complete, private Trace2 stream must contain exactly one commit and only
    known read-only events before its native lock error. In particular, absence
    of a hook counter/unchanged HEAD or matching stderr alone proves nothing.
    Unknown Git instrumentation fails closed rather than widening replay.
    """
    if not is_index_lock_contention(result):
        return False
    try:
        events = [json.loads(line) for line in text.splitlines()]
        sessions: dict[str, list[dict]] = {}
        for event in events:
            sessions.setdefault(event["sid"], []).append(event)
        commits = []
        for events in sessions.values():
            names = [e.get("name") for e in events if e.get("event") == "cmd_name"]
            # Managed Git may perform an independent version probe first.
            if names == ["version"]:
                if any(e.get("event") not in {
                    "version", "start", "cmd_ancestry", "cmd_name", "exit", "atexit"
                } for e in events) or events[-1].get("code") != 0:
                    return False
                continue
            if names != ["commit"]:
                return False
            commits.append(events)
        if len(commits) != 1:
            return False
        events = commits[0]
        if [e.get("event") for e in events[:2]] != ["version", "start"]:
            return False
        if [e.get("event") for e in events[-3:]] != ["error", "exit", "atexit"]:
            return False
        if any(e.get("code") != 128 for e in events[-2:]):
            return False
        if "fatal: " + events[-3].get("msg", "") != result.stderr.strip():
            return False
        read_finished = False
        for event in events[:-3]:
            kind = event.get("event")
            if event.get("thread") != "main":
                return False
            if kind in {"region_enter", "region_leave"}:
                if (event.get("category"), event.get("label")) not in {
                    ("index", "do_read_index"), ("cache_tree", "read")
                }:
                    return False
                read_finished |= kind == "region_leave" and event.get("label") == "do_read_index"
            elif kind == "data":
                if event.get("category") != "index" or event.get("key") not in {
                    "read/version", "read/cache_nr"
                }:
                    return False
            elif kind not in {"version", "start", "cmd_ancestry", "def_repo", "cmd_name"}:
                return False
        return read_finished
    except (ValueError, KeyError, TypeError, AttributeError):
        return False


class CommitInputs:
    """Conservative snapshots; refusal preserves all evidence, never reconciles by reset."""

    def __init__(self, paths: list[str]):
        self.paths = paths
        self.index = Path(run(["git", "rev-parse", "--path-format=absolute", "--git-path", "index"]).stdout.strip())
        self.original = self.snapshot()

    def snapshot(self):
        try:
            head = run(["git", "rev-parse", "HEAD"]).stdout.strip()
            ref = run(["git", "symbolic-ref", "-q", "HEAD"], check=False).stdout.strip()
            index = hashlib.sha256(self.index.read_bytes()).digest()
            files = {}
            for relative in self.paths:
                root = WORKSPACE / relative
                for path in [root, *sorted(root.rglob("*"))] if root.is_dir() else [root]:
                    mode = path.lstat().st_mode
                    if stat.S_ISREG(mode):
                        content = hashlib.sha256(path.read_bytes()).digest()
                    elif stat.S_ISLNK(mode):
                        content = os.readlink(path)
                    elif stat.S_ISDIR(mode):
                        content = None
                    else:
                        raise OSError(f"unsupported helper input: {path}")
                    files[str(path)] = (mode, content)
            return head, ref, index, files
        except (OSError, StubError) as exc:
            raise CommitSafetyError(f"cannot verify task-stub commit inputs: {exc}") from exc

    def verify(self):
        current = self.snapshot()
        changed = [name for name, before, after in zip(
            ("HEAD", "HEAD ref", "index", "helper content"), self.original, current
        ) if before != after]
        if changed:
            raise CommitSafetyError("task-stub commit recovery refused: changed " + ", ".join(changed))


def commit_with_recovery(args: list[str], paths: list[str], recovery: IndexLockRecovery) -> str:
    inputs = CommitInputs(paths)

    def attempt():
        # A fresh private destination prevents previous commands' evidence from
        # authorizing this attempt. Hooks/configuration are not disabled or wrapped.
        with tempfile.TemporaryDirectory(prefix="pivan-commit-trace-") as directory:
            trace = Path(directory) / "events.jsonl"
            env = {**os.environ, "LC_ALL": "C", "GIT_TRACE2_EVENT": str(trace),
                   "GIT_TRACE2_EVENT_NESTING": "10"}
            try:
                result = run(args, check=False, env=env)
            except Exception as exc:
                # Even output decoding/process-observation errors can follow a
                # successful commit. Do not let generic cleanup erase evidence.
                raise CommitSafetyError(f"task-stub commit outcome could not be observed: {exc}") from exc
            if result.returncode:
                try:
                    evidence = trace.read_text() if trace.stat().st_size <= 1024 * 1024 else ""
                except (OSError, UnicodeError):
                    evidence = ""
                if not safe_commit_acquisition_trace(evidence, result):
                    raise CommitSafetyError(
                        f"command failed ({result.returncode}): {' '.join(args)}\n"
                        f"{(result.stderr or result.stdout).strip()}\n"
                        "commit recovery refused: no proven pre-hook index acquisition boundary"
                    )
                inputs.verify()
            return result

    try:
        recovery.recover(args, attempt, "commit", before_retry=inputs.verify)
    except CommitSafetyError:
        raise
    except StubError:
        # Exhaustion can follow a final wait in which concurrent work changed.
        # Only unchanged, proven pre-hook failure may enter ordinary cleanup.
        inputs.verify()
        raise
    try:
        head = run(["git", "rev-parse", "HEAD"]).stdout.strip()
        parent = run(["git", "rev-parse", f"{head}^"], check=False).stdout.strip()
        changed = run(["git", "diff-tree", "--no-commit-id", "--name-only", "-r", "-z", head]).stdout.split("\0")
        unexpected = [p for p in changed if p and not any(p == root or p.startswith(root + "/") for root in paths)]
        if parent != inputs.original[0] or unexpected:
            raise StubError("unexpected HEAD parent or committed paths")
        return head
    except StubError as exc:
        raise CommitSafetyError(f"task-stub commit outcome ambiguous; publication refused: {exc}") from exc


def load_reservation_module():
    spec = importlib.util.spec_from_file_location("rh_reserve_task_id", RESERVE_SCRIPT)
    if spec is None or spec.loader is None:
        raise StubError(f"could not load reservation helper: {RESERVE_SCRIPT}")
    module = importlib.util.module_from_spec(spec)
    previous = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    try:
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    return module


def rel(path: Path) -> str:
    try:
        return str(path.resolve().relative_to(WORKSPACE))
    except ValueError as exc:
        raise StubError(f"path is outside workspace: {path}") from exc


def ensure_on_main() -> None:
    for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"):
        if os.environ.get(key):
            raise StubError(f"Unset {key}; publication requires the selected checkout")
    branch = run(["git", "branch", "--show-current"]).stdout.strip()
    if branch != "main":
        raise StubError(f"rh-create-task-stub.py must run from the primary checkout on main; current branch is {branch or '<detached>'}")


def is_reservation_lock_path(path: str) -> bool:
    return path.startswith("tmp/task-id-reservation-locks/")


def is_target_task_path(path: str, epic_rel: str, slug: str) -> bool:
    """Return whether an untracked path is the new target task path or under it.

    The target task folder is ``epics/<epic>/TNNNN-<slug>``; ``NNN`` is reserved by
    ``rh-reserve-task-id.py``. Untracked files there would be staged by the stub
    commit (``git add rel(task_dir)``) and removed by retry cleanup
    (``cleanup_helper_changes`` rmtree's ``task_dir``), so they must stay hard
    blockers even though unrelated untracked task-state paths are tolerated.
    """
    prefix = f"{epic_rel}/"
    if not path.startswith(prefix):
        return False
    rest = path[len(prefix):]
    return bool(re.match(rf"^T(?!0000)[0-9]{{4}}-{re.escape(slug)}(?:/.*)?$", rest))


def status_paths(line: str) -> list[str]:
    """Return path(s) referenced by a porcelain v1 status line."""

    raw = line[3:] if len(line) > 3 else line
    if " -> " in raw:
        return raw.split(" -> ")
    return [raw]


def helper_generated_paths(epic_dir: Path) -> set[str]:
    return {
        rel(README),
        rel(epic_dir / "INDEX.md"),
        rel(epic_dir / "epic.md"),
    }


def generated_summary_diff_is_reconcilable(path: str) -> bool:
    """Return whether dirty generated-summary content is safe to resync/stage.

    ``rh-sync-progress.py`` owns table rows in README/INDEX files and the
    top-level ``**Status:**`` line in epic.md. A dirty helper-managed summary is
    tolerated only when its existing diff is already limited to those generated
    shapes; arbitrary prose edits in these files remain hard blockers because
    the task-stub commit intentionally stages generated summaries.
    """
    allowed_prefixes = ("|",) if path == rel(README) or path.endswith("/INDEX.md") else ("**Status:**",)
    allow_blank = path.endswith("/epic.md")
    for diff_args in (["git", "diff", "--", path], ["git", "diff", "--cached", "--", path]):
        diff = run(diff_args, check=False).stdout.splitlines()
        for line in diff:
            if not line or line.startswith(("diff --git ", "index ", "@@ ", "--- ", "+++ ")):
                continue
            if line[0] not in "+-":
                continue
            content = line[1:].strip()
            if allow_blank and not content:
                continue
            if not any(content.startswith(prefix) for prefix in allowed_prefixes):
                return False
    return True


def generated_summary_status_is_reconcilable(status: str) -> bool:
    if "U" in status:
        return False
    if "D" in status:
        return False
    return True


def ensure_worktree_safe_for_stub(epic_dir: Path, slug: str) -> None:
    status_lines = run(["git", "status", "--porcelain=v1", "--untracked-files=all"]).stdout.splitlines()
    generated_paths = helper_generated_paths(epic_dir)
    epic_rel = rel(epic_dir)
    blocking = []
    tolerated_generated = []
    tolerated_tracked = []
    ignored_untracked = []
    for line in status_lines:
        paths = status_paths(line)
        if all(is_reservation_lock_path(path) for path in paths):
            continue
        status = line[:2]
        dirty_generated = [path for path in paths if path in generated_paths]
        if dirty_generated:
            if generated_summary_status_is_reconcilable(status) and all(
                generated_summary_diff_is_reconcilable(path) for path in dirty_generated
            ):
                tolerated_generated.append(line)
            else:
                blocking.append(line)
        elif status == "??":
            # Tolerate (warn-only) unrelated untracked files, including task-state
            # under existing task folders elsewhere under epics/. Only the new
            # target task path stays a hard blocker; generated summaries are
            # handled above, and the helper never stages tolerated untracked paths.
            if is_target_task_path(paths[-1], epic_rel, slug):
                blocking.append(line)
            else:
                ignored_untracked.append(line)
        else:
            tolerated_tracked.append(line)
    if blocking:
        raise StubError(
            "working tree has changes in paths that task-stub publishing may overwrite, clean, or use for generated summaries; "
            "commit/stash/revert these before publishing a task stub:\n" + "\n".join(blocking)
        )
    if tolerated_generated:
        print(
            "warning: reconciling deterministic generated summary paths while publishing task stub:\n"
            + "\n".join(tolerated_generated),
            file=sys.stderr,
        )
    if tolerated_tracked:
        print(
            "warning: leaving unrelated tracked paths unstaged while publishing task stub:\n"
            + "\n".join(tolerated_tracked),
            file=sys.stderr,
        )
    if ignored_untracked:
        print(
            "warning: leaving unrelated untracked paths uncommitted while publishing task stub:\n"
            + "\n".join(ignored_untracked),
            file=sys.stderr,
        )


class InitialSyncInputs:
    """Conservative read-only snapshot only when an existing lock requires waiting."""

    def __init__(self, index: Path):
        self.index = index
        self.original = self.snapshot()

    def snapshot(self):
        # Do not refresh/write the index while observing another Git writer.
        env = {**os.environ, "GIT_OPTIONAL_LOCKS": "0"}
        files = {}
        paths = run(["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"], env=env).stdout
        for relative in paths.split("\0"):
            if not relative:
                continue
            path = WORKSPACE / relative
            try:
                mode = path.lstat().st_mode
                if stat.S_ISLNK(mode):
                    content = os.readlink(path)
                elif stat.S_ISREG(mode):
                    content = hashlib.sha256(path.read_bytes()).digest()
                elif stat.S_ISDIR(mode):
                    content = None  # Gitlinks: do not traverse another repository.
                else:
                    raise StubError(f"unsupported initial-sync input: {relative}")
                files[relative] = (mode, content)
            except FileNotFoundError:
                files[relative] = None
        return (
            run(["git", "rev-parse", "HEAD"]).stdout.strip(),
            run(["git", "symbolic-ref", "-q", "HEAD"]).stdout.strip(),
            run(["git", "rev-parse", "origin/main"]).stdout.strip(),
            hashlib.sha256(self.index.read_bytes()).digest(),
            files,
        )

    def verify(self):
        changed = [name for name, before, after in zip(
            ("HEAD", "HEAD ref", "origin/main", "index", "worktree content"),
            self.original, self.snapshot()
        ) if before != after]
        if changed:
            raise StubError("initial sync recovery unsafe: changed " + ", ".join(changed))


PUBLICATION_RECOVERY = "docs/git-workflows.md#retained-content-publication-and-primary-reconciliation"


def operational_ahead_path(path: str, base: str, head: str) -> bool:
    """Mirror native local-ahead eligibility, never the broader pending-path policy."""
    parts = path.split("/")
    if path == "README.md":
        return True
    if len(parts) < 3 or parts[0] != "epics" or not parts[1].startswith("E"):
        return False
    if len(parts) == 3:
        if parts[2] == "INDEX.md":
            return True
        if parts[2] != "epic.md":
            return False
        diff = run(["git", "diff", "--unified=0", base, head, "--", path]).stdout
        changed = [line[1:] for line in diff.splitlines()
                   if line.startswith(("+", "-")) and not line.startswith(("+++ ", "--- "))]
        return bool(changed) and all(not line.strip() or line.startswith("**Status:**") for line in changed)
    return (len(parts) == 4 and parts[2].startswith("T") and parts[3] in {
        "checklist.md", "plan.md", "trace.md", "kanban.json", "friction.md", "tech-spec.md", ".lock"
    })


def require_publication_ancestry(base: str, head: str) -> None:
    """Inspect every unpublished parent edge; cancelled-out authored edits stay unsafe."""
    commits = run(["git", "rev-list", "--reverse", f"{base}..{head}"]).stdout.splitlines()
    blockers = []
    for commit in commits:
        parents = run(["git", "rev-list", "--parents", "-n", "1", commit]).stdout.split()
        if len(parents) != 2:
            blockers.append(f"{commit[:12]} ambiguous root/merge ancestry")
            continue
        paths = run(["git", "diff", "--no-renames", "--name-only", "-z", parents[1], commit, "--"]).stdout.split("\0")
        unsafe = [path for path in paths if path and not operational_ahead_path(path, parents[1], commit)]
        if not any(paths) or unsafe:
            subject = run(["git", "log", "-1", "--format=%s", commit]).stdout.rstrip("\n")
            blockers.append(f"{commit[:12]} {json.dumps(subject[:160])}; paths="
                            + json.dumps(unsafe[:6], ensure_ascii=True)[:1000])
    if blockers:
        raise StubError("Unrelated/non-operational or ambiguous local-ahead publication blocked: "
                        + "; ".join(blockers[:6]) + f"; {len(blockers)} blocker(s). "
                        "Local retention is not remote publication. Review an explicit feature-worktree/PR recovery: "
                        + PUBLICATION_RECOVERY + ". No task reservation or push is authorized by this inspection.")


def verify_publication_snapshot(base: str, admitted: str, commit: str) -> None:
    try:
        ensure_on_main()
        observed = run(["git", "rev-parse", "HEAD"]).stdout.strip()
        parent = run(["git", "rev-parse", f"{commit}^"]).stdout.strip()
        remote = run(["git", "rev-parse", "origin/main"]).stdout.strip()
        if observed != commit or parent != admitted or remote != base:
            raise StubError(f"publication snapshot changed; admitted={admitted} commit={commit} "
                            f"HEAD={observed} parent={parent} tracking={remote} base={base}")
        require_publication_ancestry(base, commit)
    except Exception as exc:
        raise CommitSafetyError(f"Pre-push publication refused; retained commit={commit}; {exc}") from exc


def fetch_and_fast_forward_main(recovery: IndexLockRecovery) -> str:
    stage = "fetch"
    try:
        ensure_on_main()
        run(["git", "fetch", "origin", "main"])
        target = run(["git", "rev-parse", "origin/main"]).stdout.strip()
        stage = "local-ahead publication admission (fetch completed; no task effects)"
        require_publication_ancestry(target, run(["git", "rev-parse", "HEAD"]).stdout.strip())
        stage = "pre-effect lock wait/revalidation"
        index = Path(run(["git", "rev-parse", "--path-format=absolute", "--git-path", "index"]).stdout.strip())
        lock = index.with_name(index.name + ".lock")
        if os.path.lexists(lock):
            inputs = InitialSyncInputs(index)
            if inputs.original[2] != target or inputs.original[1] != "refs/heads/main":
                raise StubError("initial sync recovery unsafe: fetched target or branch changed before waiting")
            recovery.wait_before_initial_sync(lock, inputs.verify)
        stage = "fast-forward (single attempt; outcome may include partial effects)"
        # Pin the fetched target: another writer cannot silently retarget our merge.
        run(["git", "merge", "--ff-only", target])
        return target
    except KeyboardInterrupt:
        print(f"initial sync interrupted at {stage}; no reservation; no automatic continuation or merge replay. "
              f"Inspect repository state before another invocation. {INDEX_LOCK_CONTEXT}", file=sys.stderr)
        raise
    except Exception as exc:
        raise StubError(
            f"initial sync stopped at {stage}: {exc}\n"
            "Recovery disposition: no merge replay; no reservation or task created by this attempt. "
            "Inspect HEAD, index and worktree before another invocation, especially after an attempted merge. "
            f"{INDEX_LOCK_CONTEXT} Let any owning Git operation finish."
        ) from exc


def validate_epic_in_workspace(epic_path: Path) -> Path:
    epic_dir = epic_path if epic_path.is_absolute() else WORKSPACE / epic_path
    epic_dir = epic_dir.resolve()
    try:
        epic_dir.relative_to(WORKSPACE / "epics")
    except ValueError as exc:
        raise StubError(f"epic path must be under {WORKSPACE / 'epics'}: {epic_dir}") from exc
    if not epic_dir.is_dir():
        raise StubError(f"epic path does not exist: {epic_dir}")
    return epic_dir


def escape_md(text: str) -> str:
    return text.replace("|", "\\|").strip()


def creator_name_from_git_config() -> str:
    result = run(["git", "config", "user.name"], check=False)
    creator = result.stdout.strip()
    if result.returncode != 0 or not creator:
        raise StubError("workspace git identity unavailable: set `git config user.name` before creating a task stub")
    return creator


def created_at_timestamp() -> str:
    """Return the canonical task-stub creation timestamp."""
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def write_stub_files(
    epic_dir: Path,
    reservation: dict[str, str],
    title: str,
    slug: str,
    creator: str,
    created_at: str,
    status: str = "not-started",
    created_with_pivan_version: str | None = None,
    planner_model: str | None = None,
) -> None:
    task_id = reservation["task_id"]
    task_dir = Path(reservation["task_dir"])
    task_state_dir = Path(reservation["version_dir"])
    safe_title = escape_md(title)
    safe_creator = escape_md(creator)
    safe_created_at = escape_md(created_at)
    epic_slug = epic_dir.name
    epic_index_link = os.path.relpath(epic_dir / "INDEX.md", task_state_dir).replace(os.sep, "/")

    plan = f"""← [checklist](checklist.md)

# Plan — {safe_title}

## Stub notice

This is a locally created Pivan task stub for `{task_id}`. Publication is a separate helper result: only verified publication makes this identity visible on `origin/main`. Safe preparation may continue while publication is pending; implementation Start remains separate.

## Goal

Expand this stub into the full task plan before any execution starts.

## Required expansion

1. Replace this stub notice with the durable task contract: goal/problem, desired outcome, scope/non-goals, acceptance criteria, analyzed context, constraints, risks, assumption resolutions, and high-level implementation strategy.
2. Update `checklist.md` so `## Phases` contains the current granular execution checklist; phase names may align with the plan, but checklist action items should not be repeated as plan steps.
3. Preserve `**Created by:** {safe_creator}` and `**Created at:** {safe_created_at}` in the checklist metadata block.
4. Set `**Task creation state:** finalized` in `checklist.md` only after the full plan/checklist/trace expansion is complete.
5. Run `pivan-harness checklist verify {rel(task_state_dir / 'checklist.md')}`.
6. Run `pivan-harness plan-checklist-lint {rel(task_state_dir)}`.
7. Run `pivan-harness sync-progress {epic_slug} {task_id}` after expansion.

## Risk notes

- Do not execute implementation work from this stub; expand the plan/checklist first.
- Keep status `🟡 Not started` unless the operator explicitly activates the task.
"""

    checklist = f"""# Task {task_id} — {safe_title}
← [{epic_slug}]({epic_index_link})
→ [plan](plan.md) · [trace](trace.md)

## Status: 🟡 Not started
**Epic:** {epic_slug}
**Created by:** {safe_creator}
**Created at:** {safe_created_at}
**Task creation state:** creating

## Goal

Task stub for `{slug}`. Expand this section with the real task goal before work begins; local creation is not publication or Start authority.

## Phases

### Phase 1 — Expand stub

- [ ] Replace `plan.md` with the durable contract and high-level implementation strategy, not a copied execution checklist.
- [ ] Replace this checklist with task-specific phases and granular actionable steps.
- [ ] Set `**Task creation state:** finalized` in the expanded checklist.
- [ ] Run `pivan-harness checklist verify {rel(task_state_dir / 'checklist.md')}`.
- [ ] Run `pivan-harness plan-checklist-lint {rel(task_state_dir)}`.
- [ ] Run `pivan-harness sync-progress {epic_slug} {task_id}`.

## Notes

Created by `pivan-harness create-task-stub`; `**Created by:**` is canonical task creator metadata from workspace `git config user.name`, `**Created at:**` is the canonical RFC3339 UTC creation timestamp, and task creation state is `creating` until full ticket expansion sets it to `finalized`.
"""

    trace = f"""← [checklist](checklist.md)

# Trace — {safe_title}
"""

    (task_state_dir / "plan.md").write_text(plan)
    (task_state_dir / "checklist.md").write_text(checklist)
    (task_state_dir / "trace.md").write_text(trace)
    # Canonical creation owns this snapshot; later GUI cost enrichment must retain it.
    metadata = {
        "schemaVersion": 1, "modeType": "Dispatcher-managed", "autonomyLevel": "A3",
        "ownerSession": None, "lastUpdated": created_at,
        "allowedActions": [], "forbiddenActions": [], "timeBudget": None,
        "stopConditions": [], "lanePersona": None,
        "hitlGates": {"qaManualSmoke": False, "reviewPr": False, "deployRelease": False},
        "currentLane": "Intake", "substate": "Ready", "returnCount": 0,
        "targetReturnLane": None, "repositories": [], "guardrails": [],
        "handoffNextAction": None, "handoffResumePrompt": None, "handoffEvidence": None,
        "transitions": [], "pushback": None, "scheduler": None, "warnings": [],
        "historicalExecutionEvidence": [], "createdWithPivanVersion": created_with_pivan_version,
        "plannerModel": planner_model,
    }
    (task_state_dir / "kanban.json").write_text(json.dumps(metadata, indent=2) + "\n")


def harness_python() -> str:
    return os.environ.get("PIVAN_HARNESS_PYTHON") or sys.executable


def verify_and_sync(epic_dir: Path, reservation: dict[str, str]) -> None:
    task_id = reservation["task_id"]
    checklist = Path(reservation["version_dir"]) / "checklist.md"
    python = harness_python()
    run([python, str(CHECKLIST_SCRIPT), "verify", rel(checklist)])
    run([python, str(SYNC_SCRIPT), epic_dir.name, task_id])


def commit_stub(epic_dir: Path, reservation: dict[str, str], slug: str, recovery: IndexLockRecovery) -> str:
    task_id = reservation["task_id"]
    task_dir = Path(reservation["task_dir"])
    paths = [
        rel(task_dir),
        rel(epic_dir / "INDEX.md"),
        rel(epic_dir / "epic.md"),
        rel(README),
    ]
    recovery.stage(paths)
    staged = run(["git", "diff", "--cached", "--name-only"]).stdout.splitlines()
    allowed = set(paths)
    unexpected = [path for path in staged if path not in allowed and not path.startswith(rel(task_dir) + "/")]
    if unexpected:
        raise StubError("unexpected staged paths while publishing task stub: " + ", ".join(unexpected))
    return commit_with_recovery(
        ["git", "commit", "-m", f"task-stub({task_id}): create {slug}", "--only", "--", *paths],
        paths, recovery
    )


def cleanup_helper_changes(epic_dir: Path, reservation: dict[str, str] | None,
                           inputs: CommitInputs | None) -> None:
    generated_paths = sorted(helper_generated_paths(epic_dir))
    staged_paths = generated_paths + ([rel(Path(reservation["task_dir"]))] if reservation else [])
    try:
        if inputs is None:
            raise StubError("no complete owned-file snapshot")
        current = inputs.snapshot()
        if current[:2] != inputs.original[:2] or current[3] != inputs.original[3]:
            raise StubError("HEAD/ref or helper files changed")
        if reservation and run(["git", "ls-tree", "-r", "HEAD", "--", rel(Path(reservation["task_dir"]))]).stdout:
            raise StubError("task path is already tracked")
        staged = run(["git", "diff", "--cached", "--name-only", "--", *staged_paths]).stdout
        if staged and run(["git", "diff", "--name-only", "--", *staged_paths]).stdout:
            raise StubError("helper index differs from owned files")
    except (StubError, OSError) as exc:
        print(f"warning: incomplete task-stub cleanup; helper files retained for inspection: {exc}", file=sys.stderr)
        return
    ref = "HEAD"
    for args in (["git", "reset", "--", *staged_paths], ["git", "checkout", ref, "--", *generated_paths]):
        result = run(args, check=False)
        if result.returncode != 0:
            print(f"warning: incomplete task-stub cleanup; helper files retained for inspection: "
                  f"{' '.join(args)}\n{(result.stderr or result.stdout).strip()}", file=sys.stderr)
            return
    if reservation:
        task_dir = Path(reservation["task_dir"])
        # Recheck after Git mutations: a failed checkout/reset never reaches deletion,
        # and a writer changing task files during cleanup keeps its work.
        before = {p: value for p, value in inputs.original[3].items()
                  if p == str(task_dir) or p.startswith(str(task_dir) + os.sep)}
        try:
            current = inputs.snapshot()
            after = {p: value for p, value in current[3].items()
                     if p == str(task_dir) or p.startswith(str(task_dir) + os.sep)}
            if current[:2] != inputs.original[:2] or before != after:
                raise StubError("task files or HEAD changed during cleanup")
            if run(["git", "ls-files", "--", rel(task_dir)]).stdout:
                raise StubError("task path became tracked during cleanup")
            shutil.rmtree(task_dir)
        except (StubError, OSError) as exc:
            print(f"warning: incomplete task-stub cleanup; helper files retained for inspection: {exc}", file=sys.stderr)


def publication_paths(epic_dir: Path, reservation: dict[str, str]) -> list[str]:
    return sorted(helper_generated_paths(epic_dir)) + [rel(Path(reservation["task_dir"]))]


def verify_recovery_inputs(exc: PushFailed, epic_dir: Path, expected_head: str | None = None) -> None:
    if run(["git", "rev-parse", "HEAD"]).stdout.strip() != (expected_head or exc.commit_sha):
        raise StubError("local HEAD changed after publication attempt")
    ensure_on_main()
    # Include ignored additions too: cleanup never owns a concurrent writer's file.
    dirty = run(["git", "status", "--porcelain=v1", "--untracked-files=all", "--ignored",
                 "--", *publication_paths(epic_dir, exc.reservation)]).stdout
    if dirty:
        raise StubError("local task/summary state changed after publication attempt")


def fresh_remote_publication(exc: PushFailed) -> tuple[str, bool]:
    # Explicit refspec plus successful fetch prevents stale tracking refs authorizing recovery.
    run(["git", "fetch", "origin", "refs/heads/main:refs/remotes/origin/main"])
    remote = run(["git", "rev-parse", "--verify", "refs/remotes/origin/main^{commit}"]).stdout.strip()
    ancestry = run(["git", "merge-base", "--is-ancestor", exc.commit_sha, remote], check=False)
    if ancestry.returncode not in (0, 1):
        raise StubError("cannot verify attempted publication ancestry")
    return remote, ancestry.returncode == 0


def verify_retained_identity(exc: PushFailed, remote: str, epic_dir: Path) -> None:
    task = rel(Path(exc.reservation["task_dir"]))
    checklist = task + "/checklist.md"
    listing = run(["git", "ls-tree", "-d", "--name-only", f"{remote}:{rel(epic_dir)}"]).stdout.splitlines()
    if [name for name in listing if name.startswith(exc.reservation["task_id"] + "-")] != [Path(task).name]:
        raise StubError("remote task ID is missing or collides with a different identity")
    original = run(["git", "show", f"{exc.commit_sha}:{checklist}"]).stdout
    current = run(["git", "show", f"{remote}:{checklist}"]).stdout
    for field in ("**Created by:**", "**Created at:**"):
        before = [line for line in original.splitlines() if line.startswith(field)]
        after = [line for line in current.splitlines() if line.startswith(field)]
        if len(before) != 1 or after != before:
            raise StubError("remote task identity changed")
    if not current.startswith(f"# Task {exc.reservation['task_id']} — "):
        raise StubError("remote task ID changed")
    for name in ("checklist.md", "plan.md", "trace.md"):
        entry = run(["git", "ls-tree", remote, "--", f"{task}/{name}"]).stdout
        if not entry.startswith("100644 blob "):
            raise StubError(f"remote task artifact missing or not a regular file: {name}")
    deleted = run(["git", "log", "--format=%H", "--full-history", "-m", "--no-renames", "--diff-filter=D",
                   f"{exc.commit_sha}..{remote}", "--", task]).stdout
    if deleted:
        raise StubError("remote task files were removed/replaced after publication")
    index = run(["git", "show", f"{remote}:{rel(epic_dir / 'INDEX.md')}"]).stdout
    rows = [line for line in index.splitlines() if line.startswith("|") and f"({Path(task).name}/checklist.md)" in line]
    if len(rows) != 1:
        raise StubError("remote task generated row is missing or ambiguous")


def recover_published(exc: PushFailed, remote: str, epic_dir: Path, *, observation_only: bool = False) -> dict[str, Any]:
    verify_retained_identity(exc, remote, epic_dir)
    if observation_only:
        verify_local_preparation(exc)
        # Remote proof is independent of local alignment. Never overwrite concurrent
        # preparation or advance a separately changed HEAD to report that proof.
        return {**exc.reservation, "commit": exc.commit_sha, "push_status": "pushed", "base_sha": exc.base_sha,
                "publication": {"state": "published", "requestId": exc.commit_sha, "owner": "none",
                                "remoteCommit": remote, "localAlignment": "preserved",
                                "failure": (exc.push.stderr or exc.push.stdout).strip()}}
    verify_recovery_inputs(exc, epic_dir)
    # Git's ordinary fast-forward protects local edits/index; never resync over newer task state.
    run(["git", "merge", "--ff-only", remote])
    run([harness_python(), str(CHECKLIST_SCRIPT), "verify",
         rel(Path(exc.reservation["task_dir"]) / "checklist.md")])
    verify_recovery_inputs(exc, epic_dir, remote)
    return {**exc.reservation, "commit": exc.commit_sha, "push_status": "pushed", "base_sha": exc.base_sha}


def reset_unpublished(exc: PushFailed, remote: str, epic_dir: Path) -> None:
    verify_recovery_inputs(exc, epic_dir)
    parent = run(["git", "rev-parse", f"{exc.commit_sha}^"]).stdout.strip()
    if parent != exc.base_sha:
        raise StubError("pre-existing operational ancestry must be retained; automatic reset/retry refused; "
                        f"original parent={parent} fetched base={exc.base_sha}")
    if run(["git", "merge-base", "--is-ancestor", exc.base_sha, remote], check=False).returncode != 0:
        raise StubError("remote no longer descends from the attempted base")
    task = rel(Path(exc.reservation["task_dir"]))
    if run(["git", "ls-tree", "-r", remote, "--", task]).stdout:
        raise StubError("remote contains a different publication at the attempted task path")
    if run(["git", "diff", "--cached", "--name-only"]).stdout:
        raise StubError("concurrent staging prevents safe publication retry")
    # Unlike mixed reset plus rmtree, --keep refuses overlapping edits/untracked files
    # and materializes the verified remote tree, including genuine same-ID collisions.
    run(["git", "reset", "--keep", remote])


def publish_once(epic_dir: Path, slug: str, title: str, creator: str, created_at: str,
                 recovery: IndexLockRecovery, *, status: str = "not-started", allow_pending: bool = False,
                 created_with_pivan_version: str | None = None,
                 planner_model: str | None = None, repair_packet=None) -> dict[str, Any]:
    reservation_module = load_reservation_module()
    base_sha = fetch_and_fast_forward_main(recovery)
    ensure_worktree_safe_for_stub(epic_dir, slug)
    admitted_head = run(["git", "rev-parse", "HEAD"]).stdout.strip()
    require_publication_ancestry(base_sha, admitted_head)
    reservation: dict[str, str] | None = None
    inputs: CommitInputs | None = None
    commit_sha: str | None = None
    try:
        attempt_path = None
        def bind_allocation(value):
            nonlocal attempt_path
            attempt_path = retain_creation_attempt(value, base_sha, admitted_head, creator, created_at)
            if repair_packet is not None:
                repair_packet.bind(value, attempt_path)
        reservation = (reservation_module.reserve(epic_dir, slug, before_create=bind_allocation)
                       if allow_pending else reservation_module.reserve(epic_dir, slug))
        if attempt_path:
            info = Path(reservation["task_dir"]).stat()
            retain_publication_json(attempt_path.with_name(attempt_path.stem + "-bound.json"),
                                    {"taskIdentity": [info.st_dev, info.st_ino]})
        write_stub_files(epic_dir, reservation, title, slug, creator, created_at, status,
                         created_with_pivan_version, planner_model)
        if repair_packet is not None:
            repair_packet.expand(Path(reservation["task_dir"]), creator, created_at)
        if attempt_path:
            task = Path(reservation["task_dir"])
            retain_publication_json(attempt_path.with_name(attempt_path.stem + "-prepared.json"),
                                    {"artifacts": {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                                                   for p in sorted(task.iterdir()) if p.is_file()}})
        verify_and_sync(epic_dir, reservation)
        if repair_packet is not None:
            repair_packet.validate(Path(reservation["task_dir"]), harness_python(), run)
        inputs = CommitInputs(publication_paths(epic_dir, reservation))
        if inputs.original[0] != admitted_head:
            raise CommitSafetyError(f"HEAD changed after admission; expected={admitted_head}; observed={inputs.original[0]}")
        commit_sha = commit_stub(epic_dir, reservation, slug, recovery)
        verify_publication_snapshot(base_sha, admitted_head, commit_sha)
        try:
            # Pin the verified object: a writer advancing HEAD after revalidation
            # cannot publish its commit through this push.
            push = run(["git", "push", "origin", f"{commit_sha}:main"], check=False)
        except Exception as exc:
            if allow_pending:
                raise PushFailed(base_sha=base_sha, reservation=reservation, commit_sha=commit_sha,
                                 push=CommandResult(["git", "push", "origin", f"{commit_sha}:main"], -1, "",
                                                    f"push outcome could not be observed: {type(exc).__name__}")) from exc
            raise CommitSafetyError(f"push outcome could not be observed; commit={commit_sha}: {exc}") from exc
        if push.returncode != 0:
            raise PushFailed(base_sha=base_sha, reservation=reservation, commit_sha=commit_sha, push=push)
        return {
            **reservation,
            "commit": commit_sha,
            "push_status": "pushed",
            "base_sha": base_sha,
        }
    except PushFailed:
        raise
    except CommitSafetyError as exc:
        if allow_pending and reservation and commit_sha is None:
            return uncertain_creation_attempt(attempt_path, reservation, exc)
        exc.reservation = reservation
        exc.commit_sha = commit_sha
        print("warning: task-stub helper files retained for inspection; uncertain commit or changed inputs; "
              "cleanup not attempted. Inspect HEAD, index and task files before retrying; no Git lock was removed.",
              file=sys.stderr)
        raise
    except Exception as exc:
        if allow_pending and reservation:
            return uncertain_creation_attempt(attempt_path, reservation, exc)
        print(f"task creation stopped before publication: {exc}; "
              f"reserved task={reservation['task_dir'] if reservation else 'none'}; "
              "cleanup is single-shot; retained paths require inspection, not blind invocation replay. "
              f"{INDEX_LOCK_CONTEXT}", file=sys.stderr)
        cleanup_helper_changes(epic_dir, reservation, inputs)
        raise


class PushFailed(StubError):
    def __init__(self, *, base_sha: str, reservation: dict[str, str], commit_sha: str, push: CommandResult):
        super().__init__((push.stderr or push.stdout).strip())
        self.base_sha = base_sha
        self.reservation = reservation
        self.commit_sha = commit_sha
        self.push = push


def create_and_publish(epic_dir: Path, slug: str, title: str, max_retries: int,
                       *, status: str = "not-started", allow_pending: bool = False, repair_packet=None) -> dict[str, Any]:
    if status != "not-started":
        raise StubError("--status must be not-started; new Proposed publication is retired")
    with managed_creation_mutation():
        return _create_and_publish(epic_dir, slug, title, max_retries, status=status, allow_pending=allow_pending, repair_packet=repair_packet)


def _create_and_publish(epic_dir: Path, slug: str, title: str, max_retries: int,
                        *, status: str, allow_pending: bool, repair_packet=None) -> dict[str, Any]:
    if status != "not-started":
        raise StubError("--status must be not-started; new Proposed publication is retired")
    # Serialize this origin's publications, not merely notification arrival order.
    lock = None
    channel = os.environ.get("PIVAN_TASK_CREATED_CHANNEL")
    if channel:
        try:
            lock = (Path(channel) / "publication.lock").open("a")
            fcntl.flock(lock, fcntl.LOCK_EX)
        except OSError:
            if lock:
                lock.close()
            lock = None  # Publication remains usable; notify reports the channel failure.
    try:
        return publish_with_retries(epic_dir, slug, title, max_retries, status=status, allow_pending=allow_pending, repair_packet=repair_packet)
    finally:
        if lock:
            lock.close()


def publication_planner_model() -> str | None:
    """Snapshot only this native origin's current branch, never settings or a later receipt.

    The cut is the original publication attempt. The committed task object carries
    this observation through Git retries and pending recovery without resampling.
    """
    channel = os.environ.get("PIVAN_TASK_CREATED_CHANNEL")
    if not channel:
        return None  # Standalone CLI has no guided provenance.
    try:
        directory = Path(channel)
        # Missing optional capability is normal for older/invalidated channels,
        # not a publication warning (or a reason to alter recovery diagnostics).
        if not (directory / "planner-history.json").exists():
            return None
        if not directory.is_absolute() or directory.resolve() != directory:
            raise ValueError("noncanonical origin")
        context = read_publication_json(directory / "context.json")
        if read_publication_json(directory / "planner-history.json") != context:
            raise ValueError("unbound history")
        # The native app holds this origin's exclusive kernel lock for its live
        # lifetime. A retained context or forged session label is not a live binding.
        descriptor = os.open(directory / "owner.lock", os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
        with os.fdopen(descriptor, "rb") as owner:
            if not stat.S_ISREG(os.fstat(owner.fileno()).st_mode):
                raise ValueError("invalid origin lock")
            try:
                fcntl.flock(owner, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                pass
            else:
                raise ValueError("inactive origin")
        origin = context.get("origin")
        if (context.get("schemaVersion") != 1 or origin != directory.name
                or not isinstance(origin, str) or not origin.startswith("origin-")
                or context.get("workspaceRoot") != str(WORKSPACE)):
            raise ValueError("foreign origin")
        session = Path(context["sessionPath"])
        if (not session.is_absolute() or session.resolve() != session
                or session.name != f"guided-create-{origin}.jsonl"):
            raise ValueError("foreign session")
        # O_NOFOLLOW plus fstat rejects replacement by links/FIFOs; a fixed byte
        # cut excludes later appends. No ancestor/history discovery is performed.
        descriptor = os.open(session, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
        with os.fdopen(descriptor, "rb") as history:
            info = os.fstat(history.fileno())
            if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= 32 * 1024 * 1024:
                raise ValueError("unavailable history")
            raw = history.read(info.st_size)
        if len(raw) != info.st_size or not raw.endswith(b"\n"):
            raise ValueError("incomplete history")
        lines = raw.splitlines()
        if len(lines) > 50000:
            raise ValueError("history capacity")
        entries = [json.loads(line) for line in lines]
        if (not entries or any(not isinstance(entry, dict) for entry in entries)
                or entries[0].get("type") != "session"
                or entries[0].get("cwd") != str(WORKSPACE)):
            raise ValueError("foreign history")
        index = {}
        for entry in entries[1:]:
            identity = entry.get("id")
            if not isinstance(identity, str) or not identity or identity in index:
                raise ValueError("invalid history identity")
            index[identity] = entry
        branch, visited = [], set()
        entry = entries[-1]
        while entry.get("type") != "session":
            identity = entry["id"]
            if identity in visited:
                raise ValueError("cyclic history")
            visited.add(identity)
            branch.append(entry)
            parent = entry.get("parentId")
            if parent is None:
                break
            entry = index[parent]  # A truncated/missing parent is not evidence.
        model = None
        has_assistant = False
        for entry in reversed(branch):
            if entry.get("type") == "model_change":
                provider, model_id = entry.get("provider"), entry.get("modelId")
            elif entry.get("type") == "message" and entry.get("message", {}).get("role") == "assistant":
                has_assistant = True
                provider, model_id = entry["message"].get("provider"), entry["message"].get("model")
            else:
                continue
            model = (f"{provider}/{model_id}" if isinstance(provider, str) and isinstance(model_id, str)
                     and re.fullmatch(r"[^\s/]+", provider, flags=re.ASCII)
                     and re.fullmatch(r"[^\s]+", model_id, flags=re.ASCII)
                     and all(33 <= ord(c) <= 126 for c in provider + model_id) else None)
        if read_publication_json(directory / "planner-history.json") != context:
            raise ValueError("history binding changed")
        return model if has_assistant else None
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError, StubError):
        print("planner-model: original guided publication evidence unavailable; retaining Unknown", file=sys.stderr)
        return None


def publish_with_retries(epic_dir: Path, slug: str, title: str, max_retries: int,
                         *, status: str = "not-started", allow_pending: bool = False, repair_packet=None) -> dict[str, Any]:
    ensure_on_main()
    creator = creator_name_from_git_config()
    created_at = created_at_timestamp()
    # CLI execution_environment supplies its packaged/source distribution version,
    # never the selected workspace or arbitrary task checkout's package.json.
    version = os.environ.get("PIVAN_HARNESS_VERSION", "").strip()
    created_with_pivan_version = version if version and version.lower() != "unknown" else None
    planner_model = publication_planner_model()
    attempts: list[dict[str, Any]] = []
    recovery = IndexLockRecovery()

    for attempt_no in range(1, max_retries + 1):
        try:
            result = publish_once(epic_dir, slug, title, creator, created_at, recovery, status=status,
                                  allow_pending=allow_pending,
                                  created_with_pivan_version=created_with_pivan_version,
                                  planner_model=planner_model, repair_packet=repair_packet)
            if result.get("publication", {}).get("state") == "uncertain":
                result["attempts"] = attempts
                return result
            result["attempts"] = attempts + [
                {
                    "attempt": attempt_no,
                    "task_id": result["task_id"],
                    "commit": result["commit"],
                    "result": "pushed",
                }
            ]
            if allow_pending:
                result["publication"] = {"state": "published", "requestId": result["commit"], "owner": "none",
                                         "remoteCommit": result["commit"], "localAlignment": "unchanged", "failure": None}
            notify_task_created(result)
            return result
        except CommitSafetyError as exc:
            if not allow_pending:
                raise
            known_commit = getattr(exc, "commit_sha", None)
            return {**(getattr(exc, "reservation", None) or {}), "commit": known_commit, "push_status": "unknown",
                    "attempts": attempts, "publication": {"state": "uncertain", "requestId": known_commit,
                    "owner": "creator", "failure": str(exc), "nextAction": "Inspect retained HEAD/index/task; do not reserve again"}}
        except PushFailed as exc:
            remote_sha = "unknown"
            try:
                remote_sha, published = fresh_remote_publication(exc)
                if published:
                    result = recover_published(exc, remote_sha, epic_dir, observation_only=allow_pending)
                    result["attempts"] = attempts + [{
                        "attempt": attempt_no, "task_id": result["task_id"], "commit": exc.commit_sha,
                        "result": "already-published", "remote_commit": remote_sha,
                    }]
                    print(f"task-stub: already published {result['task_id']} commit={exc.commit_sha} "
                          f"remote={remote_sha}; retaining original identity", file=sys.stderr)
                    notify_task_created(result)
                    return result
                listing = run(["git", "ls-tree", "-d", "--name-only", f"{remote_sha}:{rel(epic_dir)}"])
                conflict = any(name.startswith(exc.reservation["task_id"] + "-") for name in listing.stdout.splitlines())
                attempts.append({
                    "attempt": attempt_no, "task_id": exc.reservation["task_id"], "commit": exc.commit_sha,
                    "result": "push-failed-remote-moved", "remote_commit": remote_sha,
                    "remote_task_id_conflict": conflict, "stderr": exc.push.stderr.strip(),
                })
                if allow_pending and (not conflict or attempt_no >= max_retries):
                    return pending_result(exc, remote_sha, epic_dir, attempts, conflict=conflict)
                if remote_sha == exc.base_sha or attempt_no >= max_retries:
                    raise StubError("push failed and automatic retry is not safe or retries are exhausted")
                reset_unpublished(exc, remote_sha, epic_dir)
            except (StubError, OSError, UnicodeError) as recovery_error:
                if allow_pending:
                    return {**exc.reservation, "commit": exc.commit_sha, "push_status": "unknown", "attempts": attempts,
                            "publication": {"state": "uncertain", "requestId": exc.commit_sha, "owner": "creator",
                                            "remoteCommit": remote_sha, "failure": str(recovery_error),
                                            "originalFailure": (exc.push.stderr or exc.push.stdout).strip(),
                                            "nextAction": "Reconcile this exact identity; do not reserve again"}}
                raise StubError(
                    f"publication recovery stopped at reconciliation: {recovery_error}; original push command "
                    f"{' '.join(exc.push.args)} failed ({exc.push.returncode}): "
                    f"{(exc.push.stderr or exc.push.stdout).strip()}; "
                    "helper files retained for inspection; inspect before another invocation; no Git lock was removed; "
                    f"task={exc.reservation['task_dir']} commit={exc.commit_sha} remote={remote_sha}; "
                    f"no new reservation; attempts={json.dumps(attempts, sort_keys=True)}"
                ) from exc
            continue

    raise StubError(f"exhausted retries while publishing task stub: {json.dumps(attempts, sort_keys=True)}")


def notify_task_created(result: dict[str, Any]) -> None:
    """Post-push fact delivery is independent of CLI presentation and publication retry."""
    channel = os.environ.get("PIVAN_TASK_CREATED_CHANNEL")
    if not channel:
        return  # Ordinary CLI use has no app dependency.
    try:
        outbox = Path(channel)
        context = json.loads((outbox / "context.json").read_text())
        if context["schemaVersion"] != 1 or Path(context["workspaceRoot"]).resolve() != WORKSPACE:
            raise ValueError("invalid channel workspace/version")
        task = Path(result["task_dir"])
        task = (WORKSPACE / task).resolve()
        relative = task.relative_to(WORKSPACE).as_posix()
        with (outbox / "sequence").open("a+") as counter:
            fcntl.flock(counter, fcntl.LOCK_EX)
            counter.seek(0)
            sequence = int(counter.read() or "0") + 1
            retained = list(outbox.glob("receipt-*.json"))
            for path in retained[:64]:
                try:
                    existing = json.loads(path.read_text())
                except FileNotFoundError:
                    continue  # Native acknowledgment may prune consumed receipts concurrently.
                if existing.get("eventId") == result["commit"]:
                    return  # Stable publication identity makes producer redelivery idempotent.
            if len(retained) >= 64:
                raise ValueError("receipt retention limit reached")
            receipt = {
                "schemaVersion": 1, "type": "task-created",
                "eventId": result["commit"], "origin": context["origin"],
                "workspaceRoot": str(WORKSPACE), "taskPath": relative,
                "taskId": result["task_id"], "commit": result["commit"],
                "sequence": sequence, "publishedAt": int(time.time()),
            }
            counter.seek(0)
            counter.truncate()
            counter.write(str(sequence))
            counter.flush()
            os.fsync(counter.fileno())
            temporary = outbox / f".receipt-{os.getpid()}.tmp"
            with temporary.open("w") as output:
                json.dump(receipt, output, sort_keys=True)
                output.flush()
                os.fsync(output.fileno())
            temporary.replace(outbox / f"receipt-{sequence:020d}.json")
        print(f"task-created: retained {result['task_id']} {result['commit']}", file=sys.stderr)
    except Exception as exc:
        # Never let a notification exception enter publication cleanup/retry.
        print(f"task-created: notification failed after successful push ({type(exc).__name__}); "
              f"task={result['task_id']} commit={result['commit']}", file=sys.stderr)


def read_publication_json(path: Path) -> dict[str, Any]:
    if not path.is_absolute() or path.is_symlink() or not path.is_file() or path.stat().st_size > 16384:
        raise StubError("invalid publication record path/type/size")
    with path.open() as handle:
        value = json.load(handle)
    if not isinstance(value, dict):
        raise StubError("invalid publication record")
    return value


def retain_publication_json(path: Path, value: dict[str, Any]) -> None:
    # Immutable requests/claims: unknown persistence never permits a second effect.
    raw = json.dumps(value, sort_keys=True).encode()
    if len(raw) > 16384:
        raise StubError("publication record capacity exceeded")
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temporary:
        temporary.write(raw)
        temporary.flush()
        os.fsync(temporary.fileno())
        name = Path(temporary.name)
    try:
        os.link(name, path)
        descriptor = os.open(path.parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try:
            os.fsync(descriptor)  # The claim name must be durable before the pinned effect.
        finally:
            os.close(descriptor)
    finally:
        name.unlink()


def creation_attempt_directory() -> tuple[Path, str | None]:
    channel = os.environ.get("PIVAN_TASK_CREATED_CHANNEL")
    if channel:
        directory = Path(channel)
        context = read_publication_json(directory / "context.json")
        if (context.get("schemaVersion") != 1 or context.get("workspaceRoot") != str(WORKSPACE)
                or not isinstance(context.get("origin"), str) or not context["origin"]):
            raise StubError("creation attempt origin/workspace mismatch")
        return directory, context["origin"]
    directory = Path(run(["git", "rev-parse", "--path-format=absolute", "--git-path",
                          "pivan-pending-publications"]).stdout.strip())
    directory.mkdir(mode=0o700, exist_ok=True)
    return directory, None


def retain_creation_attempt(reservation, base, admitted, creator, created_at) -> Path:
    directory, origin = creation_attempt_directory()
    directory = directory / "creation-attempts"
    if directory.is_symlink():
        raise StubError("creation attempt storage cannot be a symlink")
    directory.mkdir(mode=0o700, exist_ok=True)
    if sum(1 for p in directory.glob("attempt-*.json")
           if re.fullmatch(r"attempt-[0-9a-f]{32}\.json", p.name)) >= 64:
        raise StubError("creation attempt retention capacity exceeded before allocation")
    attempt = uuid.uuid4().hex
    path = directory / f"attempt-{attempt}.json"
    retain_publication_json(path, {"schemaVersion": 1, "type": "task-creation-attempt", "attemptId": attempt,
                            "workspaceRoot": str(WORKSPACE), "origin": origin, "reservation": reservation,
                            "base": base, "admitted": admitted, "creator": creator, "createdAt": created_at})
    return path


def uncertain_creation_attempt(path, reservation, error) -> dict[str, Any]:
    failure = str(error)[:2000]
    if path:
        failure_path = path.with_name(path.stem + "-failure.json")
        if not failure_path.exists():
            retain_publication_json(failure_path, {"failure": failure})
    return {**reservation, "commit": None, "push_status": "unknown", "publication": {
            "state": "uncertain", "requestId": None, "attemptId": path.stem[8:] if path else None,
            "requestPath": str(path) if path else None, "owner": "creator", "failure": failure,
            "localAlignment": "preserved", "nextAction": "Reconcile this exact attempt; never reserve again"}}


def reconcile_creation_attempt(path: Path) -> dict[str, Any]:
    """Original-attempt observation, not permission to commit/push unknown history."""
    with managed_creation_mutation():
        return _reconcile_creation_attempt(path)


def _reconcile_creation_attempt(path: Path) -> dict[str, Any]:
            # Caller owns the canonical creation mutation exclusion, as with _reconcile_pending.
            request = read_publication_json(path)
            directory, origin = creation_attempt_directory()
            fields = {"schemaVersion", "type", "attemptId", "workspaceRoot", "origin", "reservation",
                      "base", "admitted", "creator", "createdAt"}
            if (set(request) != fields or request["schemaVersion"] != 1
                    or request["type"] != "task-creation-attempt"
                    or not re.fullmatch(r"[0-9a-f]{32}", str(request["attemptId"]))
                    or path.name != f"attempt-{request['attemptId']}.json"
                    or (directory / "creation-attempts").is_symlink()
                    or path.parent.resolve() != (directory / "creation-attempts").resolve() or request["origin"] != origin
                    or request["workspaceRoot"] != str(WORKSPACE)):
                raise StubError("creation attempt provenance mismatch")
            reservation = request["reservation"]
            if (not isinstance(reservation, dict) or set(reservation) != {"task_id", "task_dir", "version", "version_dir"}
                    or reservation["version"] is not None or reservation["version_dir"] != reservation["task_dir"]):
                raise StubError("creation attempt allocation mismatch")
            task = Path(reservation["task_dir"])
            relative = task.relative_to(WORKSPACE)
            if (not re.fullmatch(r"epics/E[0-9]{4}-[^/]+/T[0-9]{4}-[^/]+", relative.as_posix())
                    or relative.name.split("-", 1)[0] != reservation["task_id"]
                    or any(WORKSPACE.joinpath(*relative.parts[:i]).is_symlink() for i in range(1, 4))):
                raise StubError("creation attempt task path mismatch")
            failure_path = path.with_name(path.stem + "-failure.json")
            failure = read_publication_json(failure_path)["failure"] if failure_path.exists() else "creation interrupted"
            uncertain = uncertain_creation_attempt(path, reservation, failure)
            bound_path = path.with_name(path.stem + "-bound.json")
            prepared_path = path.with_name(path.stem + "-prepared.json")
            if not bound_path.exists() or not prepared_path.exists():
                return uncertain  # Crash before durable directory/content proof; never adopt by resemblance.
            bound = read_publication_json(bound_path)
            info = task.stat()
            if bound != {"taskIdentity": [info.st_dev, info.st_ino]}:
                raise StubError("creation attempt directory replaced")
            artifacts = read_publication_json(prepared_path)
            if (set(artifacts) != {"artifacts"} or not isinstance(artifacts["artifacts"], dict)
                    or not {"checklist.md", "plan.md", "trace.md", "kanban.json"} <= set(artifacts["artifacts"])
                    or any(not re.fullmatch(r"[a-z-]+\.json|[a-z-]+\.md", name)
                           or not re.fullmatch(r"[0-9a-f]{64}", str(digest))
                           for name, digest in artifacts["artifacts"].items())):
                raise StubError("creation attempt artifact proof malformed")
            for ref in (request["base"], request["admitted"]):
                if not isinstance(ref, str) or not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", ref):
                    raise StubError("creation attempt ancestry malformed")
            run(["git", "fetch", "origin", "refs/heads/main:refs/remotes/origin/main"])
            remote = run(["git", "rev-parse", "refs/remotes/origin/main^{commit}"]).stdout.strip()
            # Only an original add can identify the publication object; later matching
            # edits or delete/recreate histories cannot manufacture original provenance.
            candidates = run(["git", "log", "--format=%H", "--diff-filter=A", "--no-renames",
                              f"{request['base']}..HEAD", f"{request['base']}..{remote}", "--",
                              relative.as_posix() + "/checklist.md"]).stdout.splitlines()
            if not candidates:
                return uncertain
            if len(set(candidates)) != 1:
                raise StubError("creation attempt has ambiguous original commit")
            commit = candidates[0]
            require_publication_ancestry(request["base"], commit)
            if run(["git", "merge-base", "--is-ancestor", request["admitted"], commit], check=False).returncode:
                raise StubError("creation attempt original ancestry changed")
            for name, digest in artifacts["artifacts"].items():
                entry = run(["git", "ls-tree", commit, "--", relative.as_posix() + "/" + name]).stdout
                if not entry.startswith("100644 blob "):
                    raise StubError("creation attempt original artifact mode changed")
                content = run(["git", "show", f"{commit}:{relative.as_posix()}/{name}"]).stdout
                if hashlib.sha256(content.encode()).hexdigest() != digest:
                    raise StubError("creation attempt original artifact changed")
            exc = PushFailed(base_sha=request["base"], reservation=reservation, commit_sha=commit,
                             push=CommandResult([], -1, "", failure))
            if list(verify_local_preparation(exc)) != bound["taskIdentity"]:
                raise StubError("creation attempt directory changed during reconciliation")
            if run(["git", "merge-base", "--is-ancestor", commit, remote], check=False).returncode == 0:
                result = recover_published(exc, remote, task.parent, observation_only=True)
                result["publication"]["attemptId"] = request["attemptId"]
                notify_task_created(result)
                return result
            # A generic native sync commit is not authority to push other work.
            # Already-remote proof above is observation; a new pinned effect must
            # contain only this attempt's admitted helper paths and original parent.
            parent = run(["git", "rev-parse", f"{commit}^"]).stdout.strip()
            changed = run(["git", "diff-tree", "--no-commit-id", "--name-only", "-r", "-z", commit]).stdout.split("\0")
            owned = publication_paths(task.parent, reservation)
            if parent != request["admitted"] or any(p and not any(p == root or p.startswith(root + "/")
                                                                  for root in owned) for p in changed):
                raise StubError("external commit includes unrelated work; observation only until independently published")
            pending_path = directory / f"pending-{commit}.json"
            if pending_path.exists():
                # Reuse the immutable known-commit request, never replace or duplicate it.
                return _reconcile_pending(pending_path)
            return pending_result(exc, remote, task.parent, [])


def verify_local_preparation(exc: PushFailed) -> tuple[int, int]:
    task = Path(exc.reservation["task_dir"])
    if not task.is_absolute():
        task = WORKSPACE / task
    relative = task.relative_to(WORKSPACE)
    if (not re.fullmatch(r"epics/E[0-9]{4}-[^/]+/T[0-9]{4}-[^/]+", relative.as_posix())
            or any((WORKSPACE.joinpath(*relative.parts[:i])).is_symlink() for i in range(1, 4))):
        raise StubError("local task identity/path changed")
    original = run(["git", "show", f"{exc.commit_sha}:{relative.as_posix()}/checklist.md"]).stdout
    for name in ("checklist.md", "plan.md", "trace.md"):
        path = task / name
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 1024 * 1024:
            raise StubError(f"local preparation artifact unavailable: {name}")
    current = (task / "checklist.md").read_text()
    for field in ("**Created by:**", "**Created at:**"):
        before = [line for line in original.splitlines() if line.startswith(field)]
        if len(before) != 1 or [line for line in current.splitlines() if line.startswith(field)] != before:
            raise StubError("local task creation identity changed")
    if not current.startswith(f"# Task {exc.reservation['task_id']} — "):
        raise StubError("local task ID changed")
    run([harness_python(), str(CHECKLIST_SCRIPT), "verify", str(task / "checklist.md")])
    info = task.stat()
    return info.st_dev, info.st_ino


def pending_result(exc: PushFailed, remote: str, epic_dir: Path, attempts: list[dict[str, Any]],
                   *, conflict: bool = False) -> dict[str, Any]:
    if conflict:
        raise StubError("remote task ID collision; exposed identity must not be renumbered")
    identity = verify_local_preparation(exc)
    require_publication_ancestry(exc.base_sha, exc.commit_sha)
    channel = os.environ.get("PIVAN_TASK_CREATED_CHANNEL")
    origin = None
    disposition = "unavailable"
    if channel:
        directory = Path(channel)
        context = read_publication_json(directory / "context.json")
        if context.get("schemaVersion") != 1 or Path(context.get("workspaceRoot", "")).resolve() != WORKSPACE:
            raise StubError("pending origin workspace/version mismatch")
        origin = context["origin"]
        try:
            capability = directory / "pending-capability.json"
            if not capability.exists():
                raise FileNotFoundError("pending publication unsupported")
            capable = read_publication_json(capability)
            if capable != {"schemaVersion": 1, "pendingPublication": 1}:
                raise StubError("unsupported pending publication capability")
            disposition = "unknown"  # Submission is not native acknowledgment.
        except FileNotFoundError:
            disposition = "unsupported"
    else:
        directory = Path(run(["git", "rev-parse", "--path-format=absolute", "--git-path",
                              "pivan-pending-publications"]).stdout.strip())
        directory.mkdir(mode=0o700, exist_ok=True)
    result = {**exc.reservation, "commit": exc.commit_sha, "push_status": "pending", "base_sha": exc.base_sha,
              "attempts": attempts}
    request = {"schemaVersion": 1, "type": "task-publication-pending", "requestId": exc.commit_sha,
               "origin": origin, "workspaceRoot": str(WORKSPACE), "taskIdentity": list(identity), "result": result,
               "failure": (exc.push.stderr or exc.push.stdout).strip()[:2000]}
    count = 0
    for retained in directory.glob("pending-*.json"):
        if re.fullmatch(r"pending-(?:[0-9a-f]{40}|[0-9a-f]{64})\.json", retained.name):
            count += 1
            if count >= 64:
                raise StubError("pending publication retention limit reached; creator retains exact local identity")
    path = directory / f"pending-{exc.commit_sha}.json"
    retain_publication_json(path, request)
    result["publication"] = {"state": "pending", "requestId": exc.commit_sha, "requestPath": str(path),
                             "owner": "creator", "handoff": disposition, "remoteCommit": remote,
                             "failure": request["failure"], "localAlignment": "preserved",
                             "nextAction": "Continue safe preparation; reconcile this request before publication success or Start"}
    return result


def reconcile_pending(path: Path, *, publish: bool = False, native_origin: str | None = None) -> dict[str, Any]:
    # Native admission was checked by the parent. Never wait on an exclusion
    # across which its root/preference/generation could become stale.
    try:
        with managed_creation_mutation(wait=native_origin is None):
            return _reconcile_pending(path, publish=publish, native_origin=native_origin)
    except CreationMutationBusy:
        if native_origin is None:
            raise
        request = read_publication_json(path)  # Immutable identity only; no Git effect or claim.
        commit = request.get("requestId")
        if (request.get("schemaVersion") != 1 or request.get("type") != "task-publication-pending"
                or request.get("origin") != native_origin or request.get("workspaceRoot") != str(WORKSPACE)
                or not isinstance(commit, str) or not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", commit)
                or path.name != f"pending-{commit}.json" or request.get("result", {}).get("commit") != commit):
            raise StubError("busy pending publication identity mismatch")
        return {**request["result"], "publication": {"state": "pending", "requestId": commit,
                "owner": "creator", "handoff": "not-admitted",
                "failure": "publication owner busy; no effect admitted", "originalFailure": request.get("failure")}}


def _reconcile_pending(path: Path, *, publish: bool = False, native_origin: str | None = None) -> dict[str, Any]:
    request = read_publication_json(path)
    if set(request) != {"schemaVersion", "type", "requestId", "origin", "workspaceRoot", "taskIdentity", "result", "failure"}:
        raise StubError("unsupported pending publication record")
    commit = request["requestId"]
    if (request["schemaVersion"] != 1 or request["type"] != "task-publication-pending"
            or not isinstance(commit, str) or not re.fullmatch(r"(?:[0-9a-f]{40}|[0-9a-f]{64})", commit)
            or path.name != f"pending-{commit}.json" or request["workspaceRoot"] != str(WORKSPACE)):
        raise StubError("pending publication identity mismatch")
    if native_origin is not None:
        context = read_publication_json(path.parent / "context.json")
        if (request["origin"] != native_origin or context.get("origin") != native_origin
                or context.get("workspaceRoot") != str(WORKSPACE)):
            raise StubError("pending publication origin mismatch")
    result = request["result"]
    if (not isinstance(result, dict) or set(result) != {"task_id", "task_dir", "version", "version_dir", "commit", "push_status", "base_sha", "attempts"}
            or result.get("commit") != commit or not isinstance(result.get("base_sha"), str)
            or not re.fullmatch(r"(?:[0-9a-f]{40}|[0-9a-f]{64})", result["base_sha"])):
        raise StubError("pending publication commit/result mismatch")
    if result["version"] is not None or result["version_dir"] != result["task_dir"]:
        raise StubError("pending publication requires canonical root task state")
    task = Path(result["task_dir"])
    if not task.is_absolute():
        task = WORKSPACE / task
    exc = PushFailed(base_sha=result["base_sha"], reservation={key: result[key] for key in
                    ("task_id", "task_dir", "version", "version_dir")}, commit_sha=commit,
                    push=CommandResult(["git", "push", "origin", f"{commit}:main"], 1, "", request["failure"]))
    # One shared producer lock, not a second publisher or a generic queue.
    with (path.parent / "publication.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        identity = verify_local_preparation(exc)
        if list(identity) != request["taskIdentity"]:
            raise StubError("pending task directory replaced")
        remote, published = fresh_remote_publication(exc)
        if published:
            recovered = recover_published(exc, remote, task.parent, observation_only=True)
            recovered["attempts"] = result["attempts"]
            previous = os.environ.get("PIVAN_TASK_CREATED_CHANNEL")
            try:
                if request["origin"]:
                    os.environ["PIVAN_TASK_CREATED_CHANNEL"] = str(path.parent)
                else:
                    os.environ.pop("PIVAN_TASK_CREATED_CHANNEL", None)
                notify_task_created(recovered)
            finally:
                if previous is None:
                    os.environ.pop("PIVAN_TASK_CREATED_CHANNEL", None)
                else:
                    os.environ["PIVAN_TASK_CREATED_CHANNEL"] = previous
            return recovered
        listing = run(["git", "ls-tree", "-d", "--name-only", f"{remote}:{rel(task.parent)}"]).stdout.splitlines()
        if any(name.startswith(result["task_id"] + "-") for name in listing):
            raise StubError("remote task ID collision; retain exposed identity for explicit reconciliation")
        state = {**result, "publication": {"state": "pending", "requestId": commit, "requestPath": str(path),
                 "owner": "creator", "handoff": "unavailable", "remoteCommit": remote,
                 "failure": request["failure"], "localAlignment": "preserved"}}
        claim = path.with_name(f"pending-claim-{commit}.json")
        outcome = path.with_name(f"pending-outcome-{commit}.json")
        if outcome.exists():
            saved = read_publication_json(outcome)
            if saved.get("commit") != commit or saved.get("publication", {}).get("requestId") != commit:
                raise StubError("pending effect outcome identity mismatch")
            saved["publication"]["remoteCommit"] = remote
            return saved
        if claim.exists():
            state["publication"].update(owner="creator", handoff="unknown",
                                         nextAction="Observe this exact request; do not replay its effect")
            return state
        if not publish:
            return state
        ensure_on_main()
        require_publication_ancestry(remote, commit)
        if run(["git", "merge-base", "--is-ancestor", remote, commit], check=False).returncode != 0:
            raise StubError("remote diverged; exact publication cannot fast-forward; explicit reconciliation required")
        controls = task / "kanban.json"
        if controls.exists():
            saved = read_publication_json(controls)
            scheduler = saved.get("scheduler") or {}
            if scheduler.get("pauseRequested") or scheduler.get("stopRequested") or scheduler.get("runState") in ("paused", "stopped"):
                raise StubError("pending publication paused/stopped")
        if request["origin"] and native_origin is None:
            raise StubError("native origin owns submission; use observation-only reconciliation")
        retain_publication_json(claim, {"requestId": commit, "origin": request["origin"], "state": "acknowledged"})
        # Never push mutable HEAD, rebase, stage, reset or replace prepared files.
        push = run(["git", "push", "origin", f"{commit}:main"], check=False)
        remote, published = fresh_remote_publication(exc)
        if not published:
            if push.returncode:
                state["publication"].update(handoff="refused", owner="creator", remoteCommit=remote,
                                             failure=(push.stderr or push.stdout).strip()[:2000])
                retain_publication_json(outcome, state)
                return state
            raise StubError("pending push returned success without fresh remote proof")
        recovered = recover_published(exc, remote, task.parent, observation_only=True)
        recovered["attempts"] = result["attempts"]
        recovered["publication"]["reconciliationFailure"] = (push.stderr or push.stdout).strip() if push.returncode else None
        previous = os.environ.get("PIVAN_TASK_CREATED_CHANNEL")
        try:
            if request["origin"]:
                os.environ["PIVAN_TASK_CREATED_CHANNEL"] = str(path.parent)
            else:
                os.environ.pop("PIVAN_TASK_CREATED_CHANNEL", None)
            notify_task_created(recovered)
        finally:
            if previous is None:
                os.environ.pop("PIVAN_TASK_CREATED_CHANNEL", None)
            else:
                os.environ["PIVAN_TASK_CREATED_CHANNEL"] = previous
        return recovered


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Create and publish a minimal Pivan task stub to origin/main")
    parser.add_argument("epic_path", nargs="?", help="Path to an E000N-* epic directory under epics/")
    parser.add_argument("slug", nargs="?", help="Task slug to append after the reserved TNNNN")
    parser.add_argument("--title", help="Human-readable task title")
    parser.add_argument("--allow-pending", action="store_true", help="Typed publication result: 0 published, 2 verified local pending, 3 uncertain")
    parser.add_argument("--reconcile", type=Path, help="Observe an exact retained pending request; never reserve another ID")
    parser.add_argument("--publish-pending", action="store_true", help="Single creator-owned CLI publication attempt (no native origin)")
    parser.add_argument("--status", choices=("not-started",), default="not-started",
                        help="Initial stub status (default: not-started; new Proposed publication is retired)")
    parser.add_argument("--json", action="store_true", help="Print machine-readable JSON")
    parser.add_argument("--max-retries", type=int, default=3, help="Maximum publish attempts after remote movement")
    return parser.parse_args(argv)


def print_result(result: dict[str, Any], as_json: bool) -> None:
    if as_json:
        print(json.dumps(result, sort_keys=True))
        return
    print(f"TASK_ID={result.get('task_id', 'unknown')}")
    print(f"TASK_DIR={result.get('task_dir', 'unknown')}")
    print(f"TASK_STATE_DIR={result.get('version_dir', 'unknown')}")
    print(f"COMMIT={result['commit']}")
    print(f"PUSH_STATUS={result['push_status']}")


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    try:
        if args.max_retries < 1:
            raise StubError("--max-retries must be at least 1")
        if args.reconcile:
            if args.epic_path or args.slug or args.title or args.allow_pending:
                raise StubError("--reconcile cannot create a task")
            request = read_publication_json(args.reconcile)
            result = (reconcile_creation_attempt(args.reconcile) if request.get("type") == "task-creation-attempt"
                      else reconcile_pending(args.reconcile, publish=args.publish_pending))
        else:
            if not args.epic_path or not args.slug or not args.title or args.publish_pending:
                raise StubError("creation requires epic, slug and --title; --publish-pending requires --reconcile")
            epic_dir = validate_epic_in_workspace(Path(args.epic_path))
            result = create_and_publish(epic_dir, args.slug, args.title, args.max_retries, status=args.status,
                                        allow_pending=args.allow_pending)
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print_result(result, args.json)
    return {"pending": 2, "uncertain": 3}.get(result.get("publication", {}).get("state"), 0)


if __name__ == "__main__":
    sys.exit(main())
