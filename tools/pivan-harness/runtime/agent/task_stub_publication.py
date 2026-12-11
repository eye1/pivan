from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
from typing import Any

from kanban_classification import classification_issue
from task_scratch import WORKSPACE_SCRATCH_DIR
import task_stub_rules as rules
from task_stub_rules import StubError
from task_stub_reservation import reserve
from task_stub_files import (
    canonical_path, created_at_timestamp, directory_identity, discard_task_directory, emit_warning,
    ensure_record_directory, environment_value, harness_python, initial_artifact_digests, is_directory,
    lock_exists, matching_records, new_attempt_id, notify_task_created, prepared_artifact_available,
    publication_channel, publication_lock, read_active_planner_history, read_prepared_checklist,
    read_publication_json, record_exists, redirected, relative_index_link, require_active_origin,
    retain_publication_json, write_stub_files,
)
from task_stub_git import (
    INDEX_LOCK_CONTEXT, CommandResult, CommitInputs, CommitSafetyError, CreationMutationBusy, IndexLockRecovery,
    InitialSyncInputs, commit_with_recovery, managed_creation_mutation, run_command,
)


PUBLICATION_RECOVERY = "docs/git-workflows.md#retained-content-publication-and-primary-reconciliation"


class PushFailed(StubError):
    def __init__(self, *, base_sha: str, reservation: dict[str, str], commit_sha: str, push: CommandResult):
        super().__init__((push.stderr or push.stdout).strip())
        self.base_sha = base_sha
        self.reservation = reservation
        self.commit_sha = commit_sha
        self.push = push


def reconcile_native(workspace: Path, runtime: Path, request_path: str, origin: str) -> dict[str, Any]:
    return TaskStubPublication(workspace, runtime).reconcile_pending(Path(request_path), publish=True, native_origin=origin)


