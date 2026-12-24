from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
import hashlib
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import time

from task_stub_rules import StubError, changed_inputs, owns_path, safe_commit_acquisition_trace


INDEX_LOCK_CONTEXT = (
    "The workspace index is shared with other Git operations, including Pivan native sync when enabled; "
    "lock owner unknown. No Git lock was removed."
)


class CreationMutationBusy(StubError):
    pass


class CommitSafetyError(StubError):
    pass


@dataclass
class CommandResult:
    args: list[str]
    returncode: int
    stdout: str
    stderr: str


def run_command(workspace: Path, args: list[str], *, check: bool = True, env: dict[str, str] | None = None) -> CommandResult:
    proc = subprocess.run(
        args,
        cwd=workspace,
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
def managed_creation_mutation(workspace: Path, run, *, wait: bool = True):
    from git_mutation_lock import BACKGROUND, GIT_MUTATION_WAIT, GitMutationBusy, GitMutationUnsafe, git_mutation
    common = Path(run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout.strip())
    try:
        with git_mutation(common, anchor=workspace, wait=GIT_MUTATION_WAIT if wait else BACKGROUND):
            yield
    except GitMutationBusy as error:
        raise CreationMutationBusy(str(error)) from error
    except GitMutationUnsafe as error:
        raise StubError(str(error)) from error


def is_index_lock_contention(result: CommandResult) -> bool:
    return result.returncode == 128 and re.match(
        r"\Afatal: Unable to create '([^\r\n]+/index\.lock)': File exists\.?(?:\r?\n|\Z)",
        result.stderr,
    ) is not None


class IndexLockRecovery:

    def __init__(self, run, report, *, clock=time.monotonic, sleep=time.sleep):
        self.run = run
        self.report = report
        self.clock = clock
        self.sleep = sleep
        self.remaining = 10.0

    def wait_before_initial_sync(self, lock: Path, verify) -> None:
        started = self.clock()
        delay = 0.1
        waits = 0
        try:
            while os.path.lexists(lock):
                remaining = self.remaining - (self.clock() - started)
                if remaining <= 0:
                    raise StubError(f"initial sync recovery exhausted (10s invocation budget, {waits} waits): {lock}")
                wait = min(delay, remaining)
                self.report(f"initial sync: waiting {wait:.2f}s before merge for index-lock contention "
                      f"({remaining:.2f}s recovery budget left)")
                if waits == 0:
                    self.report(INDEX_LOCK_CONTEXT)
                self.sleep(wait)
                waits += 1
                if self.clock() - started >= self.remaining:
                    raise StubError(f"initial sync recovery exhausted (10s invocation budget, {waits} waits): {lock}")
                delay = min(delay * 2, 1.0)
            verify()
            if self.clock() - started >= self.remaining:
                raise StubError("initial sync recovery exhausted during input revalidation; merge not attempted")
            self.report(f"initial sync recovery continued after {waits} waits; unchanged inputs; merge not yet attempted")
        finally:
            self.remaining = max(0.0, self.remaining - (self.clock() - started))

    def stage(self, paths: list[str]) -> None:
        args = ["git", "add", "--", *paths]
        env = {**os.environ, "LC_ALL": "C"}
        self.recover(args, lambda: self.run(args, check=False, env=env), "staging")

    def recover(self, args, invoke, operation, before_retry=lambda: None) -> None:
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
                    self.report(INDEX_LOCK_CONTEXT)
                remaining = self.remaining - (self.clock() - started)
                if remaining > 0:
                    wait = min(delay, remaining)
                    self.report(f"git index-lock contention: retrying {operation} in {wait:.2f}s "
                          f"({remaining:.2f}s recovery budget left)")
                    self.sleep(wait)
                if self.clock() - started >= self.remaining:
                    raise StubError(
                        f"git index-lock recovery exhausted (10s invocation budget, {retries} {operation} retries): "
                        f"{' '.join(args)}\n{result.stderr.strip()}\n"
                        "Let the owning Git operation finish; inspect HEAD, index and any retained helper paths "
                        "before another invocation; no Git lock was removed."
                    )
                before_retry()
                if self.clock() - started >= self.remaining:
                    continue
                retries += 1
                result = invoke()
                delay = min(delay * 2, 1.0)
            if retries:
                self.report(f"{operation} recovery continued after {retries} retries")
        finally:
            if started is not None:
                self.remaining = max(0.0, self.remaining - (self.clock() - started))



class CommitInputs:

    def __init__(self, workspace: Path, run, paths: list[str]):
        self.workspace = workspace
        self.run = run
        self.paths = paths
        self.index = Path(run(["git", "rev-parse", "--path-format=absolute", "--git-path", "index"]).stdout.strip())
        self.original = self.snapshot()

    def snapshot(self):
        try:
            head = self.run(["git", "rev-parse", "HEAD"]).stdout.strip()
            ref = self.run(["git", "symbolic-ref", "-q", "HEAD"], check=False).stdout.strip()
            index = hashlib.sha256(self.index.read_bytes()).digest()
            files = {}
            for relative in self.paths:
                root = self.workspace / relative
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
        changed = changed_inputs(("HEAD", "HEAD ref", "index", "helper content"), self.original, current)
        if changed:
            raise CommitSafetyError("task-stub commit recovery refused: changed " + ", ".join(changed))



class InitialSyncInputs:

    def __init__(self, workspace: Path, run, index: Path):
        self.workspace = workspace
        self.run = run
        self.index = index
        self.original = self.snapshot()

    def snapshot(self):
        env = {**os.environ, "GIT_OPTIONAL_LOCKS": "0"}
        files = {}
        paths = self.run(["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"], env=env).stdout
        for relative in paths.split("\0"):
            if not relative:
                continue
            path = self.workspace / relative
            try:
                mode = path.lstat().st_mode
                if stat.S_ISLNK(mode):
                    content = os.readlink(path)
                elif stat.S_ISREG(mode):
                    content = hashlib.sha256(path.read_bytes()).digest()
                elif stat.S_ISDIR(mode):
                    content = None
                else:
                    raise StubError(f"unsupported initial-sync input: {relative}")
                files[relative] = (mode, content)
            except FileNotFoundError:
                files[relative] = None
        return (
            self.run(["git", "rev-parse", "HEAD"]).stdout.strip(),
            self.run(["git", "symbolic-ref", "-q", "HEAD"]).stdout.strip(),
            self.run(["git", "rev-parse", "origin/main"]).stdout.strip(),
            hashlib.sha256(self.index.read_bytes()).digest(),
            files,
        )

    def verify(self):
        changed = changed_inputs(("HEAD", "HEAD ref", "origin/main", "index", "worktree content"),
                                 self.original, self.snapshot())
        if changed:
            raise StubError("initial sync recovery unsafe: changed " + ", ".join(changed))



def commit_with_recovery(workspace: Path, run, args: list[str], paths: list[str], recovery: IndexLockRecovery) -> str:
    inputs = CommitInputs(workspace, run, paths)

    def attempt():
        with tempfile.TemporaryDirectory(prefix="pivan-commit-trace-") as directory:
            trace = Path(directory) / "events.jsonl"
            env = {**os.environ, "LC_ALL": "C", "GIT_TRACE2_EVENT": str(trace),
                   "GIT_TRACE2_EVENT_NESTING": "10"}
            try:
                result = run(args, check=False, env=env)
            except Exception as exc:
                raise CommitSafetyError(f"task-stub commit outcome could not be observed: {exc}") from exc
            if result.returncode:
                try:
                    evidence = trace.read_text() if trace.stat().st_size <= 1024 * 1024 else ""
                except (OSError, UnicodeError):
                    evidence = ""
                if not safe_commit_acquisition_trace(evidence, result.stderr,
                                                     contention=is_index_lock_contention(result)):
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
        inputs.verify()
        raise
    try:
        head = run(["git", "rev-parse", "HEAD"]).stdout.strip()
        parent = run(["git", "rev-parse", f"{head}^"], check=False).stdout.strip()
        changed = run(["git", "diff-tree", "--no-commit-id", "--name-only", "-r", "-z", head]).stdout.split("\0")
        unexpected = [p for p in changed if p and not owns_path(p, paths)]
        if parent != inputs.original[0] or unexpected:
            raise StubError("unexpected HEAD parent or committed paths")
        return head
    except StubError as exc:
        raise CommitSafetyError(f"task-stub commit outcome ambiguous; publication refused: {exc}") from exc
