from __future__ import annotations

import re
import shlex
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path


TASK_ID_RE = re.compile(r"\bT[0-9]{3,4}\b", re.IGNORECASE)


ACTIVE_STATUSES = ("🟡 In progress", "🟡 Not started", "🔵 Proposed", "🔴 Blocked")


TERMINAL_STATUSES = ("✅ Done", "❌ Cancelled")


def task_ids_in(text: str) -> set[str]:
    return {match.upper() for match in TASK_ID_RE.findall(text)}


def checklist_status(text: str) -> str:
    for line in text.splitlines():
        if line.startswith("## Status:"):
            return line.split(":", 1)[1].strip()
    return "unknown"


DEFAULT_DEV_COMMAND_PATTERNS = [
    r"\bnpm\s+(run|exec|start)\b.*\b(dev|dev:restart|vite|tauri|serve|preview)\b",
    r"\b(pnpm|yarn|bun)\s+(run\s+)?(dev|start|serve|preview)\b",
    r"\b(vite|next|nuxt|astro)\b.*\b(dev|serve|preview)?\b",
    r"\bwebpack(-dev-server)?\b|\bwebpack\b.*\bserve\b",
    r"\btauri\b.*\bdev\b",
    r"\besbuild\b.*\b(service|serve|--servedir)\b",
]


WRAPPER_COMMAND_PATTERNS = [
    r"\b(npm|pnpm|yarn|bun|node|tsx|vite|tauri|cargo|python\d?|sh|bash|zsh)\b",
]


@dataclass
class ProcessInfo:
    pid: int
    ppid: int
    pgid: int
    stat: str
    etime: str
    pcpu: str
    rss_kb: int
    command: str
    cwd: str | None = None
    listeners: list[str] = field(default_factory=list)


@dataclass
class DevTaskReference:
    task_id: str
    path: str
    status: str
    locked: bool


@dataclass
class ProcessGroupAudit:
    pgid: int
    pids: list[int]
    bucket: str
    reasons: list[str]
    commands: list[str]
    task_refs: list[DevTaskReference]
    cwd_roots: list[str]
    listeners: list[str]
    total_rss_kb: int
    has_ppid_one: bool
    dirty_roots: list[str]
    processes: list[ProcessInfo]


@dataclass
class ApplyStoppedGroup:
    pgid: int
    pids: list[int]
    bucket: str
    total_rss_kb: int
    signals_sent: list[str]
    remaining_pids: list[int]


@dataclass
class ApplySkippedGroup:
    pgid: int
    pids: list[int]
    bucket: str
    reasons: list[str]
    total_rss_kb: int


@dataclass
class ApplyResult:
    mode: str
    stopped_groups: list[ApplyStoppedGroup]
    skipped_groups: list[ApplySkippedGroup]
    errors: list[str]
    reclaimed_rss_kb: int


def parse_ps(output: str) -> list[ProcessInfo]:
    items: list[ProcessInfo] = []
    for raw in output.splitlines():
        line = raw.strip()
        if not line:
            continue
        parts = line.split(None, 7)
        if len(parts) < 8:
            continue
        try:
            pid = int(parts[0])
            ppid = int(parts[1])
            pgid = int(parts[2])
            rss_kb = int(float(parts[6]))
        except ValueError:
            continue
        items.append(
            ProcessInfo(
                pid=pid,
                ppid=ppid,
                pgid=pgid,
                stat=parts[3],
                etime=parts[4],
                pcpu=parts[5],
                rss_kb=rss_kb,
                command=parts[7],
            )
        )
    return items


def parse_dev_cwds(output: str) -> dict[int, str]:
    cwd_by_pid: dict[int, str] = {}
    current_pid: int | None = None
    for raw in output.splitlines():
        if raw.startswith("p"):
            try:
                current_pid = int(raw[1:])
            except ValueError:
                current_pid = None
        elif raw.startswith("n") and current_pid is not None:
            cwd_by_pid[current_pid] = raw[1:]
    return cwd_by_pid


