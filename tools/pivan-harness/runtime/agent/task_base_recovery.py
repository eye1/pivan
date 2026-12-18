from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path
from types import SimpleNamespace

from git_mutation_lock import BACKGROUND, WriterBusy, git_mutation, kanban_writer, task_folder
import source_setup
import source_setup_io as source
import source_setup_rules as rules
import task_base_recovery_record as record
from task_base_recovery_rules import require_commit_ids
import task_base_sync as sync
import task_base_sync_git as git
from task_scratch import no_symlink_components, path_identity, same_object, task_scratch_path
from task_source_identity import established_branch
from task_source_restore import fresh_start, origin
from task_worktree_preflight import OPERATIONS, preflight as primary_preflight
from worktree_paths import canonical_root, worktree_path


REPO = "pivan-workspace"


@dataclass(frozen=True)
class Recovery:
    workspace: Path
    task: Path
    source: sync.Selection
    target: sync.Selection
    admin: Path
    common: Path
    receipt: Path

    @property
    def alias(self):
        scratch = task_scratch_path(self.task, self.workspace)
        return scratch / "source-allocations" / REPO / self.target.root.name

    def default(self):
        default = sync.select(self.task, self.workspace, REPO)
        named = task_scratch_path(self.task, self.workspace) / "source-worktrees" / REPO
        if (source.read_alias(named) != default.root
                or established_branch(self.task, self.workspace, REPO, self.workspace) != default.branch
                or sync.identity(default, self.task, self.workspace)[1] != self.common):
            raise sync.Refusal("default-uncertain", "Establish the existing repository default through task-source-setup before recovery.")
        return default, source.read_alias(named.parent.parent / "source-worktree")

    def source_state(self):
        if (sync.select(self.task, self.workspace, REPO, self.source.branch) != self.source
                or sync.identity(self.source, self.task, self.workspace) != (self.admin, self.common)
                or git.text(self.workspace, "rev-parse", "--show-toplevel") != str(self.workspace)
                or git.text(self.workspace, "rev-parse", "--absolute-git-dir") != str(self.common)
                or git.text(self.workspace, "symbolic-ref", "-q", "HEAD", allowed=(0, 1)) != "refs/heads/main"):
            raise sync.Refusal("checkout-changed", "Source allocation must still belong to the selected workspace primary on main.")
        state = sync.preflight(self.source, self.admin)
        if origin(self.workspace) != state[1]:
            raise sync.Refusal("origin", "Selected worktree and workspace primary disagree on origin.")
        return state

    def rows(self):
        metadata = self.task / "kanban.json"
        source.ensure_metadata_not_redirected(metadata)
        return rules.current_records(source.read_metadata(metadata), require_schema=True)

    def check_target_absent(self, rows):
        root = self.target.root
        no_symlink_components(root.parent, canonical_root())
        no_symlink_components(self.alias.parent, self.workspace)
        refs = git.run(self.workspace, "worktree", "list", "--porcelain", "-z").stdout.split(b"\0")
        if (any(row.get("name") == REPO and row.get("featureBranch") == self.target.branch for row in rows)
                or os.path.lexists(root) or os.path.lexists(self.alias)
                or os.fsencode(f"worktree {root}") in refs
                or os.fsencode(f"branch refs/heads/{self.target.branch}") in refs):
            raise sync.Refusal("target-occupied", "Replacement allocation, worktree path, registration or alias already exists.")
        primary_preflight(SimpleNamespace(primary=self.workspace, target=root,
                                          write_root=[canonical_root(), root.parent], allow_dirty_primary=False))

    def check_source(self, task_identity, state, default, rows, base):
        if (not same_object(task_identity, path_identity(self.task)) or self.source_state() != state
                or self.default() != default or self.rows() != rows
                or git.text(self.source.root, "rev-parse", "--verify", self.source.tracking) != base):
            raise sync.Refusal("checkout-changed", "Source head, origin, pinned base, default or saved task rows changed; inspect the exact attempt.")

    def check_replacement(self, head, remote):
        if (sync.select(self.task, self.workspace, REPO, self.target.branch) != self.target
                or source.read_alias(self.alias) != self.target.root):
            raise sync.Refusal("target-changed", "Replacement allocation record or alias changed.")
        admin, common = sync.identity(self.target, self.task, self.workspace)
        if common != self.common or sync.preflight(self.target, admin) != (head, remote):
            raise sync.Refusal("target-changed", "Replacement head, repository or origin does not match the recovery plan.")
        return admin


def selected_patches(root, head, base, commits):
    try:
        require_commit_ids(commits, len(head))
    except ValueError as exc:
        raise sync.Refusal("invalid-commit", str(exc)) from exc
    patches = []
    for commit in commits:
        kind = git.text(root, "cat-file", "-t", commit, allowed=(0, 128))
        if kind != "commit" or not git.is_ancestor(root, commit, head) or git.is_ancestor(root, commit, base):
            raise sync.Refusal("invalid-commit", f"{commit} is not a commit in the selected feature-only history.")
        parents = git.text(root, "rev-list", "--parents", "-n", "1", commit).split()
        if len(parents) != 2 or parents[0] != commit:
            raise sync.Refusal("invalid-commit", f"{commit} is not a single-parent commit.")
        parent = parents[1]
        changed = git.diff_paths(root, parent, commit)
        if not changed or sync.operational_paths(root, parent, commit, changed):
            raise sync.Refusal("invalid-commit", f"{commit} is empty or changes operational task state.")
        patches.append(git.patch(root, parent, commit))
    return patches


