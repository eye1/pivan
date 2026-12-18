from __future__ import annotations

import os

import source_setup_io as source
import task_base_recovery_record as record
import task_base_sync as sync
import task_base_sync_git as git
from task_scratch import no_symlink_components
from task_worktree_preflight import OPERATIONS
from worktree_paths import canonical_root, worktree_path


REPO = "pivan-workspace"


def observe(task, workspace, branch, root, result):
    observed = dict(pathPresent=None, head=None, conflictPaths=None, stagedPaths=None, operations=None)
    if result["replacementWorktree"] != str(root):
        observed["message"] = "Configured worktree root differs from this attempt; current effects are unknown."
        return observed
    try:
        no_symlink_components(root.parent, canonical_root())
        observed["pathPresent"] = os.path.lexists(root)
        if observed["pathPresent"]:
            target = sync.Selection(REPO, root, branch, result["base"] or "")
            admin, common = sync.identity(target, task, workspace)
            if (git.text(root, "symbolic-ref", "-q", "HEAD", allowed=(0, 1)) != f"refs/heads/{branch}"
                    or git.text(workspace, "rev-parse", "--absolute-git-dir") != str(common)):
                raise ValueError("Replacement branch or repository changed; current effects are unknown.")
            observed.update(head=git.text(root, "rev-parse", "--verify", "HEAD^{commit}"),
                            operations=[name for name in (*OPERATIONS, "index.lock") if os.path.lexists(admin / name)],
                            conflictPaths=git.names(root, "diff", "--name-only", "--diff-filter=U", "-z", "--"),
                            stagedPaths=git.names(root, "diff", "--cached", "--name-only", "-z", "--"))
    except (ValueError, OSError, RuntimeError) as exc:
        observed["message"] = str(exc)[:800]
    return observed


def recover(task_path, branch, replacement, commits, *, inspect=False):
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
        receipt = record.location(task, workspace, replacement)
        result["receipt"] = str(receipt)
        retained = record.load(receipt, task, workspace, replacement)
        if retained is None:
            if inspect:
                raise sync.Refusal("no-attempt", "No retained attempt for this exact task and replacement.")
            raise sync.Refusal("recovery-retired", "No replacement created. Use task-base-sync on the saved branch for "
                               "base updates; review any feature-authored task state before publishing.")
        for key in result.keys() & retained.keys() - {"status", "fetched", "receipt", "observed"}:
            result[key] = retained[key]
        result["recordedStatus"] = retained["status"]
        result["observed"] = observe(task, workspace, replacement, worktree_path(REPO, replacement), result)
        if inspect:
            result["status"] = "inspected"
        else:
            raise sync.Refusal("attempt-exists", "This replacement already has an attempt. Use --inspect; nothing was replayed.")
    except (ValueError, OSError, RuntimeError) as exc:
        result.update(reason=exc.code if isinstance(exc, sync.Refusal) else "unavailable", message=str(exc)[:1400])
    return result