def parse_lsof_listeners(output: str) -> dict[int, list[str]]:
    listeners: dict[int, list[str]] = {}
    current_pid: int | None = None
    for raw in output.splitlines():
        if raw.startswith("p"):
            try:
                current_pid = int(raw[1:])
            except ValueError:
                current_pid = None
        elif raw.startswith("n") and current_pid is not None:
            name = raw[1:]
            if is_local_listener(name):
                listeners.setdefault(current_pid, []).append(name)
    return listeners


def is_local_listener(name: str) -> bool:
    value = name.lower()
    return (
        "127.0.0.1:" in value
        or "localhost:" in value
        or "[::1]:" in value
        or value.startswith("*:localhost")
        or re.search(r"(^|->|\s)\*:\d+", value) is not None
    )


def matches_any(command: str, patterns: list[str]) -> bool:
    return any(re.search(pattern, command, flags=re.IGNORECASE) for pattern in patterns)


def task_ids_for_process(proc: ProcessInfo) -> set[str]:
    haystack = " ".join(part for part in [proc.command, proc.cwd or ""] if part)
    return task_ids_in(haystack)


def is_seed(proc: ProcessInfo, patterns: tuple[list[str], list[str], list[str]]) -> bool:
    dev_patterns, keep_patterns, review_patterns = patterns
    if matches_any(proc.command, keep_patterns):
        return False
    if matches_any(proc.command, review_patterns):
        return True
    return matches_any(proc.command, dev_patterns) or bool(proc.listeners)


def descendants_by_parent(processes: list[ProcessInfo]) -> dict[int, list[ProcessInfo]]:
    children: dict[int, list[ProcessInfo]] = {}
    for proc in processes:
        children.setdefault(proc.ppid, []).append(proc)
    return children


def attach_process_metadata(processes: list[ProcessInfo], cwd_by_pid: dict[int, str], listeners_by_pid: dict[int, list[str]]) -> list[ProcessInfo]:
    for proc in processes:
        proc.cwd = cwd_by_pid.get(proc.pid)
        proc.listeners = listeners_by_pid.get(proc.pid, [])
    return processes


def classify_group(
    pgid: int,
    *,
    scan_errors: list[str],
    config_keep: bool,
    config_review: bool,
    outside_workspace: bool,
    refs: list[DevTaskReference],
    dirty_roots: list[str],
    under_worktree: bool,
    has_ppid_one: bool,
    listeners: list[str],
) -> tuple[str, list[str], list[str]]:
    active_refs = [ref for ref in refs if ref.status.startswith(ACTIVE_STATUSES) or (ref.locked and not ref.status.startswith(TERMINAL_STATUSES))]
    terminal_refs = [ref for ref in refs if ref.status.startswith(TERMINAL_STATUSES) and not ref.locked]
    reasons: list[str] = []
    commands: list[str] = []

    if scan_errors:
        bucket = "scan-unavailable"
        reasons.append("; ".join(scan_errors))
    elif config_keep:
        bucket = "keep-production-user-owned"
        reasons.append("repo-local dev-process audit config matched a keep pattern")
    elif config_review:
        bucket = "review-ambiguous"
        reasons.append("repo-local dev-process audit config matched an always-review pattern")
    elif outside_workspace:
        bucket = "keep-production-user-owned"
        reasons.append("one or more process cwd values are outside this workspace")
    elif active_refs:
        bucket = "keep-active-task-pr"
        reasons.append("active or locked non-terminal task reference found")
    elif dirty_roots:
        bucket = "review-dirty-unknown"
        reasons.append("git root has dirty/untracked files")
    elif terminal_refs and under_worktree and has_ppid_one:
        bucket = "safe-stale-task-process"
        reasons.append("terminal unlocked task reference, task worktree cwd, and orphan PPID=1 signal")
        commands.extend(kill_commands(pgid))
    elif terminal_refs and under_worktree:
        bucket = "review-ambiguous"
        reasons.append("terminal task worktree found, but no orphan PPID=1 signal; review before stopping")
    elif not refs:
        bucket = "review-ambiguous"
        reasons.append("no task reference detected from cwd/command")
    else:
        bucket = "review-ambiguous"
        reasons.append("ownership is not safe enough for cleanup")

    if listeners:
        reasons.append(f"localhost/all-interface listener(s): {', '.join(sorted(set(listeners))[:4])}")
    return bucket, reasons, commands