def apply_pick(plan, expected, commit, patch):
    root = plan.target.root
    staged = git.stage_pick(root, commit)
    if staged.returncode:
        paths = git.names(root, "diff", "--name-only", "--diff-filter=U", "-z", "--")
        if paths:
            return None, paths
        raise sync.Refusal("pick-failed", "Git did not prepare the reviewed commit; inspect the replacement index and worktree.")
    tree = git.text(root, "write-tree", write=True)
    changed = git.diff_paths(root, expected, tree)
    if not changed or git.patch(root, expected, tree) != patch or sync.operational_paths(root, expected, tree, changed):
        raise sync.Refusal("inexact-pick", "The staged change does not exactly match the reviewed patch. No commit was made for this selection.")
    _, common = sync.identity(plan.target, plan.task, plan.workspace)
    if (common != plan.common or git.text(root, "symbolic-ref", "-q", "HEAD", allowed=(0, 1)) != f"refs/heads/{plan.target.branch}"
            or git.text(root, "rev-parse", "--verify", "HEAD^{commit}") != expected):
        raise sync.Refusal("target-changed", "Replacement identity or head changed before committing the reviewed change.")
    head = git.commit_pick(root, commit)
    if git.text(root, "rev-list", "--parents", "-n", "1", head).split() != [head, expected] or (
            git.text(root, "rev-parse", f"{head}^{{tree}}") != tree):
        raise sync.Refusal("inexact-pick", "The committed tree or parent differs from the verified staged change; inspect the replacement.")
    return head, []


def transfer(plan, result, head, remote, commits, patches):
    root = plan.target.root
    for commit, patch in zip(commits, patches):
        plan.check_replacement(head, remote)
        result.update(status="transferring", pendingCommit=commit)
        record.save(plan.receipt, result, plan.task, plan.workspace)
        new_head, conflicts = apply_pick(plan, head, commit, patch)
        if conflicts:
            result.update(status="conflicted", reason="conflict", conflictPaths=conflicts,
                          message="Unresolved changes remain in the replacement index and worktree. Inspect them; recovery will not replay this attempt.")
            return
        head = new_head
        result.update(replacementHead=head, pendingCommit=None)
        result["applied"].append(dict(source=commit, replacement=head))
        record.save(plan.receipt, result, plan.task, plan.workspace)
    plan.check_replacement(head, remote)
    changed = git.diff_paths(root, result["baseHead"], head)
    if sync.operational_paths(root, result["baseHead"], head, changed):
        raise sync.Refusal("inexact-pick", "Replacement diff against the pinned base carries operational task state.")
    result.update(status="recovered", diffPaths=changed)


def execute(plan, commits, result, warn):
    task, workspace = plan.task, plan.workspace
    start_identity = path_identity(task)
    with git_mutation(plan.common, anchor=plan.source.root), kanban_writer(task, wait=BACKGROUND), task_folder(task, workspace, wait=BACKGROUND):
        retained = record.load(plan.receipt, task, workspace, plan.target.branch)
        if retained is not None:
            return retained_result(result, retained, inspect=False)
        if not same_object(start_identity, path_identity(task)):
            raise sync.Refusal("checkout-changed", "Task directory changed before recovery.")
        state = plan.source_state()
        head, remote = state
        default, before_rows = plan.default(), plan.rows()
        if (git.text(plan.source.root, "rev-parse", "--is-shallow-repository") != "false"
                or os.path.lexists(plan.common / "info" / "grafts")):
            raise sync.Refusal("unsupported-history", "Recovery requires complete, ungrafted commit ancestry.")
        result.update(sourceHead=head, fetched=None)
        base = git.fetch(plan.source.root, f"refs/heads/{plan.source.base}", plan.source.tracking)
        result.update(fetched=True, baseHead=base)
        plan.check_source(start_identity, state, default, before_rows, base)
        _, operational = sync.incoming(plan.source, head, base)
        result["operationalPaths"] = operational
        if not operational:
            raise sync.Refusal("not-workspace-task-state", "The fetched base does not reproduce the workspace-task-state refusal.")
        patches = selected_patches(plan.source.root, head, base, commits)
        plan.check_target_absent(before_rows)
        try:
            fresh_start(workspace, plan.target.branch, plan.source.tracking, base, remote)
        except ValueError as exc:
            raise sync.Refusal("target-unavailable", str(exc)) from exc
        plan.check_source(start_identity, state, default, before_rows, base)
        result.update(status="allocating")
        record.save(plan.receipt, result, task, workspace, first=True)
        source_setup.setup(task, workspace, explicit_repo=REPO, repo_path=str(workspace), branch=plan.target.branch,
                           base=f"origin/{plan.target.base}", allow_dirty_primary=False, warn=warn, pin=(base, remote))
        metadata = dict(schemaVersion=1, repositories=before_rows.copy())
        rules.update_repository(metadata, task / "kanban.json", repo=REPO,
                                base=f"origin/{plan.target.base}", branch=plan.target.branch)
        plan.check_source(start_identity, state, default, metadata["repositories"], base)
        plan.check_replacement(base, remote)
        result.update(replacementHead=base, status="transferring")
        record.save(plan.receipt, result, task, workspace)
        transfer(plan, result, base, remote, commits, patches)
        plan.check_source(start_identity, state, default, metadata["repositories"], base)
        record.save(plan.receipt, result, task, workspace)


