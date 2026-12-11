from __future__ import annotations

import signal
from pathlib import Path

import dev_process_probes as probes
from audit_rules import (
    WRAPPER_COMMAND_PATTERNS,
    ApplyResult,
    ApplySkippedGroup,
    ApplyStoppedGroup,
    ProcessGroupAudit,
    ProcessInfo,
    attach_process_metadata,
    classify_group,
    descendants_by_parent,
    is_seed,
    matches_any,
    task_ids_for_process,
)


def workspace_related(proc: ProcessInfo, roots: tuple[Path, ...]) -> bool:
    return any(probes.is_under(proc.cwd, root) for root in roots) or str(roots[0]) in proc.command


def collect_group(
    seed: ProcessInfo,
    peers: list[ProcessInfo],
    children: dict[int, list[ProcessInfo]],
    roots: tuple[Path, ...],
) -> list[ProcessInfo]:
    collected = {proc.pid: proc for proc in peers if workspace_related(proc, roots) or proc.pid == seed.pid}
    stack = [seed]
    while stack:
        current = stack.pop()
        for child in children.get(current.pid, []):
            if child.pid not in collected and (workspace_related(child, roots) or matches_any(child.command, WRAPPER_COMMAND_PATTERNS)):
                collected[child.pid] = child
                stack.append(child)
    return sorted(collected.values(), key=lambda proc: proc.pid)


def audit_groups(
    processes: list[ProcessInfo], workspace: Path, worktree_roots: tuple[Path, Path], scan_errors: list[str],
) -> list[ProcessGroupAudit]:
    roots = (workspace, *worktree_roots)
    by_pgid: dict[int, list[ProcessInfo]] = {}
    for proc in processes:
        by_pgid.setdefault(proc.pgid, []).append(proc)
    children = descendants_by_parent(processes)
    groups: dict[int, list[ProcessInfo]] = {}
    for proc in processes:
        if workspace_related(proc, roots) and is_seed(proc, probes.load_repo_patterns(probes.git_root_for(proc.cwd, roots))):
            groups[proc.pgid] = collect_group(proc, by_pgid[proc.pgid], children, roots)
    return [inspect_group(pgid, procs, workspace, worktree_roots, scan_errors) for pgid, procs in sorted(groups.items())]


def inspect_group(
    pgid: int, procs: list[ProcessInfo], workspace: Path, worktree_roots: tuple[Path, Path], scan_errors: list[str],
) -> ProcessGroupAudit:
    scan_errors = [error for error in scan_errors if error]
    task_ids: set[str] = set()
    git_roots: set[Path] = set()
    cwd_roots: set[str] = set()
    listeners: list[str] = []
    config_keep = False
    config_review = False
    for proc in procs:
        task_ids.update(task_ids_for_process(proc))
        repo_root = probes.git_root_for(proc.cwd, (workspace, *worktree_roots))
        _dev_patterns, keep_patterns, review_patterns = probes.load_repo_patterns(repo_root)
        config_keep = config_keep or matches_any(proc.command, keep_patterns)
        config_review = config_review or matches_any(proc.command, review_patterns)
        if proc.cwd:
            cwd_roots.add(proc.cwd)
            if repo_root and probes.is_under(repo_root, workspace):
                git_roots.add(repo_root)
        listeners.extend(proc.listeners)

    refs = probes.task_references(workspace, task_ids)
    dirty_roots = sorted(probes.relative_path(root, workspace) for root in git_roots if probes.git_dirty(root))
    under_worktree = bool(cwd_roots) and all(any(probes.is_under(cwd, root) for root in worktree_roots) for cwd in cwd_roots)
    outside_workspace = any(
        proc.cwd and not probes.is_under(proc.cwd, workspace) and not any(probes.is_under(proc.cwd, root) for root in worktree_roots)
        for proc in procs
    )
    has_ppid_one = any(proc.ppid == 1 for proc in procs)
    bucket, reasons, commands = classify_group(
        pgid, scan_errors=scan_errors, config_keep=config_keep, config_review=config_review,
        outside_workspace=outside_workspace, refs=refs, dirty_roots=dirty_roots,
        under_worktree=under_worktree, has_ppid_one=has_ppid_one, listeners=listeners,
    )
    return ProcessGroupAudit(
        pgid=pgid,
        pids=[proc.pid for proc in procs],
        bucket=bucket,
        reasons=reasons,
        commands=commands,
        task_refs=refs,
        cwd_roots=sorted(probes.relative_path(Path(cwd), workspace) for cwd in cwd_roots),
        listeners=sorted(set(listeners)),
        total_rss_kb=sum(proc.rss_kb for proc in procs),
        has_ppid_one=has_ppid_one,
        dirty_roots=dirty_roots,
        processes=procs,
    )


