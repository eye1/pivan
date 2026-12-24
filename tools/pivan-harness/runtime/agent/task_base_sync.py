from __future__ import annotations

from contextlib import nullcontext
from dataclasses import dataclass
import os
from pathlib import Path
import re

from git_mutation_lock import BACKGROUND, COMMAND, GIT_MUTATION_WAIT, GitMutationBusy, git_mutation, task_folder
import source_setup_io as source
import source_setup_rules as rules
import task_base_sync_git as git
from task_scratch import no_symlink_components, path_identity, same_object, task_scratch_path
from task_worktree_owner import read_owner, registration_paths
from task_worktree_preflight import EPIC_SUMMARY, OPERATIONS, TASK_STATE, summary_pattern
from worktree_paths import repo_root, worktree_path


class Refusal(ValueError):
    def __init__(self, code, message):
        self.code = code
        super().__init__(message)


@dataclass(frozen=True)
class Selection:
    repo: str
    root: Path
    branch: str
    base: str

    @property
    def tracking(self):
        return f"refs/remotes/origin/{self.base}"


def selected_root(scratch, workspace, repo, branches, branch):
    if branch not in branches:
        raise Refusal("selection", f"No saved allocation for branch {branch!r} in repository {repo!r}.")
    root = worktree_path(repo, branch)
    segment = rules.source_alias_segment(repo)
    alias = scratch / "source-allocations" / segment / root.name
    no_symlink_components(alias.parent, workspace)
    target, occupied = source.probe_alias(alias)
    if target is not None or occupied:
        if target != root:
            raise Refusal("selection", f"Source alias disagrees with the canonical worktree: {alias}")
        return root
    alias = scratch / "source-worktrees" / segment
    no_symlink_components(alias.parent, workspace)
    target, occupied = source.probe_alias(alias)
    if occupied or (target is not None and target not in {worktree_path(repo, saved) for saved in branches}):
        raise Refusal("selection", f"Default source alias does not identify a saved allocation: {alias}")
    return root


def default_allocation(scratch, workspace, repo, branches):
    alias = scratch / "source-worktrees" / rules.source_alias_segment(repo)
    no_symlink_components(alias.parent, workspace)
    root = source.read_alias(alias)
    if root is None and (len(branches) != 1 or alias.exists()):
        raise Refusal("selection", "No unambiguous default source worktree; reconcile with task-source-setup.")
    if len(branches) == 1:
        branch = next(iter(branches))
        if root is None:
            root = worktree_path(repo, branch)
    else:
        matches = [branch for branch in branches if worktree_path(repo, branch) == root]
        if len(matches) != 1:
            raise Refusal("selection", "Default source alias does not identify a saved allocation; reconcile with task-source-setup.")
        branch = matches[0]
    return branch, root


def select(task, workspace, repo, branch=None):
    catalog = task.parent / "repos.json"
    repo = rules.choose_repository(repo, [] if repo else source.repos_from_catalog(task.parent), catalog)
    metadata = task / "kanban.json"
    source.ensure_metadata_not_redirected(metadata)
    records = rules.matching_records(rules.current_records(source.read_metadata(metadata), require_schema=True), repo)
    branches = rules.recorded_branches(records)
    if not branches:
        raise Refusal("selection", "No saved feature branch; run task-source-setup for this task/repository first.")
    scratch = task_scratch_path(task, workspace)
    if branch is None:
        branch, root = default_allocation(scratch, workspace, repo, branches)
    else:
        root = selected_root(scratch, workspace, repo, branches, branch)
    if not root.is_absolute() or ".." in root.parts:
        raise Refusal("selection", "Source alias target must be an absolute physical worktree path.")
    if not root.is_dir():
        raise Refusal("selection", "Source worktree is absent; recover it with task-source-setup before syncing.")
    if root == workspace or (root / ".git").is_dir():
        raise Refusal("primary-checkout", "Refusing to sync a primary checkout; use the task's linked worktree.")
    base = next(row.get("baseBranch") for row in records if row.get("featureBranch") == branch)
    if not isinstance(base, str) or not base:
        raise Refusal("selection", "No saved base for this allocation; reconcile with task-source-setup.")
    return Selection(repo, root, branch, base.removeprefix("origin/"))


def identity(selection, task, workspace):
    root = selection.root
    no_symlink_components(root, repo_root(selection.repo))
    admin, common = registration_paths(root)
    receipt = read_owner(root, admin)
    if (receipt.get("exclusive") is not True or receipt.get("workspace") != str(workspace)
            or receipt.get("task") != task.relative_to(workspace).as_posix()
            or not same_object(receipt.get("workspaceIdentity"), path_identity(workspace))
            or not same_object(receipt.get("taskIdentity"), path_identity(task))
            or git.text(root, "rev-parse", "--show-toplevel") != str(root)):
        raise Refusal("selection", "Source worktree ownership or checkout root disagrees with the saved task.")
    return admin, common


