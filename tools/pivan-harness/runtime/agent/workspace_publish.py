from __future__ import annotations

from pathlib import Path

from git_mutation_lock import GIT_MUTATION_RETRY, GIT_MUTATION_WAIT, MUTATION, GitMutationBusy, git_mutation, index_writer
import workspace_publish_files as files
import workspace_publish_git as git
import workspace_publish_rules as rules
from workspace_publish_rules import Refusal


class Publisher:
    def __init__(self, workspace):
        self.root = Path(workspace)
        self.session = git.WorkspacePublishGit(self.root)
        self.commit = None
        self.created = False
        self.push_attempted = False
        self.index_reconciled = False
        self.failure = None
        self.remote = None
        self.identity = None

    def lock_target(self):
        git.require_live_git_environment()
        files.validate_root(self.root)
        directory = self.root / ".git"
        identity = files.workspace_identity(self.root, directory)
        if self.identity is not None and identity != self.identity:
            raise Refusal("Workspace/Git identity changed.")
        self.identity = identity
        return directory

    def state(self):
        directory = self.lock_target()
        if git.text(self.session, "rev-parse", "--show-toplevel") != str(self.root):
            raise Refusal("Selected workspace must be the exact Git root.")
        if Path(git.text(self.session, "rev-parse", "--absolute-git-dir")) != directory:
            raise Refusal("Redirected Git metadata is unsafe.")
        files.validate_metadata(directory)
        if files.has_shallow_history(directory) or git.text(self.session, "for-each-ref", "refs/replace"):
            raise Refusal("Shallow/replaced ancestry cannot prove publication isolation.")
        if files.has_grafts(directory):
            raise Refusal("Grafted ancestry is unsafe.")
        rules.require_main(git.text(self.session, "symbolic-ref", "--quiet", "HEAD"))
        head = git.text(self.session, "rev-parse", "--verify", "HEAD^{commit}")
        operation = files.active_git_operation(directory)
        if operation is not None:
            raise Refusal(f"Active Git operation: {operation}.")
        if git.run(self.session, "ls-files", "--unmerged", "-z"):
            raise Refusal("Unmerged index is unsafe.")
        if git.run(self.session, "config", "--get-all", "remote.origin.pushurl", check=False).returncode == 0:
            raise Refusal("Separate push URLs are unsupported; reconcile origin explicitly.")
        urls = git.text(self.session, "remote", "get-url", "--all", "origin").splitlines()
        push_urls = git.text(self.session, "remote", "get-url", "--push", "--all", "origin").splitlines()
        self.remote = rules.require_origin(urls, push_urls, self.remote)
        for key in ("remote.origin.mirror", "push.followTags"):
            configured = git.run(self.session, "config", "--bool", "--get", key, check=False)
            if configured.returncode not in (0, 1) or configured.stdout.strip() == b"true":
                raise Refusal(f"Unsafe extra publication configuration: {key}.")
        return directory, head

    def remote_head(self):
        rows = git.text(self.session, "ls-remote", "--refs", "--", self.remote, "refs/heads/main").splitlines()
        return rules.parse_remote_head(rows)

    def paths(self, paths):
        validated = []
        for value in paths:
            files.validate_path(self.root, value, rules.literal_parts(value))
            rules.require_visible_entry(git.run(self.session, "ls-files", "-v", "-z", "--", value), value)
            rules.require_regular_entry(git.run(self.session, "ls-files", "--stage", "-z", "--", value), value)
            if git.run(self.session, "check-ignore", "--quiet", "--", value, check=False).returncode == 0:
                raise Refusal(f"Ignored selection: {value!r}")
            validated.append(value)
        selected = rules.unique_selection(validated)
        status = git.run(self.session, "status", "--porcelain=v1", "-z", "--untracked-files=all")
        untracked = rules.rename_probe_candidates(git.nul_fields(status), selected)
        if untracked is not None:
            with files.temporary_directory(self.root / ".git", prefix="pivan-rename-probe-") as temporary:
                probe = Path(temporary) / "index"
                git.run(self.session, "read-tree", "HEAD", index=probe)
                candidates = files.probe_candidates(self.root, untracked)
                if candidates:
                    git.run(self.session, "add", "--intent-to-add", "--pathspec-from-file=-", "--pathspec-file-nul",
                                 input=git.encode_paths(candidates), index=probe)
                changes = git.run(self.session, "diff", "--name-status", "--find-renames", "-z", "HEAD", index=probe)
                rules.require_rename_endpoints(git.nul_fields(changes), selected)
        return selected

    def recoverable_commit(self, commit, selected):
        rules.require_recovery_sha(commit)
        parent = rules.recovery_parent(git.text(self.session, "rev-list", "--parents", "-n", "1", commit).split())
        rules.require_publication_marker(git.text(self.session, "show", "-s", "--format=%B", commit))
        changed = git.run(self.session, "diff-tree", "--no-commit-id", "--name-only", "-r", "--no-renames", "-z", commit)
        rules.require_original_selection(git.nul_fields(changed), selected)
        return parent

    def publish(self, selected, message, resume=None, observe=None):
        directory = self.lock_target()
        with git_mutation(directory, anchor=self.root, wait=GIT_MUTATION_WAIT):
            directory, _ = self.state()
            if observe:
                self.commit = observe
                self.recoverable_commit(observe, None)
                return self.observe_remote(self.remote_head())
            selected = self.paths(selected)
            inputs = files.snapshot(self.root, selected)
            index = directory / "index"
            with index_writer(self.root, index) as (lock, fd):
                original_index = files.index_bytes(index)
                _, head = self.state()
                remote = self.remote_head()
                if resume:
                    self.commit = resume
                    parent = self.recoverable_commit(resume, selected)
                    rules.require_resume_head(head, resume)
                    if self.observe_remote(remote)["state"] == "published":
                        return self.result("published", "Remote already contains the original commit; no push repeated.")
                    rules.require_resume_parent(remote, parent)
                else:
                    rules.require_published_ancestry(head, remote)
                    result = self.commit_selection(directory, head, remote, selected, inputs, index, lock, fd, original_index, message)
                    if result is not None:
                        return result
                expected_index = files.index_bytes(index) if self.index_reconciled else original_index
                return self.push(remote, selected, inputs, index, lock, fd, expected_index)

    def commit_selection(self, directory, head, remote, selected, inputs, index, lock, fd, original_index, message):
        with files.temporary_directory(directory, prefix="pivan-workspace-publish-") as temporary:
            private = Path(temporary) / "selected-index"
            git.run(self.session, "read-tree", head, index=private)
            stageable = [p for p in selected if files.path_exists(self.root, p)
                         or git.run(self.session, "ls-files", "-z", "--", p)]
            if stageable:
                git.run(self.session, "add", "--", *stageable, index=private)
            tree = git.text(self.session, "write-tree", index=private)
            if tree == git.text(self.session, "rev-parse", f"{head}^{{tree}}"):
                provenance = self.noop_provenance(selected, head)
                result = self.result("no-op", rules.noop_detail(provenance))
                result["pathProvenance"] = provenance
                return result
            self.recheck(head, index, original_index, selected, inputs)
            if self.remote_head() != remote:
                raise Refusal("Remote changed before commit; no commit admitted.")
            try:
                git.run(self.session, "commit", "-m", message + "\n\n" + rules.MARKER + git.publication_id(), index=private)
            finally:
                current = git.text(self.session, "rev-parse", "HEAD")
                if current != head:
                    self.commit = current
                    self.created = True
            if not self.commit:
                raise Refusal("Commit did not create a new HEAD; no push admitted.")
            if (git.text(self.session, "rev-list", "--parents", "-n", "1", self.commit).split() != [self.commit, head]
                    or git.text(self.session, "rev-parse", f"{self.commit}^{{tree}}") != tree):
                raise Refusal("Commit/hooks changed the admitted tree or ancestry; local effect retained, no push.")
            self.recheck(self.commit, index, original_index, selected, inputs)
            reconciled = Path(temporary) / "reconciled-index"
            files.prepare_index(reconciled, original_index)
            git.run(self.session, "reset", "--quiet", self.commit, "--", *selected, index=reconciled)
            self.recheck(self.commit, index, original_index, selected, inputs)
            if not files.lock_identity_unchanged(fd, lock):
                raise Refusal("Real index lock identity changed; reconciliation refused.")
            files.install_index(reconciled, index)
            self.index_reconciled = True
        return None

    def push(self, remote, selected, inputs, index, lock, fd, expected_index):
        self.recheck(self.commit, index, expected_index, selected, inputs)
        if self.remote_head() != remote:
            return self.observe_remote(self.remote_head())
        self.recheck(self.commit, index, expected_index, selected, inputs)
        if not files.lock_identity_unchanged(fd, lock):
            raise Refusal("Index writer identity changed before push.")
        self.push_attempted = True
        pushed = git.run(self.session, "push", "--", self.remote, f"{self.commit}:refs/heads/main", check=False)
        if pushed.returncode:
            self.failure = (pushed.stderr or pushed.stdout).decode("utf-8", "replace")[:1200]
        return self.observe_remote(self.remote_head())

    def noop_provenance(self, selected, head):
        provenance = []
        for path in selected:
            try:
                history = git.run(self.session, "log", "-1", "--format=%H%x00%s", head, "--", path).rstrip(b"\n")
                item = rules.noop_provenance_item(path, history)
            except (Refusal, OSError, ValueError, UnicodeError):
                item = rules.noop_provenance_item(path, b"")
            provenance.append(item)
        return provenance

    def recheck(self, head, index, original_index, selected, inputs):
        if (self.state()[1] != head or files.index_bytes(index) != original_index
                or self.paths(selected) != selected or files.snapshot(self.root, selected) != inputs):
            raise Refusal("HEAD/index/approved inputs changed; no further effect admitted.")

    def observe_remote(self, remote):
        if remote == self.commit:
            return self.result("published", "Remote main confirms the original commit.")
        exists = git.run(self.session, "cat-file", "-e", f"{remote}^{{commit}}", check=False)
        if exists.returncode == 0 and git.run(self.session, "merge-base", "--is-ancestor", self.commit, remote, check=False).returncode == 0:
            return self.result("published", "Remote main contains the original commit beneath its newer tip.")
        return self.result("pending", "Remote does not confirm the commit. Observe first; resume only the exact original commit after reconciliation.")

    def result(self, state, next_action):
        return rules.publish_result(state, next_action, workspace=str(self.root), commit=self.commit,
                                    created=self.created, push_attempted=self.push_attempted,
                                    index_reconciled=self.index_reconciled, operations=self.session.operations,
                                    failure=self.failure)

    def failed_result(self, error):
        state = rules.exception_state(self.push_attempted, self.session.uncertain, self.commit)
        next_action = (GIT_MUTATION_RETRY if isinstance(error, GitMutationBusy) and error.resource == MUTATION
                       else "Inspect HEAD, original operation records and selected index/files before any retry; never blindly recommit.")
        result = self.result(state, next_action)
        result["failure"] = rules.exception_detail(self.failure, error)
        return result