def build_audit(workspace: Path) -> tuple[list[ProcessGroupAudit], list[str]]:
    worktree_roots = (probes.worktree_root(), workspace / "repos" / "_worktrees")
    processes, ps_error = probes.ps_processes()
    if ps_error:
        return [], [ps_error]
    cwd_by_pid, cwd_error = probes.process_cwds()
    listeners_by_pid, listener_error = probes.process_listeners()
    errors = [error for error in [cwd_error, listener_error] if error]
    attach_process_metadata(processes, cwd_by_pid, listeners_by_pid)
    return audit_groups(processes, workspace, worktree_roots, errors), errors


def wait_for_exit(pids: list[int], timeout: float) -> list[int]:
    deadline = probes.now() + max(timeout, 0)
    remaining = [pid for pid in pids if probes.process_alive(pid)]
    while remaining and probes.now() < deadline:
        probes.pause(min(0.1, max(deadline - probes.now(), 0)))
        remaining = [pid for pid in pids if probes.process_alive(pid)]
    return remaining


def apply_safe_only(groups: list[ProcessGroupAudit], *, term_timeout: float = 2.0) -> ApplyResult:
    stopped: list[ApplyStoppedGroup] = []
    skipped: list[ApplySkippedGroup] = []
    errors: list[str] = []
    current_pgid = probes.current_process_group()

    for group in groups:
        if group.bucket != "safe-stale-task-process":
            skipped.append(ApplySkippedGroup(group.pgid, group.pids, group.bucket, list(group.reasons), group.total_rss_kb))
            continue
        if group.pgid == current_pgid:
            errors.append(f"PGID {group.pgid}: refused to signal current process group")
            skipped.append(ApplySkippedGroup(
                group.pgid, group.pids, group.bucket, ["refused to signal current process group"], group.total_rss_kb,
            ))
            continue

        signals_sent: list[str] = []
        remaining = list(group.pids)
        try:
            probes.signal_group(-group.pgid, signal.SIGTERM)
            signals_sent.append("TERM")
            remaining = wait_for_exit(group.pids, term_timeout)
            if remaining:
                probes.signal_group(-group.pgid, signal.SIGKILL)
                signals_sent.append("KILL")
                remaining = wait_for_exit(group.pids, 0)
        except ProcessLookupError:
            remaining = []
        except PermissionError as exc:
            errors.append(f"PGID {group.pgid}: permission denied while signaling process group: {exc}")
        except OSError as exc:
            errors.append(f"PGID {group.pgid}: failed to signal process group: {exc}")
        stopped.append(ApplyStoppedGroup(group.pgid, group.pids, group.bucket, group.total_rss_kb, signals_sent, remaining))

    reclaimed = sum(group.total_rss_kb for group in stopped if not group.remaining_pids and group.signals_sent)
    return ApplyResult("safe-only", stopped, skipped, errors, reclaimed)


def cleanup_safe(workspace: Path) -> tuple[list[ProcessGroupAudit], list[str], ApplyResult]:
    groups, errors = build_audit(workspace)
    return groups, errors, apply_safe_only(groups)