def kill_commands(pgid: int) -> list[str]:
    pg = shlex.quote(str(pgid))
    return [
        f"kill -TERM -{pg}",
        f"sleep 2 && kill -KILL -{pg}  # only if processes in this group are still running",
    ]


def dev_report_lines(groups: list[ProcessGroupAudit], errors: list[str]) -> Iterator[str]:
    if errors:
        yield f"Scan warnings: {'; '.join(errors)}"
    if not groups:
        yield "No workspace localhost dev-server process groups found."
        return
    order = [
        "safe-stale-task-process",
        "keep-active-task-pr",
        "keep-production-user-owned",
        "review-ambiguous",
        "review-dirty-unknown",
        "scan-unavailable",
    ]
    title = {
        "safe-stale-task-process": "✅ SAFE STALE TASK PROCESS",
        "keep-active-task-pr": "🔒 KEEP — ACTIVE TASK/PR",
        "keep-production-user-owned": "🟡 KEEP — PRODUCTION/USER-OWNED",
        "review-ambiguous": "⚠️ REVIEW — AMBIGUOUS",
        "review-dirty-unknown": "⚠️ REVIEW — DIRTY/UNKNOWN",
        "scan-unavailable": "❓ REVIEW — SCAN UNAVAILABLE",
    }
    for bucket in order:
        items = [group for group in groups if group.bucket == bucket]
        if not items:
            continue
        yield title[bucket]
        for group in items:
            rss_mb = group.total_rss_kb / 1024
            yield f"  PGID {group.pgid} · PIDs {', '.join(str(pid) for pid in group.pids)} · RSS {rss_mb:.1f} MB"
            if group.cwd_roots:
                yield f"    cwd: {', '.join(group.cwd_roots[:4])}"
            if group.listeners:
                yield f"    listeners: {', '.join(group.listeners[:6])}"
            if group.task_refs:
                refs = ", ".join(f"{ref.path} [{ref.status}{', locked' if ref.locked else ''}]" for ref in group.task_refs)
                yield f"    task_refs: {refs}"
            for proc in group.processes[:8]:
                ppid = " PPID=1" if proc.ppid == 1 else ""
                yield f"    {proc.pid} ppid={proc.ppid} pgid={proc.pgid}{ppid}: {proc.command}"
            if len(group.processes) > 8:
                yield f"    ... {len(group.processes) - 8} more process(es)"
            yield f"    reason: {'; '.join(group.reasons)}"
        yield ''
    counts = {bucket: sum(1 for group in groups if group.bucket == bucket) for bucket in order}
    yield "Summary: " + " · ".join(f"{counts[bucket]} {bucket}" for bucket in order if counts[bucket])
    if any(group.bucket == "safe-stale-task-process" for group in groups):
        yield "Safe stale task processes are stopped automatically by the Pivan app's cleanup."


@dataclass
class WorktreeTaskReference:
    task_id: str
    path: str
    status: str
    locked: bool
    mentions_worktree: bool


@dataclass
class WorktreeAudit:
    path: str
    repo: str
    base_repo: str | None
    branch: str | None = None
    head: str | None = None
    registered: bool = False
    clean: bool = False
    tracked_dirty: list[str] = field(default_factory=list)
    untracked: list[str] = field(default_factory=list)
    ignored: list[str] = field(default_factory=list)
    upstream: str | None = None
    behind: int | None = None
    ahead: int | None = None
    size_kib: int | None = None
    canonical_target: str | None = None
    remote_branch: str = "unknown"
    pr_state: str = "unknown"
    pr_url: str | None = None
    process_pids: list[str] = field(default_factory=list)
    process_commands: dict[str, str] = field(default_factory=dict)
    task_refs: list[WorktreeTaskReference] = field(default_factory=list)
    bucket: str = "review-unknown"
    reasons: list[str] = field(default_factory=list)
    commands: list[str] = field(default_factory=list)