def preflight(selection, admin):
    root, base = selection.root, selection.base
    if not base or base.startswith("-") or git.run(root, "check-ref-format", f"refs/heads/{base}", allowed=(0, 1)).returncode:
        raise Refusal("selection", "Saved base must name an origin branch.")
    current = git.text(root, "symbolic-ref", "-q", "HEAD", allowed=(0, 1))
    if not current:
        raise Refusal("detached-head", "Source worktree has detached HEAD; restore the recorded feature branch first.")
    if current == f"refs/heads/{base}":
        raise Refusal("base-checkout", "Source worktree is on the base branch, not the task branch.")
    if current != f"refs/heads/{selection.branch}":
        raise Refusal("selection", "Checked-out branch disagrees with the saved feature branch.")
    for operation in (*OPERATIONS, "index.lock"):
        if os.path.lexists(admin / operation):
            raise Refusal("git-in-progress", f"Git operation or lock present: {operation}; reconcile it before syncing.")
    if git.run(root, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none").stdout:
        raise Refusal("dirty-worktree", "Source worktree is dirty; commit reviewed changes or put them aside before syncing.")
    origin = git.text(root, "remote", "get-url", "--all", "origin", allowed=(0, 2)).splitlines()
    if len(origin) != 1 or not origin[0]:
        raise Refusal("origin", "Require one configured fetch URL for origin; local-only repositories cannot sync.")
    if git.text(root, "symbolic-ref", "-q", selection.tracking, allowed=(0, 1)):
        raise Refusal("selection", "Origin tracking ref is symbolic; reconcile it before fetching the base.")
    if git.run(root, "config", "--get-all", f"branch.{selection.branch}.mergeOptions", allowed=(0, 1)).returncode == 0:
        raise Refusal("merge-options", "Custom branch merge options are configured; reconcile them before using managed base sync.")
    return git.text(root, "rev-parse", "--verify", "HEAD^{commit}"), origin[0]


def generated_lines(root, commit, path):
    tree = git.run(root, "ls-tree", "-z", commit, "--", path).stdout
    if not tree.startswith((b"100644 blob ", b"100755 blob ")):
        return []
    pattern = summary_pattern(path)
    return [line for line in git.run(root, "show", f"{commit}:{path}").stdout.splitlines(keepends=True)
            if re.fullmatch(pattern, line)]


def operational_paths(root, before, after, changed):
    return [path for path in changed if TASK_STATE.fullmatch(path) or (
        (path == "README.md" or EPIC_SUMMARY.fullmatch(path))
        and generated_lines(root, before, path) != generated_lines(root, after, path))]


def workspace_fork(root, head, base):
    forks = git.text(root, "merge-base", "--all", head, base, allowed=(0, 1)).splitlines()
    if len(forks) != 1:
        raise Refusal("unsupported-history", "Cannot identify one workspace base ancestor. Inspect history before publishing.")
    return forks[0]


def feature_state(root, head, base):
    paths = set()
    history = git.text(root, "rev-list", "--parents", f"{base}..{head}", "--")
    for row in history.splitlines():
        commit, *parents = row.split()
        if not parents:
            raise Refusal("unsupported-history", "Unexpected workspace history root. Inspect ancestry before publishing.")
        before = parents[0] if len(parents) == 1 else workspace_fork(root, commit, base)
        paths.update(operational_paths(root, before, commit, git.diff_paths(root, before, commit)))
    return sorted(paths)


def check_state(result, paths):
    result["operationalPaths"] = paths
    if paths:
        raise Refusal("workspace-task-state", "Feature history introduces operational task state. Do not push; "
                      "review the listed paths and reconcile the feature commits before syncing again.")


def describe(selection, result, head, base, common):
    root = selection.root
    result["baseHead"] = base
    workspace = selection.repo == "pivan-workspace"
    if workspace:
        if (git.text(root, "rev-parse", "--is-shallow-repository") != "false"
                or os.path.lexists(common / "info" / "grafts")):
            raise Refusal("unsupported-history", "Workspace sync requires complete, ungrafted ancestry. Inspect history before publishing.")
        forks = [workspace_fork(root, head, base)]
    else:
        forks = git.text(root, "merge-base", "--all", head, base).splitlines()
    result["incomingPaths"] = sorted({path for fork in forks for path in git.diff_paths(root, fork, base)})
    result["diffCheck"] = git.diff_check(root, base, head)
    if workspace:
        check_state(result, feature_state(root, head, base))
        return forks[0]


def preview(selection, admin, common, result):
    head, _ = preflight(selection, admin)
    result.update(beforeHead=head, head=head)
    base = git.text(selection.root, "rev-parse", "--verify", "--quiet", f"{selection.tracking}^{{commit}}", allowed=(0, 1))
    result["message"] = "Local preview only; the tracking ref may be stale. Run sync before publishing."
    if base:
        describe(selection, result, head, base, common)
    elif selection.repo == "pivan-workspace":
        raise Refusal("missing-base", "No local tracking commit to check workspace history against. Run sync to fetch it.")
    result["status"] = "dry-run"


def verify_workspace_merge(root, result, expected):
    head, base, after = result["beforeHead"], result["baseHead"], result["head"]
    if git.text(root, "rev-list", "--parents", "-1", after).split() != [after, head, base]:
        raise Refusal("checkout-changed", "Unexpected workspace merge parents. Inspect the result before publishing.")
    check_state(result, operational_paths(root, base, after, git.diff_paths(root, base, after)))
    if git.patch(root, base, after) != expected:
        raise Refusal("feature-changed", "Merge changed the feature patch. Inspect the resulting diff before publishing.")


def integrate(selection, task, workspace, admin, common, result, *, repo, branch, task_id):
    root = selection.root
    with git_mutation(common, anchor=root, wait=GIT_MUTATION_WAIT), task_folder(task, workspace, wait=BACKGROUND) as current_id:
        if (current_id != task_id or select(task, workspace, repo, branch) != selection
                or identity(selection, task, workspace) != (admin, common)):
            raise Refusal("selection", "Source allocation changed; inspect it before syncing.")
        head, origin = preflight(selection, admin)
        result.update(beforeHead=head, head=head, fetched=None)
        base = git.fetch(root, f"refs/heads/{selection.base}", selection.tracking)
        result.update(fetched=True, baseHead=base)
        if (identity(selection, task, workspace) != (admin, common)
                or preflight(selection, admin) != (head, origin)):
            raise Refusal("checkout-changed", "Feature head or origin changed during fetch; inspect before merging.")
        fork = describe(selection, result, head, base, common)
        current = git.is_ancestor(root, base, head)
        fast_forward = not current and git.is_ancestor(root, head, base)
        expected = None
        if fork:
            if not current and not fast_forward:
                expected = git.patch(root, fork, head)
            if (select(task, workspace, repo, branch) != selection
                    or identity(selection, task, workspace) != (admin, common)
                    or preflight(selection, admin) != (head, origin)
                    or git.text(root, "rev-parse", "--verify", selection.tracking) != base):
                raise Refusal("checkout-changed", "Workspace changed during history checks. Inspect before syncing again.")
        if current:
            result["status"] = "up-to-date"
            return
        result.update(mergeAttempted=True, head=None)
        merged = git.merge(root, base)
        result["head"] = git.text(root, "rev-parse", "--verify", "HEAD^{commit}")
        if merged.returncode:
            paths = git.names(root, "diff", "--name-only", "--diff-filter=U", "-z", "--")
            if paths and (admin / "MERGE_HEAD").is_file():
                result.update(status="conflicted", conflictPaths=paths,
                              message="Merge left in place; follow resolve-conflicts before validating or publishing.")
                return
            detail = os.fsdecode(merged.stderr or merged.stdout).strip()[:800]
            raise Refusal("git-error", f"Git merge did not complete; inspect the worktree before retrying. {detail}")
        if (fast_forward and result["head"] != base) or not git.is_ancestor(root, base, result["head"]):
            raise Refusal("checkout-changed", "Merge result does not contain the expected base; inspect before retrying.")
        after = result["head"]
        result["diffCheck"] = git.diff_check(root, base, after)
        if fork:
            if expected is not None:
                verify_workspace_merge(root, result, expected)
            if identity(selection, task, workspace) != (admin, common) or preflight(selection, admin) != (after, origin):
                raise Refusal("checkout-changed", "Workspace checkout changed during merge. Inspect before publishing.")
        result["status"] = "fast-forwarded" if fast_forward else "merged"


def sync(task_path, repo=None, *, branch=None, dry_run=False):
    result = dict(status="refused", reason=None, message=None, repo=None, worktree=None, branch=None,
                  base=None, beforeHead=None, head=None, baseHead=None, fetched=False, mergeAttempted=False, dryRun=dry_run,
                  incomingPaths=[], conflictPaths=[], operationalPaths=[], diffCheck=[])
    try:
        git.require_environment()
        workspace = source.workspace_root()
        task = source.resolve_task_path(task_path, workspace)
        with nullcontext() if dry_run else task_folder(task, workspace, wait=COMMAND) as task_id:
            selection = select(task, workspace, repo, branch)
            result.update(repo=selection.repo, worktree=str(selection.root), branch=selection.branch, base=selection.base)
            admin, common = identity(selection, task, workspace)
            if dry_run:
                preview(selection, admin, common, result)
        if not dry_run:
            integrate(selection, task, workspace, admin, common, result, repo=repo, branch=branch, task_id=task_id)
    except (ValueError, OSError, RuntimeError) as exc:
        if isinstance(exc, Refusal):
            reason = exc.code
        elif isinstance(exc, GitMutationBusy):
            reason = "git-busy"
        elif isinstance(exc, git.GitFailure):
            reason = "git-error"
        else:
            reason = "unavailable"
        result.update(status="refused", reason=reason, message=str(exc))
    return result