class TaskStubPublication:
    def __init__(self, workspace: Path, runtime: Path, *, report=emit_warning):
        self.workspace = workspace
        self.readme = workspace / "README.md"
        self.checklist_script = runtime / "agent" / "rh-checklist.py"
        self.sync_script = runtime / "agent" / "rh-sync-progress.py"
        self.report = report

    def run(self, args: list[str], *, check: bool = True, env: dict[str, str] | None = None) -> CommandResult:
        return run_command(self.workspace, args, check=check, env=env)

    def managed_creation_mutation(self, *, wait: bool = True):
        return managed_creation_mutation(self.workspace, self.run, wait=wait)

    def notify_task_created(self, result: dict[str, Any]) -> None:
        notify_task_created(self.workspace, result, self.report)

    def reconcile(self, path: Path, *, publish: bool = False) -> dict[str, Any]:
        request = read_publication_json(path)
        if request.get("type") == "task-creation-attempt":
            return self.reconcile_creation_attempt(path)
        return self.reconcile_pending(path, publish=publish)

    def create(self, epic_path: Path, slug: str, title: str, max_retries: int, *, classification: dict[str, str],
               allow_pending: bool = False) -> dict[str, Any]:
        rules.require_classification(classification_issue(classification))
        epic = self.validate_epic_in_workspace(epic_path)
        return self.create_and_publish(epic, slug, title, max_retries, classification=classification,
                                       allow_pending=allow_pending)

    def rel(self, path: Path) -> str:
        try:
            return str(canonical_path(path).relative_to(self.workspace))
        except ValueError as exc:
            raise StubError(f"path is outside workspace: {path}") from exc

    def ensure_on_main(self) -> None:
        for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"):
            if environment_value(key):
                raise StubError(f"Unset {key}; publication requires the selected checkout")
        branch = self.run(["git", "branch", "--show-current"]).stdout.strip()
        if branch != "main":
            raise StubError(f"rh-create-task-stub.py must run from the primary checkout on main; current branch is {branch or '<detached>'}")

    def helper_generated_paths(self, epic_dir: Path) -> set[str]:
        return rules.generated_summary_paths(self.rel(self.readme), self.rel(epic_dir / "INDEX.md"),
                                             self.rel(epic_dir / "epic.md"))

    def generated_summary_diff_is_reconcilable(self, path: str) -> bool:
        readme = self.rel(self.readme)
        return all(rules.summary_diff_is_reconcilable(path, readme, self.run(diff_args, check=False).stdout.splitlines())
                   for diff_args in (["git", "diff", "--", path], ["git", "diff", "--cached", "--", path]))

    def ensure_worktree_safe_for_stub(self, epic_dir: Path, slug: str) -> None:
        status_lines = self.run(["git", "status", "--porcelain=v1", "--untracked-files=all"]).stdout.splitlines()
        generated_paths, epic_rel = self.helper_generated_paths(epic_dir), self.rel(epic_dir)
        groups = {"blocking": [], "generated": [], "tracked": [], "untracked": []}
        for line in status_lines:
            category, summaries = rules.classify_stub_worktree(
                line, generated_paths, epic_rel, slug, scratch_dir=WORKSPACE_SCRATCH_DIR
            )
            if category is not None:
                if summaries and not all(self.generated_summary_diff_is_reconcilable(path) for path in summaries):
                    category = "blocking"
                groups[category].append(line)
        blocking = groups["blocking"]
        tolerated_generated = groups["generated"]
        tolerated_tracked = groups["tracked"]
        ignored_untracked = groups["untracked"]
        if blocking:
            raise StubError(
                "working tree has changes in paths that task-stub publishing may overwrite, clean, or use for generated summaries; "
                "commit/stash/revert these before publishing a task stub:\n" + "\n".join(blocking)
            )
        if tolerated_generated:
            self.report(
                "warning: reconciling deterministic generated summary paths while publishing task stub:\n"
                + "\n".join(tolerated_generated)
            )
        if tolerated_tracked:
            self.report(
                "warning: leaving unrelated tracked paths unstaged while publishing task stub:\n"
                + "\n".join(tolerated_tracked)
            )
        if ignored_untracked:
            self.report(
                "warning: leaving unrelated untracked paths uncommitted while publishing task stub:\n"
                + "\n".join(ignored_untracked)
            )

    def operational_ahead_path(self, path: str, base: str, head: str) -> bool:
        kind = rules.publication_path_kind(path)
        if kind == "status-diff":
            return rules.status_only_diff(self.run(["git", "diff", "--unified=0", base, head, "--", path]).stdout)
        return kind == "operational"

    def require_publication_ancestry(self, base: str, head: str) -> None:
        commits = self.run(["git", "rev-list", "--reverse", f"{base}..{head}"]).stdout.splitlines()
        blockers = []
        for commit in commits:
            parents = self.run(["git", "rev-list", "--parents", "-n", "1", commit]).stdout.split()
            if len(parents) != 2:
                blockers.append(f"{commit[:12]} ambiguous root/merge ancestry")
                continue
            paths = self.run(["git", "diff", "--no-renames", "--name-only", "-z", parents[1], commit, "--"]).stdout.split("\0")
            unsafe = [path for path in paths if path and not self.operational_ahead_path(path, parents[1], commit)]
            if not any(paths) or unsafe:
                subject = self.run(["git", "log", "-1", "--format=%s", commit]).stdout.rstrip("\n")
                blockers.append(f"{commit[:12]} {json.dumps(subject[:160])}; paths="
                                + json.dumps(unsafe[:6], ensure_ascii=True)[:1000])
        if blockers:
            raise StubError("Unrelated/non-operational or ambiguous local-ahead publication blocked: "
                            + "; ".join(blockers[:6]) + f"; {len(blockers)} blocker(s). "
                            "Local retention is not remote publication. Review an explicit feature-worktree/PR recovery: "
                            + PUBLICATION_RECOVERY + ". No task reservation or push is authorized by this inspection.")

    def verify_publication_snapshot(self, base: str, admitted: str, commit: str) -> None:
        try:
            self.ensure_on_main()
            observed = self.run(["git", "rev-parse", "HEAD"]).stdout.strip()
            parent = self.run(["git", "rev-parse", f"{commit}^"]).stdout.strip()
            remote = self.run(["git", "rev-parse", "origin/main"]).stdout.strip()
            if observed != commit or parent != admitted or remote != base:
                raise StubError(f"publication snapshot changed; admitted={admitted} commit={commit} "
                                f"HEAD={observed} parent={parent} tracking={remote} base={base}")
            self.require_publication_ancestry(base, commit)
        except Exception as exc:
            raise CommitSafetyError(f"Pre-push publication refused; retained commit={commit}; {exc}") from exc

    def fetch_and_fast_forward_main(self, recovery: IndexLockRecovery) -> str:
        stage = "fetch"
        try:
            self.ensure_on_main()
            self.run(["git", "fetch", "origin", "main"])
            target = self.run(["git", "rev-parse", "origin/main"]).stdout.strip()
            stage = "local-ahead publication admission (fetch completed; no task effects)"
            self.require_publication_ancestry(target, self.run(["git", "rev-parse", "HEAD"]).stdout.strip())
            stage = "pre-effect lock wait/revalidation"
            index = Path(self.run(["git", "rev-parse", "--path-format=absolute", "--git-path", "index"]).stdout.strip())
            lock = index.with_name(index.name + ".lock")
            if lock_exists(lock):
                inputs = InitialSyncInputs(self.workspace, self.run, index)
                if inputs.original[2] != target or inputs.original[1] != "refs/heads/main":
                    raise StubError("initial sync recovery unsafe: fetched target or branch changed before waiting")
                recovery.wait_before_initial_sync(lock, inputs.verify)
            stage = "fast-forward (single attempt; outcome may include partial effects)"
            self.run(["git", "merge", "--ff-only", target])
            return target
        except KeyboardInterrupt:
            self.report(f"initial sync interrupted at {stage}; no reservation; no automatic continuation or merge replay. "
                  f"Inspect repository state before another invocation. {INDEX_LOCK_CONTEXT}")
            raise
        except Exception as exc:
            raise StubError(
                f"initial sync stopped at {stage}: {exc}\n"
                "Recovery disposition: no merge replay; no reservation or task created by this attempt. "
                "Inspect HEAD, index and worktree before another invocation, especially after an attempted merge. "
                f"{INDEX_LOCK_CONTEXT} Let any owning Git operation finish."
            ) from exc

    def validate_epic_in_workspace(self, epic_path: Path) -> Path:
        epic_dir = epic_path if epic_path.is_absolute() else self.workspace / epic_path
        epic_dir = canonical_path(epic_dir)
        try:
            epic_dir.relative_to(self.workspace / "epics")
        except ValueError as exc:
            raise StubError(f"epic path must be under {self.workspace / 'epics'}: {epic_dir}") from exc
        if not is_directory(epic_dir):
            raise StubError(f"epic path does not exist: {epic_dir}")
        return epic_dir

    def creator_name_from_git_config(self) -> str:
        result = self.run(["git", "config", "user.name"], check=False)
        creator = result.stdout.strip()
        if result.returncode != 0 or not creator:
            raise StubError("workspace git identity unavailable: set `git config user.name` before creating a task stub")
        return creator

    def write_stub_files(self, epic_dir: Path, reservation: dict[str, str], title: str, slug: str, creator: str,
                         created_at: str, created_with_pivan_version: str | None = None,
                         planner_model: str | None = None, *, classification: dict[str, str]) -> None:
        rules.require_classification(classification_issue(classification))
        task_state_dir = Path(reservation["version_dir"])
        contents = rules.render_stub_files(
            reservation["task_id"], title, slug, creator, created_at, epic_dir.name,
            relative_index_link(epic_dir, task_state_dir), self.rel(task_state_dir / "checklist.md"),
            self.rel(task_state_dir), self.rel(task_state_dir / "checklist.md"), classification=classification,
            created_with_pivan_version=created_with_pivan_version, planner_model=planner_model,
        )
        write_stub_files(task_state_dir, contents)

    def verify_and_sync(self, epic_dir: Path, reservation: dict[str, str]) -> None:
        task_id = reservation["task_id"]
        checklist = Path(reservation["version_dir"]) / "checklist.md"
        python = harness_python()
        self.run([python, str(self.checklist_script), "verify", self.rel(checklist)])
        self.run([python, str(self.sync_script), epic_dir.name, task_id])

    def commit_stub(self, epic_dir: Path, reservation: dict[str, str], slug: str, recovery: IndexLockRecovery) -> str:
        task_id = reservation["task_id"]
        task_dir = Path(reservation["task_dir"])
        paths = [
            self.rel(task_dir),
            self.rel(epic_dir / "INDEX.md"),
            self.rel(epic_dir / "epic.md"),
            self.rel(self.readme),
        ]
        recovery.stage(paths)
        staged = self.run(["git", "diff", "--cached", "--name-only"]).stdout.splitlines()
        allowed = set(paths)
        unexpected = [path for path in staged if path not in allowed and not path.startswith(self.rel(task_dir) + "/")]
        if unexpected:
            raise StubError("unexpected staged paths while publishing task stub: " + ", ".join(unexpected))
        return commit_with_recovery(
            self.workspace, self.run,
            ["git", "commit", "-m", f"task-stub({task_id}): create {slug}", "--only", "--", *paths],
            paths, recovery
        )

    def cleanup_helper_changes(self, epic_dir: Path, reservation: dict[str, str] | None,
                               inputs: CommitInputs | None) -> None:
        generated_paths = sorted(self.helper_generated_paths(epic_dir))
        staged_paths = generated_paths + ([self.rel(Path(reservation["task_dir"]))] if reservation else [])
        try:
            if inputs is None:
                raise StubError("no complete owned-file snapshot")
            current = inputs.snapshot()
            if current[:2] != inputs.original[:2] or current[3] != inputs.original[3]:
                raise StubError("HEAD/ref or helper files changed")
            if reservation and self.run(["git", "ls-tree", "-r", "HEAD", "--", self.rel(Path(reservation["task_dir"]))]).stdout:
                raise StubError("task path is already tracked")
            staged = self.run(["git", "diff", "--cached", "--name-only", "--", *staged_paths]).stdout
            if staged and self.run(["git", "diff", "--name-only", "--", *staged_paths]).stdout:
                raise StubError("helper index differs from owned files")
        except (StubError, OSError) as exc:
            self.report(f"warning: incomplete task-stub cleanup; helper files retained for inspection: {exc}")
            return
        ref = "HEAD"
        for args in (["git", "reset", "--", *staged_paths], ["git", "checkout", ref, "--", *generated_paths]):
            result = self.run(args, check=False)
            if result.returncode != 0:
                self.report(f"warning: incomplete task-stub cleanup; helper files retained for inspection: "
                      f"{' '.join(args)}\n{(result.stderr or result.stdout).strip()}")
                return
        if reservation:
            task_dir = Path(reservation["task_dir"])
            before = {p: value for p, value in inputs.original[3].items()
                      if p == str(task_dir) or p.startswith(str(task_dir) + os.sep)}
            try:
                current = inputs.snapshot()
                after = {p: value for p, value in current[3].items()
                         if p == str(task_dir) or p.startswith(str(task_dir) + os.sep)}
                if current[:2] != inputs.original[:2] or before != after:
                    raise StubError("task files or HEAD changed during cleanup")
                if self.run(["git", "ls-files", "--", self.rel(task_dir)]).stdout:
                    raise StubError("task path became tracked during cleanup")
                discard_task_directory(task_dir)
            except (StubError, OSError) as exc:
                self.report(f"warning: incomplete task-stub cleanup; helper files retained for inspection: {exc}")

    def publication_paths(self, epic_dir: Path, reservation: dict[str, str]) -> list[str]:
        return rules.owned_publication_paths(self.helper_generated_paths(epic_dir), self.rel(Path(reservation["task_dir"])))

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

    def reset_unpublished(self, exc: PushFailed, remote: str, epic_dir: Path) -> None:
        self.verify_recovery_inputs(exc, epic_dir)
        parent = self.run(["git", "rev-parse", f"{exc.commit_sha}^"]).stdout.strip()
        if parent != exc.base_sha:
            raise StubError("pre-existing operational ancestry must be retained; automatic reset/retry refused; "
                            f"original parent={parent} fetched base={exc.base_sha}")
        if self.run(["git", "merge-base", "--is-ancestor", exc.base_sha, remote], check=False).returncode != 0:
            raise StubError("remote no longer descends from the attempted base")
        task = self.rel(Path(exc.reservation["task_dir"]))
        if self.run(["git", "ls-tree", "-r", remote, "--", task]).stdout:
            raise StubError("remote contains a different publication at the attempted task path")
        if self.run(["git", "diff", "--cached", "--name-only"]).stdout:
            raise StubError("concurrent staging prevents safe publication retry")
        self.run(["git", "reset", "--keep", remote])

    def publish_once(self, epic_dir: Path, slug: str, title: str, creator: str, created_at: str,
                     recovery: IndexLockRecovery, *, classification: dict[str, str],
                     allow_pending: bool = False,
                     created_with_pivan_version: str | None = None,
                     planner_model: str | None = None, repair_packet=None) -> dict[str, Any]:
        base_sha = self.fetch_and_fast_forward_main(recovery)
        self.ensure_worktree_safe_for_stub(epic_dir, slug)
        admitted_head = self.run(["git", "rev-parse", "HEAD"]).stdout.strip()
        self.require_publication_ancestry(base_sha, admitted_head)
        reservation: dict[str, str] | None = None
        inputs: CommitInputs | None = None
        commit_sha: str | None = None
        try:
            attempt_path = None
            def bind_allocation(value):
                nonlocal attempt_path
                attempt_path = self.retain_creation_attempt(value, base_sha, admitted_head, creator, created_at)
                if repair_packet is not None:
                    repair_packet.bind(value, attempt_path)
            reservation = reserve(
                epic_dir, slug, workspace=self.workspace, before_create=bind_allocation if allow_pending else None,
            )
            if attempt_path:
                retain_publication_json(attempt_path.with_name(attempt_path.stem + "-bound.json"),
                                        {"taskIdentity": list(directory_identity(Path(reservation["task_dir"])))})
            self.write_stub_files(epic_dir, reservation, title, slug, creator, created_at,
                             created_with_pivan_version, planner_model, classification=classification)
            if repair_packet is not None:
                repair_packet.expand(Path(reservation["task_dir"]), creator, created_at)
            if attempt_path:
                task = Path(reservation["task_dir"])
                retain_publication_json(attempt_path.with_name(attempt_path.stem + "-prepared.json"),
                                        {"artifacts": initial_artifact_digests(task)})
            self.verify_and_sync(epic_dir, reservation)
            if repair_packet is not None:
                repair_packet.validate(Path(reservation["task_dir"]), harness_python(), self.run)
            inputs = CommitInputs(self.workspace, self.run, self.publication_paths(epic_dir, reservation))
            if inputs.original[0] != admitted_head:
                raise CommitSafetyError(f"HEAD changed after admission; expected={admitted_head}; observed={inputs.original[0]}")
            commit_sha = self.commit_stub(epic_dir, reservation, slug, recovery)
            self.verify_publication_snapshot(base_sha, admitted_head, commit_sha)
            try:
                push = self.run(["git", "push", "origin", f"{commit_sha}:main"], check=False)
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
                return self.uncertain_creation_attempt(attempt_path, reservation, exc)
            exc.reservation = reservation
            exc.commit_sha = commit_sha
            self.report("warning: task-stub helper files retained for inspection; uncertain commit or changed inputs; "
                  "cleanup not attempted. Inspect HEAD, index and task files before retrying; no Git lock was removed.")
            raise
        except Exception as exc:
            if allow_pending and reservation:
                return self.uncertain_creation_attempt(attempt_path, reservation, exc)
            self.report(f"task creation stopped before publication: {exc}; "
                  f"reserved task={reservation['task_dir'] if reservation else 'none'}; "
                  "cleanup is single-shot; retained paths require inspection, not blind invocation replay. "
                  f"{INDEX_LOCK_CONTEXT}")
            self.cleanup_helper_changes(epic_dir, reservation, inputs)
            raise

    def create_and_publish(self, epic_dir: Path, slug: str, title: str, max_retries: int,
                           *, classification: dict[str, str], status: str = "not-started",
                           allow_pending: bool = False, repair_packet=None) -> dict[str, Any]:
        rules.require_publication_status(status)
        with self.managed_creation_mutation():
            channel = environment_value("PIVAN_TASK_CREATED_CHANNEL")
            with publication_lock(Path(channel) / "publication.lock" if channel else None, best_effort=True):
                return self.publish_with_retries(epic_dir, slug, title, max_retries, classification=classification,
                                                 allow_pending=allow_pending, repair_packet=repair_packet)

    def publication_planner_model(self) -> str | None:
        channel = environment_value("PIVAN_TASK_CREATED_CHANNEL")
        if not channel:
            return None
        try:
            directory = Path(channel)
            if not record_exists(directory / "planner-history.json"):
                return None
            if not directory.is_absolute() or canonical_path(directory) != directory:
                raise ValueError("noncanonical origin")
            context = read_publication_json(directory / "context.json")
            if read_publication_json(directory / "planner-history.json") != context:
                raise ValueError("unbound history")
            require_active_origin(directory)
            origin = context.get("origin")
            if (context.get("schemaVersion") != 1 or origin != directory.name
                    or not isinstance(origin, str) or not origin.startswith("origin-")
                    or context.get("workspaceRoot") != str(self.workspace)):
                raise ValueError("foreign origin")
            session = Path(context["sessionPath"])
            if (not session.is_absolute() or canonical_path(session) != session
                    or session.name != f"guided-create-{origin}.jsonl"):
                raise ValueError("foreign session")
            model = rules.planner_model_from_history(read_active_planner_history(session), str(self.workspace))
            if read_publication_json(directory / "planner-history.json") != context:
                raise ValueError("history binding changed")
            return model
        except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError, StubError):
            self.report("planner-model: original guided publication evidence unavailable; retaining Unknown")
            return None

    def publish_with_retries(self, epic_dir: Path, slug: str, title: str, max_retries: int,
                             *, classification: dict[str, str], allow_pending: bool = False,
                             repair_packet=None) -> dict[str, Any]:
        rules.require_classification(classification_issue(classification))
        self.ensure_on_main()
        creator = self.creator_name_from_git_config()
        created_at = created_at_timestamp()
        created_with_pivan_version = rules.version_provenance(environment_value("PIVAN_HARNESS_VERSION"))
        planner_model = self.publication_planner_model()
        attempts: list[dict[str, Any]] = []
        recovery = IndexLockRecovery(self.run, self.report)

        for attempt_no in range(1, max_retries + 1):
            try:
                result = self.publish_once(epic_dir, slug, title, creator, created_at, recovery,
                                      classification=classification, allow_pending=allow_pending,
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
                self.notify_task_created(result)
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
                    remote_sha, published = self.fresh_remote_publication(exc)
                    if published:
                        result = self.recover_published(exc, remote_sha, epic_dir, observation_only=allow_pending)
                        result["attempts"] = attempts + [{
                            "attempt": attempt_no, "task_id": result["task_id"], "commit": exc.commit_sha,
                            "result": "already-published", "remote_commit": remote_sha,
                        }]
                        self.report(f"task-stub: already published {result['task_id']} commit={exc.commit_sha} "
                              f"remote={remote_sha}; retaining original identity")
                        self.notify_task_created(result)
                        return result
                    listing = self.run(["git", "ls-tree", "-d", "--name-only", f"{remote_sha}:{self.rel(epic_dir)}"])
                    conflict = any(name.startswith(exc.reservation["task_id"] + "-") for name in listing.stdout.splitlines())
                    attempts.append({
                        "attempt": attempt_no, "task_id": exc.reservation["task_id"], "commit": exc.commit_sha,
                        "result": "push-failed-remote-moved", "remote_commit": remote_sha,
                        "remote_task_id_conflict": conflict, "stderr": exc.push.stderr.strip(),
                    })
                    next_step = rules.after_unlanded_push(allow_pending=allow_pending, conflict=conflict, attempt=attempt_no,
                                                    max_retries=max_retries, remote_moved=remote_sha != exc.base_sha)
                    if next_step == "pending":
                        return self.pending_result(exc, remote_sha, epic_dir, attempts, conflict=conflict)
                    if next_step == "stop":
                        raise StubError("push failed and automatic retry is not safe or retries are exhausted")
                    self.reset_unpublished(exc, remote_sha, epic_dir)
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

    def creation_attempt_directory(self) -> tuple[Path, str | None]:
        channel = environment_value("PIVAN_TASK_CREATED_CHANNEL")
        if channel:
            directory = Path(channel)
            context = read_publication_json(directory / "context.json")
            if (context.get("schemaVersion") != 1 or context.get("workspaceRoot") != str(self.workspace)
                    or not isinstance(context.get("origin"), str) or not context["origin"]):
                raise StubError("creation attempt origin/workspace mismatch")
            return directory, context["origin"]
        directory = Path(self.run(["git", "rev-parse", "--path-format=absolute", "--git-path",
                              "pivan-pending-publications"]).stdout.strip())
        ensure_record_directory(directory)
        return directory, None

    def retain_creation_attempt(self, reservation, base, admitted, creator, created_at) -> Path:
        directory, origin = self.creation_attempt_directory()
        directory = directory / "creation-attempts"
        if redirected(directory):
            raise StubError("creation attempt storage cannot be a symlink")
        ensure_record_directory(directory)
        if sum(1 for p in matching_records(directory, "attempt-*.json")
               if re.fullmatch(r"attempt-[0-9a-f]{32}\.json", p.name)) >= 64:
            raise StubError("creation attempt retention capacity exceeded before allocation")
        attempt = new_attempt_id()
        path = directory / f"attempt-{attempt}.json"
        retain_publication_json(path, {"schemaVersion": 1, "type": "task-creation-attempt", "attemptId": attempt,
                                "workspaceRoot": str(self.workspace), "origin": origin, "reservation": reservation,
                                "base": base, "admitted": admitted, "creator": creator, "createdAt": created_at})
        return path

    def uncertain_creation_attempt(self, path, reservation, error) -> dict[str, Any]:
        failure = str(error)[:2000]
        if path:
            failure_path = path.with_name(path.stem + "-failure.json")
            if not record_exists(failure_path):
                retain_publication_json(failure_path, {"failure": failure})
        return {**reservation, "commit": None, "push_status": "unknown", "publication": {
                "state": "uncertain", "requestId": None, "attemptId": path.stem[8:] if path else None,
                "requestPath": str(path) if path else None, "owner": "creator", "failure": failure,
                "localAlignment": "preserved", "nextAction": "Reconcile this exact attempt; never reserve again"}}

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
        candidates = self.run(["git", "log", "--format=%H", "--diff-filter=A", "--no-renames",
                          f"{request['base']}..HEAD", f"{request['base']}..{remote}", "--",
                          relative.as_posix() + "/checklist.md"]).stdout.splitlines()
        if not candidates:
            return uncertain
        if len(set(candidates)) != 1:
            raise StubError("creation attempt has ambiguous original commit")
        commit = candidates[0]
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
        if self.run(["git", "merge-base", "--is-ancestor", commit, remote], check=False).returncode == 0:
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

    def verify_local_preparation(self, exc: PushFailed) -> tuple[int, int]:
        task = Path(exc.reservation["task_dir"])
        if not task.is_absolute():
            task = self.workspace / task
        relative = task.relative_to(self.workspace)
        if (not re.fullmatch(r"epics/E[0-9]{4}-[^/]+/T[0-9]{4}-[^/]+", relative.as_posix())
                or any(redirected(self.workspace.joinpath(*relative.parts[:i])) for i in range(1, 4))):
            raise StubError("local task identity/path changed")
        original = self.run(["git", "show", f"{exc.commit_sha}:{relative.as_posix()}/checklist.md"]).stdout
        for name in ("checklist.md", "plan.md", "trace.md"):
            path = task / name
            if not prepared_artifact_available(path):
                raise StubError(f"local preparation artifact unavailable: {name}")
        current = read_prepared_checklist(task)
        rules.require_retained_checklist(original, current, exc.reservation["task_id"], remote=False)
        self.run([harness_python(), str(self.checklist_script), "verify", str(task / "checklist.md")])
        return directory_identity(task)

    def pending_result(self, exc: PushFailed, remote: str, epic_dir: Path, attempts: list[dict[str, Any]],
                       *, conflict: bool = False) -> dict[str, Any]:
        if conflict:
            raise StubError("remote task ID collision; exposed identity must not be renumbered")
        identity = self.verify_local_preparation(exc)
        self.require_publication_ancestry(exc.base_sha, exc.commit_sha)
        channel = environment_value("PIVAN_TASK_CREATED_CHANNEL")
        origin = None
        disposition = "unavailable"
        if channel:
            directory = Path(channel)
            context = read_publication_json(directory / "context.json")
            if context.get("schemaVersion") != 1 or canonical_path(Path(context.get("workspaceRoot", ""))) != self.workspace:
                raise StubError("pending origin workspace/version mismatch")
            origin = context["origin"]
            try:
                capability = directory / "pending-capability.json"
                if not record_exists(capability):
                    raise FileNotFoundError("pending publication unsupported")
                capable = read_publication_json(capability)
                if capable != {"schemaVersion": 1, "pendingPublication": 1}:
                    raise StubError("unsupported pending publication capability")
                disposition = "unknown"
            except FileNotFoundError:
                disposition = "unsupported"
        else:
            directory = Path(self.run(["git", "rev-parse", "--path-format=absolute", "--git-path",
                                  "pivan-pending-publications"]).stdout.strip())
            ensure_record_directory(directory)
        request = rules.pending_request(exc.reservation, exc.commit_sha, exc.base_sha, attempts, origin,
                                        str(self.workspace), identity, exc.push.stderr or exc.push.stdout)
        result = request["result"]
        count = 0
        for retained in matching_records(directory, "pending-*.json"):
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
        with publication_lock(path.parent / "publication.lock"):
            identity = self.verify_local_preparation(exc)
            if not rules.same_task_identity(request["taskIdentity"], identity):
                raise StubError("pending task directory replaced")
            remote, published = self.fresh_remote_publication(exc)
            if published:
                recovered = self.recover_published(exc, remote, task.parent, observation_only=True)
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
