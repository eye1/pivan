#!/usr/bin/env python3
"""Audit task-scoped localhost dev-server process trees.

Default mode is read-only. The audit groups localhost dev-server wrappers and
children, classifies ownership conservatively, and prints review/cleanup
suggestions. Use --commands to print TERM/KILL process-group commands only
for groups classified as safe stale task processes. Use --apply --safe-only to
terminate only those groups after the same conservative classification.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import shutil
import signal
import stat
import subprocess
import sys
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent"))
from task_ids import canonical_evidence_ids
import workspace_effects

SCRIPT_WORKSPACE = Path(__file__).resolve().parents[2]
WORKSPACE = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", str(SCRIPT_WORKSPACE))).resolve()
APP_WORKTREES_ROOT = Path(
    os.environ.get(
        "PIVAN_WORKTREE_ROOT",
        str(Path.home() / "Library/Application Support/com.pivan.app/worktrees"),
    )
).expanduser()
LEGACY_WORKTREES_ROOT = WORKSPACE / "repos" / "_worktrees"
TASK_ID_RE = re.compile(r"\bT[0-9]{3,4}\b", re.IGNORECASE)
ACTIVE_STATUSES = ("🟡 In progress", "🟡 Not started", "🔵 Proposed", "🔴 Blocked")
TERMINAL_STATUSES = ("✅ Done", "❌ Cancelled")
CONFIG_NAMES = (
    ".pivan-dev-process-audit.json",
    ".rh-dev-process-audit.json",
    ".repohub-dev-process-audit.json",
)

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
class CommandResult:
    code: int
    stdout: str = ""
    stderr: str = ""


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
class TaskReference:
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
    task_refs: list[TaskReference]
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


def run(cmd: list[str], cwd: Path | None = None, timeout: int = 10, env: dict[str, str] | None = None) -> CommandResult:
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd) if cwd else None,
            capture_output=True,
            text=True,
            timeout=timeout,
            env=env,
        )
        return CommandResult(proc.returncode, proc.stdout.strip(), proc.stderr.strip())
    except (OSError, subprocess.TimeoutExpired) as exc:
        return CommandResult(127, "", str(exc))


def rel(path: Path) -> str:
    try:
        return str(Path(os.path.abspath(path)).relative_to(WORKSPACE))
    except (ValueError, OSError):
        return str(path)


def is_under(path: str | Path | None, root: Path) -> bool:
    if not path:
        return False
    # Reject foreign paths lexically before any filesystem operation. Process
    # command text is not authority to inspect another app's cwd. Do not follow
    # symlinks within an owned root either: an escape must remain review-only.
    candidate = Path(os.path.abspath(path))
    boundary = Path(os.path.abspath(root))
    try:
        relative = candidate.relative_to(boundary)
    except ValueError:
        return False
    current = boundary
    try:
        for part in (None, *relative.parts):
            if part is not None:
                current = current / part
            if not stat.S_ISDIR(current.lstat().st_mode):
                return False
    except OSError:
        return False
    return True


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


def ps_processes() -> tuple[list[ProcessInfo], str | None]:
    res = run(["ps", "-axo", "pid=,ppid=,pgid=,stat=,etime=,pcpu=,rss=,command="], timeout=15)
    if res.code != 0:
        return [], res.stderr or res.stdout or "ps failed"
    return parse_ps(res.stdout), None


def process_cwds() -> tuple[dict[int, str], str | None]:
    if not shutil.which("lsof"):
        return {}, "lsof not available"
    res = run(["lsof", "-nP", "-Fn", "-d", "cwd"], timeout=15)
    if res.code not in (0, 1) or (res.code == 1 and res.stderr and not res.stdout):
        return {}, res.stderr or "lsof cwd scan failed"
    cwd_by_pid: dict[int, str] = {}
    current_pid: int | None = None
    for raw in res.stdout.splitlines():
        if raw.startswith("p"):
            try:
                current_pid = int(raw[1:])
            except ValueError:
                current_pid = None
        elif raw.startswith("n") and current_pid is not None:
            cwd_by_pid[current_pid] = raw[1:]
    return cwd_by_pid, None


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


def process_listeners() -> tuple[dict[int, list[str]], str | None]:
    if not shutil.which("lsof"):
        return {}, "lsof not available"
    res = run(["lsof", "-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"], timeout=15)
    if res.code not in (0, 1) or (res.code == 1 and res.stderr and not res.stdout):
        return {}, res.stderr or "lsof listener scan failed"
    return parse_lsof_listeners(res.stdout), None


def load_repo_patterns(repo_root: Path | None) -> tuple[list[str], list[str], list[str]]:
    dev = list(DEFAULT_DEV_COMMAND_PATTERNS)
    keep: list[str] = []
    review: list[str] = []
    if not repo_root:
        return dev, keep, review
    for name in CONFIG_NAMES:
        path = repo_root / name
        if path.is_symlink() or not path.exists():
            continue
        try:
            data = json.loads(path.read_text())
        except (OSError, json.JSONDecodeError):
            continue
        dev.extend(str(item) for item in data.get("dev_command_patterns", []) if item)
        keep.extend(str(item) for item in data.get("keep_command_patterns", []) if item)
        review.extend(str(item) for item in data.get("always_review_command_patterns", []) if item)
    return dev, keep, review


def matches_any(command: str, patterns: list[str]) -> bool:
    return any(re.search(pattern, command, flags=re.IGNORECASE) for pattern in patterns)


def git_root_for(path: str | None) -> Path | None:
    if not path:
        return None
    boundary = next((root for root in (WORKSPACE, APP_WORKTREES_ROOT, LEGACY_WORKTREES_ROOT)
                     if is_under(path, root)), None)
    if boundary is None:
        return None
    git_env = dict(os.environ)
    for name in ("GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"):
        git_env.pop(name, None)
    # The empty entry tells Git not to resolve symlinks in ceiling paths. Stop
    # discovery before the parent of the selected root, including non-repos.
    git_env["GIT_CEILING_DIRECTORIES"] = os.pathsep + str(boundary.parent)
    res = run(["git", "-C", path, "rev-parse", "--show-toplevel"], timeout=5, env=git_env)
    if res.code != 0 or not res.stdout or not is_under(res.stdout, boundary):
        return None
    return Path(res.stdout)


def git_dirty(root: Path) -> bool:
    res = run(["git", "status", "--porcelain=v1", "--untracked-files=all"], cwd=root, timeout=8)
    if res.code != 0:
        return True
    return bool(res.stdout.strip())


def parse_status(checklist: Path) -> str:
    try:
        for line in checklist.read_text().splitlines():
            if line.startswith("## Status:"):
                return line.split(":", 1)[1].strip()
    except OSError:
        pass
    return "unknown"


def task_references(task_ids: set[str]) -> list[TaskReference]:
    refs: list[TaskReference] = []
    epic_root = WORKSPACE / "epics"
    if not epic_root.exists():
        return refs
    for task_id in sorted(canonical_evidence_ids(WORKSPACE, task_ids)):
        for task_dir in sorted(epic_root.glob(f"E*-*/{task_id}-*/")):
            checklist = task_dir / "checklist.md"
            status = parse_status(checklist) if checklist.is_file() else "unknown"
            refs.append(TaskReference(task_id, rel(task_dir), status, (task_dir / ".lock").exists()))
    return refs


def task_ids_for_process(proc: ProcessInfo) -> set[str]:
    haystack = " ".join(part for part in [proc.command, proc.cwd or ""] if part)
    return {match.upper() for match in TASK_ID_RE.findall(haystack)}


def workspace_related(proc: ProcessInfo) -> bool:
    return any(is_under(proc.cwd, root) for root in (WORKSPACE, APP_WORKTREES_ROOT, LEGACY_WORKTREES_ROOT)) or str(WORKSPACE) in proc.command


def process_is_seed(proc: ProcessInfo) -> bool:
    repo_root = git_root_for(proc.cwd)
    dev_patterns, keep_patterns, review_patterns = load_repo_patterns(repo_root)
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


def collect_group(seed: ProcessInfo, by_pgid: dict[int, list[ProcessInfo]], children: dict[int, list[ProcessInfo]]) -> list[ProcessInfo]:
    collected: dict[int, ProcessInfo] = {proc.pid: proc for proc in by_pgid.get(seed.pgid, []) if workspace_related(proc) or proc.pid == seed.pid}
    stack = [seed]
    while stack:
        current = stack.pop()
        for child in children.get(current.pid, []):
            if child.pid not in collected and (workspace_related(child) or matches_any(child.command, WRAPPER_COMMAND_PATTERNS)):
                collected[child.pid] = child
                stack.append(child)
    return sorted(collected.values(), key=lambda proc: proc.pid)


def audit_groups(processes: list[ProcessInfo], scan_errors: list[str] | None = None) -> list[ProcessGroupAudit]:
    scan_errors = scan_errors or []
    by_pgid: dict[int, list[ProcessInfo]] = {}
    for proc in processes:
        by_pgid.setdefault(proc.pgid, []).append(proc)
    children = descendants_by_parent(processes)
    groups: dict[int, list[ProcessInfo]] = {}
    for proc in processes:
        if workspace_related(proc) and process_is_seed(proc):
            groups[proc.pgid] = collect_group(proc, by_pgid, children)
    audits = [classify_group(pgid, procs, scan_errors) for pgid, procs in sorted(groups.items())]
    return audits


def classify_group(pgid: int, procs: list[ProcessInfo], scan_errors: list[str] | None = None) -> ProcessGroupAudit:
    scan_errors = [error for error in (scan_errors or []) if error]
    task_ids: set[str] = set()
    git_roots: set[Path] = set()
    cwd_roots: set[str] = set()
    listeners: list[str] = []
    config_keep = False
    config_review = False
    for proc in procs:
        task_ids.update(task_ids_for_process(proc))
        repo_root = git_root_for(proc.cwd)
        _dev_patterns, keep_patterns, review_patterns = load_repo_patterns(repo_root)
        config_keep = config_keep or matches_any(proc.command, keep_patterns)
        config_review = config_review or matches_any(proc.command, review_patterns)
        if proc.cwd:
            cwd_roots.add(proc.cwd)
            if repo_root and is_under(repo_root, WORKSPACE):
                git_roots.add(repo_root)
        listeners.extend(proc.listeners)

    refs = task_references(task_ids)
    dirty_roots = sorted(rel(root) for root in git_roots if git_dirty(root))
    active_refs = [ref for ref in refs if ref.status.startswith(ACTIVE_STATUSES) or (ref.locked and not ref.status.startswith(TERMINAL_STATUSES))]
    terminal_refs = [ref for ref in refs if ref.status.startswith(TERMINAL_STATUSES) and not ref.locked]
    worktree_roots = (APP_WORKTREES_ROOT, LEGACY_WORKTREES_ROOT)
    under_worktree = all(any(is_under(cwd, root) for root in worktree_roots) for cwd in cwd_roots) if cwd_roots else False
    outside_workspace = any(
        proc.cwd and not is_under(proc.cwd, WORKSPACE) and not any(is_under(proc.cwd, root) for root in worktree_roots)
        for proc in procs
    )
    has_ppid_one = any(proc.ppid == 1 for proc in procs)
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
    return ProcessGroupAudit(
        pgid=pgid,
        pids=[proc.pid for proc in procs],
        bucket=bucket,
        reasons=reasons,
        commands=commands,
        task_refs=refs,
        cwd_roots=sorted(rel(Path(cwd)) for cwd in cwd_roots),
        listeners=sorted(set(listeners)),
        total_rss_kb=sum(proc.rss_kb for proc in procs),
        has_ppid_one=has_ppid_one,
        dirty_roots=dirty_roots,
        processes=procs,
    )


def kill_commands(pgid: int) -> list[str]:
    pg = shlex.quote(str(pgid))
    return [
        f"kill -TERM -{pg}",
        f"sleep 2 && kill -KILL -{pg}  # only if processes in this group are still running",
    ]


def process_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def wait_for_exit(pids: list[int], timeout: float, sleep_fn: Any = time.sleep, alive_fn: Any = process_alive) -> list[int]:
    deadline = time.monotonic() + max(timeout, 0)
    remaining = [pid for pid in pids if alive_fn(pid)]
    while remaining and time.monotonic() < deadline:
        sleep_fn(min(0.1, max(deadline - time.monotonic(), 0)))
        remaining = [pid for pid in pids if alive_fn(pid)]
    return remaining


def apply_safe_only(
    groups: list[ProcessGroupAudit],
    *,
    term_timeout: float = 2.0,
    kill_fn: Any = os.kill,
    sleep_fn: Any = time.sleep,
    alive_fn: Any = process_alive,
) -> ApplyResult:
    stopped: list[ApplyStoppedGroup] = []
    skipped: list[ApplySkippedGroup] = []
    errors: list[str] = []
    current_pgid = os.getpgrp()

    for group in groups:
        if group.bucket != "safe-stale-task-process":
            skipped.append(
                ApplySkippedGroup(
                    pgid=group.pgid,
                    pids=group.pids,
                    bucket=group.bucket,
                    reasons=list(group.reasons),
                    total_rss_kb=group.total_rss_kb,
                )
            )
            continue
        if group.pgid == current_pgid:
            errors.append(f"PGID {group.pgid}: refused to signal current process group")
            skipped.append(
                ApplySkippedGroup(
                    pgid=group.pgid,
                    pids=group.pids,
                    bucket=group.bucket,
                    reasons=["refused to signal current process group"],
                    total_rss_kb=group.total_rss_kb,
                )
            )
            continue

        signals_sent: list[str] = []
        remaining = list(group.pids)
        try:
            kill_fn(-group.pgid, signal.SIGTERM)
            signals_sent.append("TERM")
            remaining = wait_for_exit(group.pids, term_timeout, sleep_fn=sleep_fn, alive_fn=alive_fn)
            if remaining:
                kill_fn(-group.pgid, signal.SIGKILL)
                signals_sent.append("KILL")
                remaining = wait_for_exit(group.pids, 0, sleep_fn=sleep_fn, alive_fn=alive_fn)
        except ProcessLookupError:
            remaining = []
        except PermissionError as exc:
            errors.append(f"PGID {group.pgid}: permission denied while signaling process group: {exc}")
        except OSError as exc:
            errors.append(f"PGID {group.pgid}: failed to signal process group: {exc}")
        stopped.append(
            ApplyStoppedGroup(
                pgid=group.pgid,
                pids=group.pids,
                bucket=group.bucket,
                total_rss_kb=group.total_rss_kb,
                signals_sent=signals_sent,
                remaining_pids=remaining,
            )
        )

    reclaimed = sum(group.total_rss_kb for group in stopped if not group.remaining_pids and group.signals_sent)
    return ApplyResult(
        mode="safe-only",
        stopped_groups=stopped,
        skipped_groups=skipped,
        errors=errors,
        reclaimed_rss_kb=reclaimed,
    )


def print_apply_summary(result: ApplyResult) -> None:
    print("Apply summary:")
    if result.stopped_groups:
        for group in result.stopped_groups:
            rss_mb = group.total_rss_kb / 1024
            signals = ", ".join(group.signals_sent) if group.signals_sent else "none"
            remaining = f"; remaining PIDs: {', '.join(str(pid) for pid in group.remaining_pids)}" if group.remaining_pids else ""
            print(f"  stopped PGID {group.pgid} · RSS {rss_mb:.1f} MB · signals: {signals}{remaining}")
    else:
        print("  stopped: none")
    if result.skipped_groups:
        counts: dict[str, int] = {}
        for group in result.skipped_groups:
            counts[group.bucket] = counts.get(group.bucket, 0) + 1
        print("  skipped: " + " · ".join(f"{count} {bucket}" for bucket, count in sorted(counts.items())))
    if result.errors:
        print("  errors: " + "; ".join(result.errors))
    print(f"  reclaimed RSS estimate: {result.reclaimed_rss_kb / 1024:.1f} MB")


def attach_process_metadata(processes: list[ProcessInfo], cwd_by_pid: dict[int, str], listeners_by_pid: dict[int, list[str]]) -> list[ProcessInfo]:
    for proc in processes:
        proc.cwd = cwd_by_pid.get(proc.pid)
        proc.listeners = listeners_by_pid.get(proc.pid, [])
    return processes


def build_audit() -> tuple[list[ProcessGroupAudit], list[str]]:
    processes, ps_error = ps_processes()
    if ps_error:
        return [], [ps_error]
    cwd_by_pid, cwd_error = process_cwds()
    listeners_by_pid, listener_error = process_listeners()
    errors = [error for error in [cwd_error, listener_error] if error]
    attach_process_metadata(processes, cwd_by_pid, listeners_by_pid)
    return audit_groups(processes, errors), errors


def coordinated_cleanup(workspace, *, automatic=False, term_timeout=2.0):
    try:
        with workspace_effects.effect(workspace, "process-cleanup", wait=0 if automatic else 3):
            if automatic and workspace_effects.cadence(workspace, "process-cleanup", 600_000):
                return [], [], ApplyResult("safe-only", [], [], [], 0), True
            groups, errors = build_audit()
            applied = apply_safe_only(groups, term_timeout=term_timeout)
            return groups, errors, applied, False
    except workspace_effects.Busy:
        return [], [], ApplyResult("safe-only", [], [], [], 0), True


def print_report(groups: list[ProcessGroupAudit], show_commands: bool, errors: list[str]) -> None:
    if errors:
        print(f"Scan warnings: {'; '.join(errors)}")
    if not groups:
        print("No workspace localhost dev-server process groups found.")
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
        print(title[bucket])
        for group in items:
            rss_mb = group.total_rss_kb / 1024
            print(f"  PGID {group.pgid} · PIDs {', '.join(str(pid) for pid in group.pids)} · RSS {rss_mb:.1f} MB")
            if group.cwd_roots:
                print(f"    cwd: {', '.join(group.cwd_roots[:4])}")
            if group.listeners:
                print(f"    listeners: {', '.join(group.listeners[:6])}")
            if group.task_refs:
                refs = ", ".join(f"{ref.path} [{ref.status}{', locked' if ref.locked else ''}]" for ref in group.task_refs)
                print(f"    task_refs: {refs}")
            for proc in group.processes[:8]:
                ppid = " PPID=1" if proc.ppid == 1 else ""
                print(f"    {proc.pid} ppid={proc.ppid} pgid={proc.pgid}{ppid}: {proc.command}")
            if len(group.processes) > 8:
                print(f"    ... {len(group.processes) - 8} more process(es)")
            print(f"    reason: {'; '.join(group.reasons)}")
            if show_commands and group.commands:
                print("    commands:")
                for command in group.commands:
                    print(f"      {command}")
        print()
    counts = {bucket: sum(1 for group in groups if group.bucket == bucket) for bucket in order}
    print("Summary: " + " · ".join(f"{counts[bucket]} {bucket}" for bucket in order if counts[bucket]))
    if any(group.bucket == "safe-stale-task-process" and group.commands for group in groups) and not show_commands:
        print("Run with --commands to print process-group stop commands for safe stale task processes.")


def main() -> int:
    parser = argparse.ArgumentParser(description="Audit task-scoped localhost dev-server process trees")
    parser.add_argument("--commands", action="store_true", help="print kill commands only for safe stale task process groups")
    parser.add_argument("--json", action="store_true", help="emit JSON instead of a human-readable report")
    parser.add_argument("--apply", action="store_true", help="terminate process groups that pass the selected safety mode")
    parser.add_argument("--safe-only", action="store_true", help="with --apply, terminate only safe-stale-task-process groups")
    parser.add_argument("--term-timeout", type=float, default=2.0, help="seconds to wait after TERM before KILL fallback")
    args = parser.parse_args()

    if args.safe_only and not args.apply:
        parser.error("--safe-only requires --apply")
    if args.apply and not args.safe_only:
        parser.error("--apply currently requires --safe-only")

    deferred = False
    if args.apply:
        groups, errors, apply_result, deferred = coordinated_cleanup(WORKSPACE, term_timeout=args.term_timeout)
    else:
        groups, errors = build_audit()
        apply_result = None
    if args.json:
        payload: dict[str, Any] = {"errors": errors, "groups": [asdict(group) for group in groups], "deferred": deferred}
        if apply_result:
            payload["apply"] = asdict(apply_result)
        print(json.dumps(payload, indent=2))
    else:
        print_report(groups, args.commands, errors)
        if apply_result:
            print_apply_summary(apply_result)
        if deferred:
            print("Workspace process cleanup busy; no process was stopped.")
    return 1 if apply_result and apply_result.errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
