#!/usr/bin/env python3
"""Explicit, exact-path workspace maintenance publication; never automatic sync.

Approval and maintenance suitability belong to the operator/LLM conversation.
This command enforces effect boundaries, not a semantic authorization classifier.
"""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import signal
import stat
import subprocess
import sys
import tempfile
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import managed_tools
from workspace_mutation import mutation

MARKER = "Pivan-Workspace-Publish: "
SHA = re.compile(r"[0-9a-f]{40}(?:[0-9a-f]{24})?\Z")


class Refusal(ValueError):
    pass


class Publisher:
    def __init__(self, workspace):
        self.root = Path(workspace)
        self.operations = []
        self.commit = None
        self.created = False
        self.uncertain = False
        self.push_attempted = False
        self.index_reconciled = False
        self.failure = None
        self.remote = None
        self.identity = None
        self.env = dict(os.environ, GIT_OPTIONAL_LOCKS="0", GIT_LITERAL_PATHSPECS="1")
        # Context is diagnostic only. Never require or infer task/worker authority.

    def git(self, *args, index=None, check=True, input=None):
        operation = uuid.uuid4().hex
        self.operations.append(operation)
        env = self.env.copy()
        if index is not None:
            env["GIT_INDEX_FILE"] = str(index)
        env = managed_tools.helper_git_environment(env, private_index=index is not None)
        argv = [sys.executable, str(Path(managed_tools.__file__)), "helper-run", "git", operation,
                "-C", str(self.root), "-c", "diff.autoRefreshIndex=false",
                "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", *args]
        child = subprocess.Popen(argv, env=env, stdin=subprocess.PIPE if input is not None else subprocess.DEVNULL,
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
        try:
            stdout, stderr = child.communicate(input, timeout=120)
        except subprocess.TimeoutExpired as error:
            # Settle the owned process group, not just its recorder supervisor.
            self.uncertain = args[0] in {"commit", "push"}
            os.killpg(child.pid, signal.SIGTERM)
            try:
                child.communicate(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(child.pid, signal.SIGKILL)
                child.communicate()
            raise Refusal(f"Git {args[0]} timed out; effect unknown. Observe the original operation before recovery.") from error
        result = subprocess.CompletedProcess(argv, child.returncode, stdout, stderr)
        if check and result.returncode:
            detail = (result.stderr or result.stdout).decode("utf-8", "replace")[:1200]
            raise Refusal(f"Git {args[0]} refused ({result.returncode}): {detail}")
        return result.stdout if check else result

    def text(self, *args):
        return os.fsdecode(self.git(*args)).strip()

    def validate_environment(self):
        for key, value in os.environ.items():
            if value and (key.startswith("GIT_CONFIG") or key in {
                "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE",
                "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE",
                "GIT_SHALLOW_FILE", "GIT_REPLACE_REF_BASE", "GIT_NO_REPLACE_OBJECTS",
                "GIT_GRAFT_FILE", "GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM",
            }):
                raise Refusal(f"Unset {key}; use the exact selected workspace repository.")
        if not self.root.is_absolute() or self.root.resolve() != self.root:
            raise Refusal("Workspace must be an absolute physical path without aliases.")
        for parent in (self.root, *self.root.parents):
            if parent.is_symlink():
                raise Refusal("Symlinked workspace root is unsafe.")
        if not (self.root / ".git").is_dir() or (self.root / ".git").is_symlink():
            raise Refusal("Selected primary workspace requires a real .git directory, not a worktree/alias.")
        if self.text("rev-parse", "--show-toplevel") != str(self.root):
            raise Refusal("Selected workspace must be the exact Git root.")
        directory = Path(self.text("rev-parse", "--absolute-git-dir"))
        if directory != self.root / ".git":
            raise Refusal("Redirected Git metadata is unsafe.")
        for name in ("HEAD", "config", "packed-refs", "refs/heads", "refs/heads/main", "info", "objects/info", "objects/pack"):
            path = directory / name
            if path.is_symlink():
                raise Refusal(f"Unsafe aliased Git metadata: {name}.")
        for path in (directory, directory / "objects", directory / "refs"):
            if path.is_symlink() or not path.is_dir():
                raise Refusal("Unsafe Git metadata directory.")
        if (directory / "shallow").exists() or self.text("for-each-ref", "refs/replace"):
            raise Refusal("Shallow/replaced ancestry cannot prove publication isolation.")
        if (directory / "info/grafts").exists():
            raise Refusal("Grafted ancestry is unsafe.")
        identity = tuple((p.stat().st_dev, p.stat().st_ino) for p in (self.root, directory))
        if self.identity is not None and identity != self.identity:
            raise Refusal("Workspace/Git identity changed.")
        self.identity = identity
        return directory

    def state(self):
        directory = self.validate_environment()
        if self.text("symbolic-ref", "--quiet", "HEAD") != "refs/heads/main":
            raise Refusal("Explicit workspace publication requires main, not a wrong/detached branch.")
        head = self.text("rev-parse", "--verify", "HEAD^{commit}")
        for name in ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge",
                     "rebase-apply", "sequencer", "BISECT_LOG"):
            if os.path.lexists(directory / name):
                raise Refusal(f"Active Git operation: {name}.")
        if self.git("ls-files", "--unmerged", "-z"):
            raise Refusal("Unmerged index is unsafe.")
        if self.git("config", "--get-all", "remote.origin.pushurl", check=False).returncode == 0:
            raise Refusal("Separate push URLs are unsupported; reconcile origin explicitly.")
        urls = self.text("remote", "get-url", "--all", "origin").splitlines()
        if self.text("remote", "get-url", "--push", "--all", "origin").splitlines() != urls:
            raise Refusal("Fetch/push URL rewrite mismatch; reconcile origin explicitly.")
        if len(urls) != 1 or not urls[0] or urls[0].startswith("-"):
            raise Refusal("Require one explicit origin URL.")
        if self.remote is not None and self.remote != urls[0]:
            raise Refusal("Origin URL changed.")
        self.remote = urls[0]
        for key in ("remote.origin.mirror", "push.followTags"):
            configured = self.git("config", "--bool", "--get", key, check=False)
            if configured.returncode not in (0, 1) or configured.stdout.strip() == b"true":
                raise Refusal(f"Unsafe extra publication configuration: {key}.")
        return directory, head

    def remote_head(self):
        # Pin the admitted URL instead of re-resolving a mutable remote name.
        rows = self.text("ls-remote", "--refs", "--", self.remote, "refs/heads/main").splitlines()
        if len(rows) != 1 or rows[0].split()[1:] != ["refs/heads/main"]:
            raise Refusal("Remote main is missing or ambiguous.")
        return rows[0].split()[0]

    def paths(self, paths):
        selected = []
        for value in paths:
            pure = PurePosixPath(value)
            if (not value or pure.is_absolute() or str(pure) != value
                    or any(p in {".", "..", ".git"} for p in pure.parts)
                    or "\x00" in value or "\n" in value or "\r" in value):
                raise Refusal(f"Require concrete literal workspace-relative file paths: {value!r}")
            path = self.root
            for part in pure.parts:
                path = path / part
                if path.is_symlink():
                    raise Refusal(f"Symlinked selection/parent: {value!r}")
                if path != self.root and path.is_dir() and os.path.lexists(path / ".git"):
                    raise Refusal(f"Nested Git target: {value!r}")
            if path.exists() and not path.is_file():
                raise Refusal(f"Directories/nonregular selections are unsupported: {value!r}")
            tracked = self.git("ls-files", "-v", "-z", "--", value)
            if tracked and (tracked[:1] != b"H" or b"\x00" in tracked[:-1]):
                raise Refusal(f"Selected hidden-index flags/ambiguous entry: {value!r}")
            entries = self.git("ls-files", "--stage", "-z", "--", value)
            if entries and entries.split(b" ", 1)[0] not in {b"100644", b"100755"}:
                raise Refusal(f"Selected symlink/gitlink index entry: {value!r}")
            if self.git("check-ignore", "--quiet", "--", value, check=False).returncode == 0:
                raise Refusal(f"Ignored selection: {value!r}")
            if value not in selected:
                selected.append(value)
        if not selected:
            raise Refusal("An explicit nonempty file selection is required.")
        # Global rename evidence, including staged endpoints, must not be path-filtered.
        status = self.git("status", "--porcelain=v1", "-z", "--untracked-files=all").split(b"\x00")
        i = 0
        deleted, untracked = set(), set()
        while i < len(status) and status[i]:
            row = status[i]
            name = os.fsdecode(row[3:])
            endpoints = {name}
            if b"D" in row[:2]:
                deleted.add(name)
            if row[:2] == b"??":
                untracked.add(name)
            if b"R" in row[:2] or b"C" in row[:2]:
                i += 1
                endpoints.add(os.fsdecode(status[i]))
            if endpoints.intersection(selected) and not endpoints.issubset(selected):
                raise Refusal("Rename/copy requires both exact endpoints in the approved selection.")
            i += 1
        if (deleted - set(selected) and untracked.intersection(selected)
                or deleted.intersection(selected) and untracked - set(selected)):
            # Git normally omits unstaged renames to untracked destinations.
            # Intent-to-add in a throwaway index exposes those pairs to Git's
            # ordinary rename detector without staging foreign bytes for commit.
            with tempfile.TemporaryDirectory(prefix="pivan-rename-probe-", dir=self.root / ".git") as temporary:
                probe = Path(temporary) / "index"
                self.git("read-tree", "HEAD", index=probe)
                candidates = sorted(p for p in untracked if (self.root / p).is_file()
                                    and not any(parent.is_symlink() for parent in (self.root / p, *(self.root / p).parents)))
                if candidates:
                    self.git("add", "--intent-to-add", "--pathspec-from-file=-", "--pathspec-file-nul",
                             input=b"".join(os.fsencode(p) + b"\x00" for p in candidates), index=probe)
                changes = self.git("diff", "--name-status", "--find-renames", "-z", "HEAD", index=probe).split(b"\x00")
                position = 0
                while position < len(changes) and changes[position]:
                    kind = changes[position]
                    count = 2 if kind.startswith((b"R", b"C")) else 1
                    endpoints = {os.fsdecode(p) for p in changes[position + 1:position + count + 1]}
                    if count == 2 and endpoints.intersection(selected) and not endpoints.issubset(selected):
                        raise Refusal("Unstaged rename requires both exact endpoints in the approved selection.")
                    position += count + 1
        return selected

    def snapshot(self, selected):
        result = []
        for value in selected:
            # Descriptor-relative no-follow traversal also rejects a parent swapped
            # after path validation; never read through an unsafe alias.
            descriptors = []
            try:
                parent = os.open(self.root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
                descriptors.append(parent)
                parts = PurePosixPath(value).parts
                for part in parts[:-1]:
                    parent = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
                    descriptors.append(parent)
                    try:
                        os.stat(".git", dir_fd=parent, follow_symlinks=False)
                    except FileNotFoundError:
                        pass
                    else:
                        raise Refusal("Nested Git parent changed during selection.")
                fd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
            except FileNotFoundError:
                result.append((value, None))
                continue
            finally:
                for descriptor in reversed(descriptors):
                    os.close(descriptor)
            with os.fdopen(fd, "rb") as stream:
                info = os.fstat(stream.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                    raise Refusal(f"Unsafe selected file: {value!r}")
                digest = hashlib.file_digest(stream, "sha256").hexdigest() if hasattr(hashlib, "file_digest") else hashlib.sha256(stream.read()).hexdigest()
                result.append((value, info.st_dev, info.st_ino, info.st_mode, digest))
        return result

    @contextmanager
    def index_lock(self, directory):
        index, lock = directory / "index", directory / "index.lock"
        with managed_tools.helper_index_interval(self.root, index) as interval:
            fd = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            held = os.fstat(fd)
            interval.acquired(held)
            try:
                yield index, lock, fd
            finally:
                os.close(fd)
                try:
                    current = lock.lstat()
                    if (held.st_dev, held.st_ino) == (current.st_dev, current.st_ino):
                        lock.unlink()
                        interval.release = "unlinked"
                    else:
                        interval.release = "replaced"
                except FileNotFoundError:
                    interval.release = "missing"

    @staticmethod
    def index_bytes(index):
        with os.fdopen(os.open(index, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
            info = os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise Refusal("Unsafe Git index.")
            return stream.read()

    def recoverable_commit(self, commit, selected):
        if not SHA.fullmatch(commit):
            raise Refusal("Recovery requires the full original commit SHA.")
        parents = self.text("rev-list", "--parents", "-n", "1", commit).split()
        if len(parents) != 2:
            raise Refusal("Recovery requires one original commit with exactly one parent.")
        message = self.text("show", "-s", "--format=%B", commit)
        if not re.search(r"(?m)^Pivan-Workspace-Publish: [0-9a-f]{32}$", message):
            raise Refusal("Not an original workspace-publish commit; reconcile via the normal workflow.")
        changed = set(os.fsdecode(p) for p in self.git("diff-tree", "--no-commit-id", "--name-only", "-r", "--no-renames", "-z", commit).split(b"\x00") if p)
        if selected is not None and changed != set(selected):
            raise Refusal("Recovery selection must equal the original commit's exact changed paths.")
        return parents[1]

    def publish(self, selected, message, resume=None, observe=None):
        directory, head = self.state()
        # Acquire the same kernel flock as native/manual/task publication.
        with mutation(self.root, directory, wait=False):
            directory, head = self.state()
            if observe:
                self.commit = observe
                self.recoverable_commit(observe, None)
                remote = self.remote_head()
                return self.observe_remote(remote)
            selected = self.paths(selected)
            inputs = self.snapshot(selected)
            with self.index_lock(directory) as (index, lock, fd):
                original_index = self.index_bytes(index)
                _, head = self.state()
                remote = self.remote_head()
                if resume:
                    self.commit = resume
                    parent = self.recoverable_commit(resume, selected)
                    if head != resume:
                        raise Refusal("HEAD differs from the original commit; no recovery push admitted.")
                    if self.observe_remote(remote)["state"] == "published":
                        return self.result("published", "Remote already contains the original commit; no push repeated.")
                    if remote != parent:
                        raise Refusal("Remote advanced/diverged; reconcile the original commit, do not republish ancestry.")
                else:
                    if head != remote:
                        raise Refusal(f"Unpublished/behind ancestry refused before commit: local={head}, remote={remote}. Reconcile normally.")
                    with tempfile.TemporaryDirectory(prefix="pivan-workspace-publish-", dir=directory) as temporary:
                        private = Path(temporary) / "selected-index"
                        self.git("read-tree", head, index=private)
                        stageable = [p for p in selected if os.path.lexists(self.root / p)
                                     or self.git("ls-files", "-z", "--", p)]
                        if stageable:
                            self.git("add", "--", *stageable, index=private)
                        tree = self.text_with_index(private, "write-tree")
                        if tree == self.text("rev-parse", f"{head}^{{tree}}"):
                            provenance = self.noop_provenance(selected, head)
                            details = "; ".join(
                                f"{item['path']!r}: {item['commit']} — {item['subject']} (confirmed on origin/main)"
                                if item['commit'] else f"{item['path']!r}: history unavailable"
                                for item in provenance
                            )
                            result = self.result("no-op", f"Selected working files equal HEAD; no commit or push created. {details}")
                            result["pathProvenance"] = provenance
                            return result
                        self.recheck(head, index, original_index, selected, inputs)
                        if self.remote_head() != remote:
                            raise Refusal("Remote changed before commit; no commit admitted.")
                        # Whole working file semantics. Real index remains locked and unmodified.
                        try:
                            self.git("commit", "-m", message + "\n\n" + MARKER + uuid.uuid4().hex, index=private)
                        finally:
                            current = self.text("rev-parse", "HEAD")
                            if current != head:
                                self.commit = current
                                self.created = True
                        if not self.commit:
                            raise Refusal("Commit did not create a new HEAD; no push admitted.")
                        if (self.text("rev-list", "--parents", "-n", "1", self.commit).split() != [self.commit, head]
                                or self.text("rev-parse", f"{self.commit}^{{tree}}") != tree):
                            raise Refusal("Commit/hooks changed the admitted tree or ancestry; local effect retained, no push.")
                        self.recheck(self.commit, index, original_index, selected, inputs)
                        reconciled = Path(temporary) / "reconciled-index"
                        reconciled.write_bytes(original_index)
                        self.git("reset", "--quiet", self.commit, "--", *selected, index=reconciled)
                        self.recheck(self.commit, index, original_index, selected, inputs)
                        # Replace only our real index lock; never discard foreign staging.
                        held, named = os.fstat(fd), lock.lstat()
                        if (held.st_dev, held.st_ino) != (named.st_dev, named.st_ino):
                            raise Refusal("Real index lock identity changed; reconciliation refused.")
                        with reconciled.open("rb") as stream:
                            os.fsync(stream.fileno())
                        os.replace(reconciled, index)
                        self.index_reconciled = True
                # Keep the real index lock through push and readback, including after
                # selected-entry reconciliation. A foreign index replacement refuses.
                expected_index = self.index_bytes(index) if self.index_reconciled else original_index
                self.recheck(self.commit, index, expected_index, selected, inputs)
                if self.remote_head() != remote:
                    return self.observe_remote(self.remote_head())
                self.recheck(self.commit, index, expected_index, selected, inputs)
                held, named = os.fstat(fd), lock.lstat()
                if (held.st_dev, held.st_ino) != (named.st_dev, named.st_ino):
                    raise Refusal("Index writer identity changed before push.")
                self.push_attempted = True
                pushed = self.git("push", "--", self.remote, f"{self.commit}:refs/heads/main", check=False)
                if pushed.returncode:
                    self.failure = (pushed.stderr or pushed.stdout).decode("utf-8", "replace")[:1200]
                return self.observe_remote(self.remote_head())

    def noop_provenance(self, selected, head):
        # Admission proved this exact HEAD is remote main; history at that HEAD
        # therefore needs no fetch or second network observation.
        provenance = []
        for path in selected:
            item = {"path": path, "commit": None, "subject": None, "remoteConfirmed": None}
            try:
                history = self.git("log", "-1", "--format=%H%x00%s", head, "--", path).rstrip(b"\n")
                if history:
                    sha, subject = history.split(b"\x00", 1)
                    commit = sha.decode("ascii")
                    if SHA.fullmatch(commit):
                        item.update(commit=commit, subject=subject.decode("utf-8", "replace"), remoteConfirmed=True)
            except (Refusal, OSError, ValueError, UnicodeError):
                pass  # Diagnostic failure must not alter the admitted no-op.
            provenance.append(item)
        return provenance

    def text_with_index(self, index, *args):
        return os.fsdecode(self.git(*args, index=index)).strip()

    def recheck(self, head, index, original_index, selected, inputs):
        if (self.state()[1] != head or self.index_bytes(index) != original_index
                or self.paths(selected) != selected or self.snapshot(selected) != inputs):
            raise Refusal("HEAD/index/approved inputs changed; no further effect admitted.")

    def observe_remote(self, remote):
        if remote == self.commit:
            return self.result("published", "Remote main confirms the original commit.")
        exists = self.git("cat-file", "-e", f"{remote}^{{commit}}", check=False)
        if exists.returncode == 0 and self.git("merge-base", "--is-ancestor", self.commit, remote, check=False).returncode == 0:
            return self.result("published", "Remote main contains the original commit beneath its newer tip.")
        return self.result("pending", "Remote does not confirm the commit. Observe first; resume only the exact original commit after reconciliation.")

    def result(self, state, next_action):
        return {"state": state, "workspace": str(self.root), "commit": self.commit,
                "localCreated": self.created, "pushAttempted": self.push_attempted,
                "indexReconciled": self.index_reconciled, "remote": "origin", "ref": "refs/heads/main",
                "operationIds": list(self.operations), "failure": self.failure, "nextAction": next_action}


HELP = """Commit and push operator-approved exact files in the primary workspace to main,
without a task, worktree or PR. Use only after the operator approved both the edit
and its publication; this command enforces safety boundaries, not that approval.

Examples:
  pivan-harness workspace-publish --message "Fix epic reference" \\
      --path epics/E0005-example/content/reference.md
  pivan-harness workspace-publish --observe <full-sha>    # check an earlier publish
  pivan-harness workspace-publish --resume <full-sha> --path <same paths>   # retry its push

Each --path is one literal file (whole working file); give both ends of a rename.
Refuses if main has unpublished commits, paths are unsafe or another writer is active.

Result JSON "state": published | no-op (exit 0); refused | local | pending | unknown
(exit 3; only published means it reached origin/main). Invalid arguments exit 2.
JSON is indented on a terminal, one line when piped."""


def main(argv=None):
    parser = argparse.ArgumentParser(prog="pivan-harness workspace-publish", description=HELP,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--message", help="Nonempty message; explicitly publish approved whole working files")
    action.add_argument("--observe", metavar="SHA", help="Observe the original marked commit, without commit/push")
    action.add_argument("--resume", metavar="SHA", help="Explicitly retry only the original marked commit, never recommit")
    parser.add_argument("--path", action="append", default=[], help="Literal workspace-relative FILE; repeat for each endpoint")
    args = parser.parse_args(argv)
    if args.message is not None and (not args.message.strip() or "\x00" in args.message or MARKER in args.message):
        parser.error("require a nonempty message without a reserved publication marker")
    if (args.observe and args.path) or (not args.observe and not args.path):
        parser.error("commit/resume require exact --path selections; observe accepts no paths")
    publisher = Publisher(os.environ.get("PIVAN_WORKSPACE_ROOT", ""))
    try:
        result = publisher.publish(args.path, args.message, args.resume, args.observe)
    except (ValueError, OSError) as error:
        # A refused child may nevertheless have committed, e.g. a failing post-commit hook.
        # Never claim rollback/no effect merely because the caller did not receive success.
        result = publisher.result("unknown" if publisher.push_attempted or publisher.uncertain else "local" if publisher.commit else "refused", "Inspect HEAD, original operation records and selected index/files before any retry; never blindly recommit.")
        result["failure"] = ((publisher.failure + "\n" if publisher.failure else "") + str(error))[:2400]
    result["paths"] = args.path
    print(json.dumps(result, ensure_ascii=True, sort_keys=True, indent=2 if sys.stdout.isatty() else None))
    return 0 if result["state"] in {"published", "no-op"} else 3


if __name__ == "__main__":
    raise SystemExit(main())
