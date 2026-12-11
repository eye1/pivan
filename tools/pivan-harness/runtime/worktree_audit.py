from __future__ import annotations

from pathlib import Path

import worktree_audit_probes as probes
from audit_rules import (
    WorktreeAudit,
    branch_delete_command,
    can_delete_branch,
    classify,
    missing_cleanup_base,
    relative_path,
    task_needles,
    worktree_remove_command,
)
from worktree_paths import canonical_root, worktree_path


def audit_worktree(
    workspace: Path, repo_name: str, path: Path, cwd_map: dict[str, list[str]], process_scan_error: str | None,
) -> WorktreeAudit:
    base_repo = probes.primary_repo_for(workspace, repo_name)
    audit = WorktreeAudit(path=relative_path(path, workspace), repo=repo_name,
                          base_repo=relative_path(base_repo, workspace) if base_repo else None)
    audit.size_kib = probes.directory_size_kib(path)
    if not probes.has_git_marker(path):
        audit.reasons.append("unregistered directory has no local .git marker; Git parent discovery is forbidden")
    elif not probes.resolves_to_checkout(path):
        audit.reasons.append("local .git marker does not resolve to this directory")
    else:
        audit.registered = probes.registered_worktree(base_repo, path)
        if not audit.registered:
            audit.reasons.append("local .git marker is not present in canonical git worktree registrations")
    if audit.registered:
        audit.branch = probes.git_branch(path)
        audit.head = probes.git_head(path)
        audit.clean, audit.tracked_dirty, audit.untracked, audit.ignored = probes.git_status(path)
        audit.upstream = probes.git_upstream(path)
        audit.behind, audit.ahead = probes.git_ahead_behind(path)
        if audit.branch and audit.branch != "HEAD":
            audit.canonical_target = str(worktree_path(repo_name, audit.branch))
        audit.remote_branch = probes.local_remote_branch_state(path, audit.branch)
        audit.pr_state, audit.pr_url = probes.pr_state(path, audit.branch)
        audit.process_pids = probes.pids_under(path, cwd_map) if not process_scan_error else []
        audit.process_commands = probes.process_commands(audit.process_pids)
        audit.task_refs = probes.task_references(workspace, task_needles(path, workspace, audit.branch))
    classify(audit, process_scan_error)
    if audit.bucket == "safe-to-remove":
        add_cleanup_commands(audit, path, workspace)
    return audit


def add_cleanup_commands(audit: WorktreeAudit, path: Path, workspace: Path) -> None:
    base_repo = probes.primary_repo_for(workspace, audit.repo)
    if not base_repo:
        missing_cleanup_base(audit)
        return
    base_path = relative_path(base_repo, workspace)
    audit.commands.append(worktree_remove_command(base_path, probes.resolved_target(path)))
    if audit.branch and can_delete_branch(audit.branch) and probes.local_branch_exists(base_repo, audit.branch):
        audit.commands.append(branch_delete_command(relative_path(base_repo, workspace), audit.branch))


def build_audit(workspace: Path) -> tuple[list[WorktreeAudit], list[Path]]:
    app_root, legacy_root = canonical_root(), workspace / "repos" / "_worktrees"
    cwd_map, process_scan_error = probes.process_cwds()
    roots = probes.worktree_roots(app_root, legacy_root)
    items = [
        audit_worktree(workspace, repo_name, path, cwd_map, process_scan_error)
        for root in roots
        for repo_name, path in probes.discover_worktrees(root, legacy_root)
    ]
    return items, roots