def retained_result(result, retained, *, inspect):
    for key in result.keys() & retained.keys():
        result[key] = retained[key]
    result.update(recordedStatus=retained["status"], status="inspected" if inspect else "refused")
    if not inspect:
        result.update(reason="attempt-exists", message="This exact replacement already has an attempt record. Inspect it instead of replaying recovery.")


def observe(task, workspace, branch, root, result):
    observed = dict(pathPresent=None, head=None, conflictPaths=None, stagedPaths=None, operations=None)
    try:
        no_symlink_components(root.parent, canonical_root())
        observed["pathPresent"] = os.path.lexists(root)
        if observed["pathPresent"]:
            target = sync.Selection(REPO, root, branch, result["base"] or "")
            admin, common = sync.identity(target, task, workspace)
            if (git.text(root, "symbolic-ref", "-q", "HEAD", allowed=(0, 1)) == f"refs/heads/{branch}"
                    and git.text(workspace, "rev-parse", "--absolute-git-dir") == str(common)):
                observed.update(head=git.text(root, "rev-parse", "--verify", "HEAD^{commit}"),
                                operations=[name for name in (*OPERATIONS, "index.lock") if os.path.lexists(admin / name)],
                                conflictPaths=git.names(root, "diff", "--name-only", "--diff-filter=U", "-z", "--"),
                                stagedPaths=git.names(root, "diff", "--cached", "--name-only", "-z", "--"))
    except (ValueError, OSError, RuntimeError) as exc:
        observed["message"] = str(exc)[:800]
    return observed


def recover(task_path, branch, replacement, commits, *, inspect=False, warn):
    result = dict(status="refused", reason=None, message=None, repo=REPO, sourceBranch=branch, sourceHead=None,
                  sourceWorktree=None, base=None, baseHead=None, fetched=False, replacementBranch=replacement,
                  replacementWorktree=None, replacementHead=None, requestedCommits=list(commits), applied=[],
                  pendingCommit=None, operationalPaths=[], conflictPaths=[], diffPaths=[], receipt=None,
                  recordedStatus=None, observed=None)
    try:
        git.require_environment()
        workspace = source.workspace_root()
        task = source.resolve_task_path(task_path, workspace)
        if (replacement.startswith("-") or git.text(workspace, "check-ref-format", "--branch", replacement,
                                                       allowed=(0, 1, 128)) != replacement):
            raise sync.Refusal("target-name", "Replacement must be a literal Git branch name.")
        root = worktree_path(REPO, replacement)
        receipt = record.location(task, workspace, replacement)
        result.update(receipt=str(receipt), replacementWorktree=str(root))
        retained = record.load(receipt, task, workspace, replacement)
        if retained is not None:
            retained_result(result, retained, inspect=inspect)
        elif inspect:
            raise sync.Refusal("no-attempt", "No retained attempt for this exact task and replacement.")
        else:
            selected = sync.select(task, workspace, REPO, branch)
            result.update(sourceWorktree=str(selected.root), base=selected.base)
            if replacement in (branch, selected.base, "main") or root == selected.root:
                raise sync.Refusal("target-name", "Replacement must be distinct from the source and base branches.")
            admin, common = sync.identity(selected, task, workspace)
            plan = Recovery(workspace, task, selected, sync.Selection(REPO, root, replacement, selected.base),
                            admin, common, receipt)
            execute(plan, commits, result, warn)
    except (ValueError, OSError, RuntimeError, KeyboardInterrupt) as exc:
        partial = result["status"] != "refused"
        reason = exc.code if isinstance(exc, sync.Refusal) else (
            "busy" if isinstance(exc, WriterBusy) else "interrupted" if isinstance(exc, KeyboardInterrupt) else "unavailable")
        result.update(status="partial" if partial else "refused", reason=reason,
                      message=(str(exc) or "Recovery was interrupted.")[:1400])
    if result["status"] == "partial" or result["recordedStatus"] is not None:
        if result["replacementWorktree"] == str(root):
            result["observed"] = observe(task, workspace, replacement, root, result)
        else:
            result["observed"] = {"message": "Configured worktree root differs from this attempt; current effects are unknown."}
    return result