def relative_path(path: Path, workspace: Path) -> str:
    try:
        return str(path.relative_to(workspace))
    except ValueError:
        return str(path)


def task_needles(path: Path, workspace: Path, branch: str | None) -> set[str]:
    needles = {relative_path(path, workspace), str(path)}
    if branch:
        needles.add(branch)
    return needles


def task_ids_for_needles(needles: set[str]) -> set[str]:
    return task_ids_in(" ".join(needles))


def parse_worktree_cwds(output: str) -> dict[str, list[str]]:
    cwd_map: dict[str, list[str]] = {}
    current_pid: str | None = None
    for raw in output.splitlines():
        if raw.startswith("p"):
            current_pid = raw[1:]
        elif raw.startswith("n") and current_pid:
            cwd_map.setdefault(raw[1:], []).append(current_pid)
    return cwd_map


def classify(audit: WorktreeAudit, process_scan_error: str | None) -> None:
    active_refs = [ref for ref in audit.task_refs if ref.status.startswith(ACTIVE_STATUSES)]
    locked_terminal_refs = [ref for ref in audit.task_refs if ref.locked and ref.status.startswith(TERMINAL_STATUSES)]
    terminal_refs = [ref for ref in audit.task_refs if ref.status.startswith(TERMINAL_STATUSES)]

    if audit.base_repo is None:
        audit.bucket = "review-error"
        audit.reasons.append("primary repo not found")
        return
    if not audit.registered:
        audit.bucket = "review-unregistered"
        if not audit.reasons:
            audit.reasons.append("directory is not registered to the canonical repository")
        return
    if not audit.branch:
        audit.bucket = "review-error"
        audit.reasons.append("not a readable git worktree")
        return
    if active_refs:
        audit.bucket = "keep-active-task"
        audit.reasons.append("active non-terminal task reference found")
        if audit.process_pids:
            audit.reasons.append("running process belongs to active task")
        return
    if audit.pr_state == "OPEN":
        audit.bucket = "keep-active-pr"
        audit.reasons.append("GitHub PR is still open")
        if audit.process_pids:
            audit.reasons.append("running process belongs to open PR worktree")
        return
    if locked_terminal_refs:
        audit.bucket = "review-stale-lock"
        audit.reasons.append("terminal task still has a lock; review/release stale lock before cleanup")
        return
    if process_scan_error:
        audit.bucket = "review-process-unknown"
        audit.reasons.append(f"process scan unavailable: {process_scan_error}")
        return
    if audit.process_pids:
        audit.bucket = "review-running-process"
        audit.reasons.append("one or more processes have cwd inside the worktree; inspect/stop them before cleanup")
        return
    if not audit.clean:
        audit.bucket = "review-dirty"
        if audit.tracked_dirty:
            audit.reasons.append(f"tracked changes: {len(audit.tracked_dirty)}")
        if audit.untracked:
            audit.reasons.append(f"untracked files: {len(audit.untracked)}")
        return
    if audit.pr_state in ("MERGED", "CLOSED"):
        audit.bucket = "safe-to-remove"
        audit.reasons.append(f"PR is {audit.pr_state.lower()} and worktree is clean")
    elif terminal_refs and audit.remote_branch == "absent-local-ref":
        audit.bucket = "safe-to-remove"
        audit.reasons.append("task is terminal, remote branch ref absent, and worktree is clean")
    else:
        audit.bucket = "review-unknown"
        audit.reasons.append("no merged/closed PR proof or terminal-task + absent-remote proof")
        return


def missing_cleanup_base(audit: WorktreeAudit) -> None:
    audit.bucket = "review-error"
    audit.reasons.append("primary repo not found while building cleanup commands")
    audit.commands.clear()


def worktree_remove_command(base_repo: str, target: str) -> str:
    return f"git -C {shlex.quote(base_repo)} worktree remove {shlex.quote(target)}"


