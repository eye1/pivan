from __future__ import annotations

import hashlib
from pathlib import Path
import re
from typing import Any

import task_stub_rules as rules
from task_stub_rules import StubError
from task_stub_files import (
    canonical_path, directory_identity, harness_python, publication_channel, read_publication_json, record_exists,
    redirected, retain_publication_json,
)
from task_stub_git import CommandResult, CreationMutationBusy


class PushFailed(StubError):
    def __init__(self, *, base_sha: str, reservation: dict[str, str], commit_sha: str, push: CommandResult):
        super().__init__((push.stderr or push.stdout).strip())
        self.base_sha = base_sha
        self.reservation = reservation
        self.commit_sha = commit_sha
        self.push = push


class PublicationReconciliation:
    def reconcile(self, path: Path, *, publish: bool = False) -> dict[str, Any]:
        request = read_publication_json(path)
        if request.get("type") == "task-creation-attempt":
            return self.reconcile_creation_attempt(path)
        return self.reconcile_pending(path, publish=publish)

    def added_checklist_commits(self, base: str, tip: str, task: str) -> list[str]:
        return self.run(["git", "log", "--format=%H", "--full-history", "--diff-filter=A", "--no-renames",
                         f"{base}..{tip}", "--", task + "/checklist.md"]).stdout.splitlines()

    def replayed_publication(self, exc: PushFailed, remote: str) -> str | None:
        task = self.rel(Path(exc.reservation["task_dir"]))
        commits = self.added_checklist_commits(exc.base_sha, remote, task)
        if not commits:
            return None
        if len(commits) != 1:
            raise StubError("remote publication of this task is ambiguous")
        original, replayed = (self.run(["git", "ls-tree", "-r", commit, "--", task]).stdout
                              for commit in (exc.commit_sha, commits[0]))
        if original != replayed:
            raise StubError("remote task files differ from the recorded publication")
        return commits[0]

    def verify_recovery_inputs(self, exc: PushFailed, epic_dir: Path, expected_head: str | None = None) -> None:
        if self.run(["git", "rev-parse", "HEAD"]).stdout.strip() != (expected_head or exc.commit_sha):
            raise StubError("local HEAD changed after publication attempt")
        self.ensure_on_main()
        dirty = self.run(["git", "status", "--porcelain=v1", "--untracked-files=all", "--ignored",
                     "--", *self.publication_paths(epic_dir, exc.reservation)]).stdout
        if dirty:
            raise StubError("local task/summary state changed after publication attempt")

    def fresh_remote_publication(self, exc: PushFailed) -> tuple[str, bool]:
        self.run(["git", "fetch", "origin", "refs/heads/main:refs/remotes/origin/main"])
        remote = self.run(["git", "rev-parse", "--verify", "refs/remotes/origin/main^{commit}"]).stdout.strip()
        ancestry = self.run(["git", "merge-base", "--is-ancestor", exc.commit_sha, remote], check=False)
        if ancestry.returncode not in (0, 1):
            raise StubError("cannot verify attempted publication ancestry")
        return remote, ancestry.returncode == 0

    def verify_retained_identity(self, exc: PushFailed, remote: str, epic_dir: Path) -> None:
        task = self.rel(Path(exc.reservation["task_dir"]))
        checklist = task + "/checklist.md"
        listing = self.run(["git", "ls-tree", "-d", "--name-only", f"{remote}:{self.rel(epic_dir)}"]).stdout.splitlines()
        if not rules.unique_task_listing(listing, exc.reservation["task_id"], Path(task).name):
            raise StubError("remote task ID is missing or collides with a different identity")
        original = self.run(["git", "show", f"{exc.commit_sha}:{checklist}"]).stdout
        current = self.run(["git", "show", f"{remote}:{checklist}"]).stdout
        rules.require_retained_checklist(original, current, exc.reservation["task_id"])
        for name in ("checklist.md", "plan.md", "trace.md"):
            entry = self.run(["git", "ls-tree", remote, "--", f"{task}/{name}"]).stdout
            if not entry.startswith("100644 blob "):
                raise StubError(f"remote task artifact missing or not a regular file: {name}")
        deleted = self.run(["git", "log", "--format=%H", "--full-history", "-m", "--no-renames", "--diff-filter=D",
                       f"{exc.commit_sha}..{remote}", "--", task]).stdout
        if deleted:
            raise StubError("remote task files were removed/replaced after publication")
        index = self.run(["git", "show", f"{remote}:{self.rel(epic_dir / 'INDEX.md')}"]).stdout
        if not rules.has_unique_index_row(index, Path(task).name):
            raise StubError("remote task generated row is missing or ambiguous")

    def recover_published(self, exc: PushFailed, remote: str, epic_dir: Path, *, observation_only: bool = False) -> dict[str, Any]:
        self.verify_retained_identity(exc, remote, epic_dir)
        if observation_only:
            self.verify_local_preparation(exc)
            return {**exc.reservation, "commit": exc.commit_sha, "push_status": "pushed", "base_sha": exc.base_sha,
                    "publication": {"state": "published", "requestId": exc.commit_sha, "owner": "none",
                                    "remoteCommit": remote, "localAlignment": "preserved",
                                    "failure": (exc.push.stderr or exc.push.stdout).strip()}}
        self.verify_recovery_inputs(exc, epic_dir)
        self.run(["git", "merge", "--ff-only", remote])
        self.run([harness_python(), str(self.checklist_script), "verify",
             self.rel(Path(exc.reservation["task_dir"]) / "checklist.md")])
        self.verify_recovery_inputs(exc, epic_dir, remote)
        return {**exc.reservation, "commit": exc.commit_sha, "push_status": "pushed", "base_sha": exc.base_sha}

    def reconcile_creation_attempt(self, path: Path) -> dict[str, Any]:
        with self.managed_creation_mutation():
            return self.reconcile_creation_attempt_under_lock(path)

    def reconcile_creation_attempt_under_lock(self, path: Path) -> dict[str, Any]:
        request = read_publication_json(path)
        directory, origin = self.creation_attempt_directory()
        if (not rules.attempt_record_matches(request, path.name, origin, str(self.workspace))
                or redirected(directory / "creation-attempts")
                or canonical_path(path.parent) != canonical_path(directory / "creation-attempts")):
            raise StubError("creation attempt provenance mismatch")
        reservation = request["reservation"]
        if not rules.root_reservation(reservation):
            raise StubError("creation attempt allocation mismatch")
        task = Path(reservation["task_dir"])
        relative = task.relative_to(self.workspace)
        if (not re.fullmatch(r"epics/E[0-9]{4}-[^/]+/T[0-9]{4}-[^/]+", relative.as_posix())
                or relative.name.split("-", 1)[0] != reservation["task_id"]
                or any(redirected(self.workspace.joinpath(*relative.parts[:i])) for i in range(1, 4))):
            raise StubError("creation attempt task path mismatch")
        failure_path = path.with_name(path.stem + "-failure.json")
        failure = read_publication_json(failure_path)["failure"] if record_exists(failure_path) else "creation interrupted"
        uncertain = self.uncertain_creation_attempt(path, reservation, failure)
        bound_path = path.with_name(path.stem + "-bound.json")
        prepared_path = path.with_name(path.stem + "-prepared.json")
        if not record_exists(bound_path) or not record_exists(prepared_path):
            return uncertain
        bound = read_publication_json(bound_path)
        identity = directory_identity(task)
        if set(bound) != {"taskIdentity"} or not rules.same_task_identity(bound["taskIdentity"], identity):
            raise StubError("creation attempt directory replaced")
        artifacts = read_publication_json(prepared_path)
        if not rules.artifact_proof_ok(artifacts):
            raise StubError("creation attempt artifact proof malformed")
        if not all(rules.is_object_id(ref) for ref in (request["base"], request["admitted"])):
            raise StubError("creation attempt ancestry malformed")
        self.run(["git", "fetch", "origin", "refs/heads/main:refs/remotes/origin/main"])
        remote = self.run(["git", "rev-parse", "refs/remotes/origin/main^{commit}"]).stdout.strip()
        published = self.added_checklist_commits(request["base"], remote, relative.as_posix())
        candidates = published or self.added_checklist_commits(request["base"], "HEAD", relative.as_posix())
        if not candidates:
            return uncertain
        if len(candidates) != 1:
            raise StubError("creation attempt has ambiguous original commit")
        commit = candidates[0]
        if not published:
            self.require_publication_ancestry(request["base"], commit)
            if self.run(["git", "merge-base", "--is-ancestor", request["admitted"], commit], check=False).returncode:
                raise StubError("creation attempt original ancestry changed")
        for name, digest in artifacts["artifacts"].items():
            entry = self.run(["git", "ls-tree", commit, "--", relative.as_posix() + "/" + name]).stdout
            if not entry.startswith("100644 blob "):
                raise StubError("creation attempt original artifact mode changed")
            content = self.run(["git", "show", f"{commit}:{relative.as_posix()}/{name}"]).stdout
            if hashlib.sha256(content.encode()).hexdigest() != digest:
                raise StubError("creation attempt original artifact changed")
        exc = PushFailed(base_sha=request["base"], reservation=reservation, commit_sha=commit,
                         push=CommandResult([], -1, "", failure))
        if not rules.same_task_identity(bound["taskIdentity"], self.verify_local_preparation(exc)):
            raise StubError("creation attempt directory changed during reconciliation")
        if published:
            result = self.recover_published(exc, remote, task.parent, observation_only=True)
            result["publication"]["attemptId"] = request["attemptId"]
            self.notify_task_created(result)
            return result
        parent = self.run(["git", "rev-parse", f"{commit}^"]).stdout.strip()
        changed = self.run(["git", "diff-tree", "--no-commit-id", "--name-only", "-r", "-z", commit]).stdout.split("\0")
        owned = self.publication_paths(task.parent, reservation)
        if parent != request["admitted"] or any(p and not rules.owns_path(p, owned) for p in changed):
            raise StubError("external commit includes unrelated work; observation only until independently published")
        pending_path = directory / f"pending-{commit}.json"
        if record_exists(pending_path):
            return self._reconcile_pending(pending_path)
        return self.pending_result(exc, remote, task.parent, [])

    def reconcile_pending(self, path: Path, *, publish: bool = False, native_origin: str | None = None) -> dict[str, Any]:
        try:
            with self.managed_creation_mutation(wait=native_origin is None):
                return self._reconcile_pending(path, publish=publish, native_origin=native_origin)
        except CreationMutationBusy:
            if native_origin is None:
                raise
            request = read_publication_json(path)
            commit = request.get("requestId")
            if (request.get("schemaVersion") != 1 or request.get("type") != "task-publication-pending"
                    or request.get("origin") != native_origin or request.get("workspaceRoot") != str(self.workspace)
                    or not isinstance(commit, str) or not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", commit)
                    or path.name != f"pending-{commit}.json" or request.get("result", {}).get("commit") != commit):
                raise StubError("busy pending publication identity mismatch")
            return {**request["result"], "publication": {"state": "pending", "requestId": commit,
                    "owner": "creator", "handoff": "not-admitted",
                    "failure": "publication owner busy; no effect admitted", "originalFailure": request.get("failure")}}

    def _reconcile_pending(self, path: Path, *, publish: bool = False, native_origin: str | None = None) -> dict[str, Any]:
        request = read_publication_json(path)
        issue = rules.pending_request_issue(request, path.name, str(self.workspace))
        if issue:
            raise StubError(issue)
        commit = request["requestId"]
        if native_origin is not None:
            context = read_publication_json(path.parent / "context.json")
            if (request["origin"] != native_origin or context.get("origin") != native_origin
                    or context.get("workspaceRoot") != str(self.workspace)):
                raise StubError("pending publication origin mismatch")
        result = request["result"]
        issue = rules.pending_result_issue(result, commit)
        if issue:
            raise StubError(issue)
        task = Path(result["task_dir"])
        if not task.is_absolute():
            task = self.workspace / task
        exc = PushFailed(base_sha=result["base_sha"], reservation={key: result[key] for key in
                        ("task_id", "task_dir", "version", "version_dir")}, commit_sha=commit,
                        push=CommandResult(["git", "push", "origin", f"{commit}:main"], 1, "", request["failure"]))
        identity = self.verify_local_preparation(exc)
        if not rules.same_task_identity(request["taskIdentity"], identity):
            raise StubError("pending task directory replaced")
        remote, published = self.fresh_remote_publication(exc)
        if not published:
            replayed = self.replayed_publication(exc, remote)
            if replayed:
                exc = PushFailed(base_sha=exc.base_sha, reservation=exc.reservation, commit_sha=replayed, push=exc.push)
                published = True
        if published:
            recovered = self.recover_published(exc, remote, task.parent, observation_only=True)
            recovered["publication"]["requestId"] = commit
            recovered["attempts"] = result["attempts"]
            with publication_channel(path.parent if request["origin"] else None):
                self.notify_task_created(recovered)
            return recovered
        listing = self.run(["git", "ls-tree", "-d", "--name-only", f"{remote}:{self.rel(task.parent)}"]).stdout.splitlines()
        if any(name.startswith(result["task_id"] + "-") for name in listing):
            raise StubError("remote task ID collision; retain exposed identity for explicit reconciliation")
        state = {**result, "publication": {"state": "pending", "requestId": commit, "requestPath": str(path),
                 "owner": "creator", "handoff": "unavailable", "remoteCommit": remote,
                 "failure": request["failure"], "localAlignment": "preserved"}}
        claim = path.with_name(f"pending-claim-{commit}.json")
        outcome = path.with_name(f"pending-outcome-{commit}.json")
        if record_exists(outcome):
            saved = read_publication_json(outcome)
            if saved.get("commit") != commit or saved.get("publication", {}).get("requestId") != commit:
                raise StubError("pending effect outcome identity mismatch")
            saved["publication"]["remoteCommit"] = remote
            return saved
        if record_exists(claim):
            state["publication"].update(owner="creator", handoff="unknown",
                                         nextAction="Observe this exact request; do not replay its effect")
            return state
        if not publish:
            return state
        self.ensure_on_main()
        self.require_publication_ancestry(remote, commit)
        if self.run(["git", "merge-base", "--is-ancestor", remote, commit], check=False).returncode != 0:
            raise StubError("remote diverged; exact publication cannot fast-forward; explicit reconciliation required")
        controls = task / "kanban.json"
        if record_exists(controls):
            saved = read_publication_json(controls)
            scheduler = saved.get("scheduler") or {}
            if scheduler.get("pauseRequested") or scheduler.get("stopRequested") or scheduler.get("runState") in ("paused", "stopped"):
                raise StubError("pending publication paused/stopped")
        if request["origin"] and native_origin is None:
            raise StubError("native origin owns submission; use observation-only reconciliation")
        retain_publication_json(claim, {"requestId": commit, "origin": request["origin"], "state": "acknowledged"})
        push = self.run(["git", "push", "origin", f"{commit}:main"], check=False)
        remote, published = self.fresh_remote_publication(exc)
        if not published:
            if push.returncode:
                state["publication"].update(handoff="refused", owner="creator", remoteCommit=remote,
                                             failure=(push.stderr or push.stdout).strip()[:2000])
                retain_publication_json(outcome, state)
                return state
            raise StubError("pending push returned success without fresh remote proof")
        recovered = self.recover_published(exc, remote, task.parent, observation_only=True)
        recovered["attempts"] = result["attempts"]
        recovered["publication"]["reconciliationFailure"] = (push.stderr or push.stdout).strip() if push.returncode else None
        with publication_channel(path.parent if request["origin"] else None):
            self.notify_task_created(recovered)
        return recovered