def can_delete_branch(branch: str | None) -> bool:
    return bool(branch and branch not in ("HEAD", "main", "master", "dev", "staging"))


def branch_delete_command(base_repo: str, branch: str) -> str:
    return f"git -C {shlex.quote(base_repo)} branch -D {shlex.quote(branch)}"


def worktree_report_lines(items: list[WorktreeAudit]) -> Iterator[str]:
    order = [
        "safe-to-remove",
        "keep-active-pr",
        "keep-active-task",
        "review-running-process",
        "review-stale-lock",
        "review-dirty",
        "review-unregistered",
        "review-process-unknown",
        "review-unknown",
        "review-error",
    ]
    title = {
        "safe-to-remove": "✅ SAFE TO REMOVE",
        "keep-active-pr": "🟡 KEEP — ACTIVE PR",
        "keep-active-task": "🔒 KEEP — ACTIVE TASK",
        "review-running-process": "⚠️ REVIEW — RUNNING PROCESS",
        "review-stale-lock": "⚠️ REVIEW — STALE LOCK",
        "review-dirty": "⚠️ REVIEW — DIRTY/UNTRACKED",
        "review-unregistered": "⛔ REVIEW — UNREGISTERED RESIDUAL",
        "review-process-unknown": "⚠️ REVIEW — PROCESS SCAN UNKNOWN",
        "review-unknown": "❓ REVIEW — UNKNOWN/ORPHAN",
        "review-error": "❌ REVIEW — ERROR",
    }
    for bucket in order:
        bucket_items = [item for item in items if item.bucket == bucket]
        if not bucket_items:
            continue
        yield title[bucket]
        for item in bucket_items:
            yield f"  {item.path}"
            yield f"    repo: {item.repo}"
            yield f"    branch: {item.branch or '(unknown)'}"
            yield f"    head: {item.head or '(unknown)'}"
            yield f"    registered: {'yes' if item.registered else 'no'}"
            yield f"    clean: {'yes' if item.clean else 'no'}"
            if item.tracked_dirty:
                yield f"    tracked_dirty: {len(item.tracked_dirty)}"
            if item.untracked:
                yield f"    untracked: {len(item.untracked)}"
            if item.ignored:
                yield f"    ignored: {len(item.ignored)}"
            yield f"    upstream: {item.upstream or '(none)'}"
            yield f"    behind/ahead: {item.behind if item.behind is not None else '?'} / {item.ahead if item.ahead is not None else '?'}"
            yield f"    size_kib: {item.size_kib if item.size_kib is not None else '(unknown)'}"
            if item.canonical_target:
                yield f"    canonical_target: {item.canonical_target}"
            yield f"    remote_branch: {item.remote_branch}"
            yield f"    pr: {item.pr_state}{f' {item.pr_url}' if item.pr_url else ''}"
            if item.process_pids:
                yield f"    process_pids: {', '.join(item.process_pids)}"
                for pid in item.process_pids[:5]:
                    yield f"      {pid}: {item.process_commands.get(pid, '(command unavailable)')}"
                if len(item.process_pids) > 5:
                    yield f"      ... {len(item.process_pids) - 5} more"
            if item.task_refs:
                refs = ", ".join(
                    f"{ref.path} [{ref.status}{', locked' if ref.locked else ''}{', mentions' if ref.mentions_worktree else ''}]"
                    for ref in item.task_refs
                )
                yield f"    task_refs: {refs}"
            yield f"    reason: {'; '.join(item.reasons) if item.reasons else '(none)'}"
        yield ''
    safe_count = sum(1 for item in items if item.bucket == "safe-to-remove")
    review_count = sum(1 for item in items if item.bucket.startswith("review"))
    keep_count = sum(1 for item in items if item.bucket.startswith("keep"))
    yield f"Summary: {safe_count} safe · {keep_count} keep · {review_count} review"
    if safe_count:
        yield "Safe worktrees are removed by the Pivan scheduler after the configured delay."
