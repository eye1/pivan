#!/usr/bin/env python3
"""Audit task-scoped source worktrees under app-owned and legacy roots.

Default mode is read-only. Use --commands to print cleanup commands for worktrees
classified as safe. Use --apply --safe-only to execute only those safe commands.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

RUNTIME_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RUNTIME_ROOT))
sys.path.insert(0, str(RUNTIME_ROOT / "agent"))
from task_ids import canonical_evidence_ids
from repository_paths import repository_path  # noqa: E402
from worktree_paths import canonical_root, worktree_path  # noqa: E402

SCRIPT_WORKSPACE = Path(__file__).resolve().parents[2]
WORKSPACE = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", str(SCRIPT_WORKSPACE))).resolve()
APP_WORKTREES_ROOT = canonical_root()
LEGACY_WORKTREES_ROOT = WORKSPACE / "repos" / "_worktrees"
TASK_ID_RE = re.compile(r"\bT[0-9]{3,4}\b", re.IGNORECASE)
ACTIVE_STATUSES = ("🟡 In progress", "🟡 Not started", "🔵 Proposed", "🔴 Blocked")
TERMINAL_STATUSES = ("✅ Done", "❌ Cancelled")


@dataclass
class CommandResult:
    code: int
    stdout: str = ""
    stderr: str = ""


@dataclass
class TaskReference:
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
    task_refs: list[TaskReference] = field(default_factory=list)
    bucket: str = "review-unknown"
    reasons: list[str] = field(default_factory=list)
    commands: list[str] = field(default_factory=list)


def run(cmd: list[str], cwd: Path | None = None, timeout: int = 10) -> CommandResult:
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd) if cwd else None,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        return CommandResult(proc.returncode, proc.stdout.strip(), proc.stderr.strip())
    except (OSError, subprocess.TimeoutExpired) as exc:
        return CommandResult(127, "", str(exc))


def rel(path: Path) -> str:
    try:
        return str(path.relative_to(WORKSPACE))
    except ValueError:
        return str(path)


def worktree_roots() -> list[Path]:
    roots: list[Path] = []
    for root in (APP_WORKTREES_ROOT, LEGACY_WORKTREES_ROOT):
        resolved = root.resolve() if root.exists() else root
        if not any((candidate.resolve() if candidate.exists() else candidate) == resolved for candidate in roots):
            roots.append(root)
    return roots


def discover_worktrees(root: Path) -> list[tuple[str, Path]]:
    if not root.exists():
        return []
    found: list[tuple[str, Path]] = []
    legacy_root = root.resolve() == LEGACY_WORKTREES_ROOT.resolve()
    for repo_dir in sorted(p for p in root.iterdir() if p.is_dir()):
        for candidate in sorted(repo_dir.iterdir()):
            if candidate.is_dir():
                found.append((repo_dir.name, candidate))
            elif legacy_root and candidate.name != ".metadata_never_index":
                found.append((repo_dir.name, candidate))
    return found


def primary_repo_for(repo_name: str) -> Path | None:
    if repo_name == WORKSPACE.name or repo_name == "pivan-workspace":
        return WORKSPACE
    candidate = repository_path(repo_name)
    if candidate.exists():
        return candidate
    return None


def git_branch(path: Path) -> str | None:
    res = run(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=path)
    if res.code != 0:
        return None
    return res.stdout or None


def git_status(path: Path) -> tuple[bool, list[str], list[str], list[str]]:
    res = run(
        ["git", "status", "--porcelain=v1", "--untracked-files=all", "--ignored=matching"],
        cwd=path,
    )
    if res.code != 0:
        return False, [f"git status failed: {res.stderr or res.stdout}"], [], []
    tracked: list[str] = []
    untracked: list[str] = []
    ignored: list[str] = []
    for line in res.stdout.splitlines():
        if line.startswith("??"):
            untracked.append(line[3:])
        elif line.startswith("!!"):
            ignored.append(line[3:])
        elif line:
            tracked.append(line)
    return not tracked and not untracked, tracked, untracked, ignored


def git_upstream(path: Path) -> str | None:
    res = run(["git", "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], cwd=path)
    if res.code != 0:
        return None
    return res.stdout or None


def git_head(path: Path) -> str | None:
    res = run(["git", "rev-parse", "HEAD"], cwd=path)
    if res.code != 0:
        return None
    return res.stdout or None


def git_ahead_behind(path: Path) -> tuple[int | None, int | None]:
    res = run(["git", "rev-list", "--left-right", "--count", "@{u}...HEAD"], cwd=path)
    if res.code != 0:
        return None, None
    try:
        behind_raw, ahead_raw = res.stdout.split()
        return int(behind_raw), int(ahead_raw)
    except (TypeError, ValueError):
        return None, None


def registered_worktree(base_repo: Path | None, path: Path) -> bool:
    if base_repo is None:
        return False
    res = run(["git", "worktree", "list", "--porcelain"], cwd=base_repo)
    if res.code != 0:
        return False
    target = path.resolve()
    for line in res.stdout.splitlines():
        if not line.startswith("worktree "):
            continue
        candidate = Path(line[9:])
        try:
            candidate = candidate.resolve()
        except OSError:
            pass
        if candidate == target:
            return True
    return False


def directory_size_kib(path: Path) -> int | None:
    res = run(["du", "-sk", str(path)], timeout=30)
    if res.code != 0:
        return None
    try:
        return int(res.stdout.split()[0])
    except (IndexError, ValueError):
        return None


def local_remote_branch_state(path: Path, branch: str | None) -> str:
    if not branch or branch == "HEAD":
        return "unknown"
    res = run(["git", "show-ref", "--verify", "--quiet", f"refs/remotes/origin/{branch}"], cwd=path)
    if res.code == 0:
        return "present-local-ref"
    if res.code == 1:
        return "absent-local-ref"
    return "unknown"


def pr_state(path: Path, branch: str | None) -> tuple[str, str | None]:
    if not branch or branch == "HEAD" or not shutil.which("gh"):
        return "unknown", None
    res = run(
        [
            "gh",
            "pr",
            "list",
            "--head",
            branch,
            "--state",
            "all",
            "--limit",
            "5",
            "--json",
            "number,state,url",
        ],
        cwd=path,
        timeout=20,
    )
    if res.code != 0:
        return "unknown", None
    try:
        items = json.loads(res.stdout or "[]")
    except json.JSONDecodeError:
        return "unknown", None
    if not items:
        return "none", None
    priority = {"OPEN": 0, "MERGED": 1, "CLOSED": 2}
    item = sorted(items, key=lambda row: priority.get(row.get("state", ""), 9))[0]
    return str(item.get("state") or "unknown"), item.get("url")


def process_cwds() -> tuple[dict[str, list[str]], str | None]:
    """Return cwd path -> pid list. None error means process scan succeeded."""
    if not shutil.which("lsof"):
        return {}, "lsof not available"
    res = run(["lsof", "-nP", "-Fn", "-d", "cwd"], timeout=15)
    # lsof exits 1 when no rows; that is fine if output is empty.
    if res.code not in (0, 1) or (res.code == 1 and res.stderr and not res.stdout):
        return {}, res.stderr or "lsof process scan failed"
    cwd_map: dict[str, list[str]] = {}
    current_pid: str | None = None
    for raw in res.stdout.splitlines():
        if raw.startswith("p"):
            current_pid = raw[1:]
        elif raw.startswith("n") and current_pid:
            cwd_map.setdefault(raw[1:], []).append(current_pid)
    return cwd_map, None


def pids_under(path: Path, cwd_map: dict[str, list[str]]) -> list[str]:
    prefix = str(path.resolve())
    pids: set[str] = set()
    for cwd, cwd_pids in cwd_map.items():
        try:
            resolved = str(Path(cwd).resolve())
        except OSError:
            resolved = cwd
        if resolved == prefix or resolved.startswith(prefix + os.sep):
            pids.update(cwd_pids)
    return sorted(pids, key=lambda value: int(value) if value.isdigit() else value)


def process_commands(pids: list[str]) -> dict[str, str]:
    commands: dict[str, str] = {}
    for pid in pids:
        res = run(["ps", "-p", pid, "-o", "command="], timeout=5)
        commands[pid] = res.stdout if res.code == 0 and res.stdout else "(command unavailable)"
    return commands


def parse_status(checklist: Path) -> str:
    try:
        for line in checklist.read_text().splitlines():
            if line.startswith("## Status:"):
                return line.split(":", 1)[1].strip()
    except OSError:
        pass
    return "unknown"


def task_references(path: Path, branch: str | None) -> list[TaskReference]:
    needles = {rel(path), str(path)}
    if branch:
        needles.add(branch)
    ids = {task_id.upper() for task_id in TASK_ID_RE.findall(" ".join(needles))}
    refs: list[TaskReference] = []
    epic_root = WORKSPACE / "epics"
    if not epic_root.exists():
        return refs
    for task_id in sorted(canonical_evidence_ids(WORKSPACE, ids)):
        for task_dir in epic_root.glob(f"E*-*/{task_id}-*/"):
            checklists = sorted(task_dir.glob("v*/checklist.md"))
            checklist = checklists[-1] if checklists else None
            status = parse_status(checklist) if checklist else "unknown"
            locked = (task_dir / ".lock").exists()
            mentions = False
            for state_file in task_dir.glob("v*/*.md"):
                try:
                    text = state_file.read_text(errors="ignore")
                except OSError:
                    continue
                if any(needle and needle in text for needle in needles):
                    mentions = True
                    break
            refs.append(TaskReference(task_id, rel(task_dir), status, locked, mentions))
    return refs


def quote(value: str) -> str:
    return shlex.quote(value)


def branch_delete_command(base_repo: Path, branch: str | None) -> str | None:
    if not branch or branch in ("HEAD", "main", "master", "dev", "staging"):
        return None
    res = run(["git", "show-ref", "--verify", "--quiet", f"refs/heads/{branch}"], cwd=base_repo)
    if res.code == 0:
        return f"git -C {quote(rel(base_repo))} branch -D {quote(branch)}"
    return None


def classify(audit: WorktreeAudit, path: Path, process_scan_error: str | None) -> None:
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

    base_repo = primary_repo_for(audit.repo)
    if not base_repo:
        audit.bucket = "review-error"
        audit.reasons.append("primary repo not found while building cleanup commands")
        audit.commands.clear()
        return
    audit.commands.append(
        f"git -C {quote(rel(base_repo))} worktree remove {quote(str(path.resolve()))}"
    )
    branch_cmd = branch_delete_command(base_repo, audit.branch)
    if branch_cmd:
        audit.commands.append(branch_cmd)


def audit_worktree(repo_name: str, path: Path, cwd_map: dict[str, list[str]], process_scan_error: str | None) -> WorktreeAudit:
    base_repo = primary_repo_for(repo_name)
    audit = WorktreeAudit(path=rel(path), repo=repo_name, base_repo=rel(base_repo) if base_repo else None)
    audit.size_kib = directory_size_kib(path)
    if not (path / ".git").exists():
        audit.reasons.append("unregistered directory has no local .git marker; Git parent discovery is forbidden")
        classify(audit, path, process_scan_error)
        return audit
    top_level = run(["git", "rev-parse", "--show-toplevel"], cwd=path)
    if top_level.code != 0 or Path(top_level.stdout).resolve() != path.resolve():
        audit.reasons.append("local .git marker does not resolve to this directory")
        classify(audit, path, process_scan_error)
        return audit
    audit.registered = registered_worktree(base_repo, path)
    if not audit.registered:
        audit.reasons.append("local .git marker is not present in canonical git worktree registrations")
        classify(audit, path, process_scan_error)
        return audit
    audit.branch = git_branch(path)
    audit.head = git_head(path)
    audit.clean, audit.tracked_dirty, audit.untracked, audit.ignored = git_status(path)
    audit.upstream = git_upstream(path)
    audit.behind, audit.ahead = git_ahead_behind(path)
    if audit.branch and audit.branch != "HEAD":
        audit.canonical_target = str(worktree_path(repo_name, audit.branch))
    audit.remote_branch = local_remote_branch_state(path, audit.branch)
    audit.pr_state, audit.pr_url = pr_state(path, audit.branch)
    audit.process_pids = pids_under(path, cwd_map) if not process_scan_error else []
    audit.process_commands = process_commands(audit.process_pids)
    audit.task_refs = task_references(path, audit.branch)
    classify(audit, path, process_scan_error)
    return audit


def print_report(items: list[WorktreeAudit], show_commands: bool) -> None:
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
        print(title[bucket])
        for item in bucket_items:
            print(f"  {item.path}")
            print(f"    repo: {item.repo}")
            print(f"    branch: {item.branch or '(unknown)'}")
            print(f"    head: {item.head or '(unknown)'}")
            print(f"    registered: {'yes' if item.registered else 'no'}")
            print(f"    clean: {'yes' if item.clean else 'no'}")
            if item.tracked_dirty:
                print(f"    tracked_dirty: {len(item.tracked_dirty)}")
            if item.untracked:
                print(f"    untracked: {len(item.untracked)}")
            if item.ignored:
                print(f"    ignored: {len(item.ignored)}")
            print(f"    upstream: {item.upstream or '(none)'}")
            print(f"    behind/ahead: {item.behind if item.behind is not None else '?'} / {item.ahead if item.ahead is not None else '?'}")
            print(f"    size_kib: {item.size_kib if item.size_kib is not None else '(unknown)'}")
            if item.canonical_target:
                print(f"    canonical_target: {item.canonical_target}")
            print(f"    remote_branch: {item.remote_branch}")
            print(f"    pr: {item.pr_state}{f' {item.pr_url}' if item.pr_url else ''}")
            if item.process_pids:
                print(f"    process_pids: {', '.join(item.process_pids)}")
                for pid in item.process_pids[:5]:
                    print(f"      {pid}: {item.process_commands.get(pid, '(command unavailable)')}")
                if len(item.process_pids) > 5:
                    print(f"      ... {len(item.process_pids) - 5} more")
            if item.task_refs:
                refs = ", ".join(
                    f"{ref.path} [{ref.status}{', locked' if ref.locked else ''}{', mentions' if ref.mentions_worktree else ''}]"
                    for ref in item.task_refs
                )
                print(f"    task_refs: {refs}")
            print(f"    reason: {'; '.join(item.reasons) if item.reasons else '(none)'}")
            if show_commands and item.commands:
                print("    commands:")
                for cmd in item.commands:
                    print(f"      {cmd}")
        print()


def print_migration_plan(items: list[WorktreeAudit]) -> None:
    print("Pivan legacy worktree migration dry run")
    print(f"Legacy root: {LEGACY_WORKTREES_ROOT}")
    for item in items:
        if item.bucket == "safe-to-remove":
            action = "REMOVE-GIT-AWARE"
        elif item.bucket == "review-unregistered":
            action = "BLOCK-UNREGISTERED"
        elif item.bucket.startswith("keep"):
            action = "BLOCK-ACTIVE"
        elif item.bucket == "review-dirty":
            action = "BLOCK-DIRTY"
        else:
            action = "REVIEW"
        print(f"{action}: {item.path}")
        if item.canonical_target:
            print(f"  canonical target: {item.canonical_target}")
        print(f"  registration: {'registered' if item.registered else 'unregistered'}")
        print(f"  reason: {'; '.join(item.reasons) if item.reasons else '(none)'}")
        for command in item.commands:
            print(f"  planned command: {command}")
    blockers = sum(1 for item in items if item.bucket != "safe-to-remove")
    print(f"Summary: {len(items)} entries · {blockers} blockers/review · dry-run only")


def apply_safe(items: list[WorktreeAudit]) -> int:
    failures = 0
    for item in items:
        if item.bucket != "safe-to-remove":
            continue
        for command in item.commands:
            print(f"$ {command}")
            # Commands are generated with repr-quoted path args; use shell for exact printed command.
            proc = subprocess.run(command, shell=True, cwd=str(WORKSPACE), text=True)
            if proc.returncode != 0:
                failures += 1
                break
    return 1 if failures else 0


def main() -> int:
    parser = argparse.ArgumentParser(prog="pivan-harness worktree-audit", description="Audit task-scoped worktrees under the app-owned root and legacy repos/_worktrees")
    parser.add_argument("--commands", action="store_true", help="print cleanup commands for safe-to-remove worktrees")
    parser.add_argument("--apply", action="store_true", help="execute cleanup commands; requires --safe-only")
    parser.add_argument("--safe-only", action="store_true", help="with --apply, only safe-to-remove worktrees are touched")
    parser.add_argument("--json", action="store_true", help="emit JSON instead of human-readable report")
    parser.add_argument("--legacy-only", action="store_true", help="scan only the legacy workspace root")
    parser.add_argument("--migration-plan", action="store_true", help="print a read-only legacy migration plan")
    args = parser.parse_args()

    if args.apply and not args.safe_only:
        print("--apply requires --safe-only", file=sys.stderr)
        return 2
    if args.apply and args.migration_plan:
        print("--migration-plan is read-only and cannot be combined with --apply", file=sys.stderr)
        return 2

    cwd_map, process_scan_error = process_cwds()
    roots = [LEGACY_WORKTREES_ROOT] if args.legacy_only or args.migration_plan else worktree_roots()
    items = [
        audit_worktree(repo_name, path, cwd_map, process_scan_error)
        for root in roots
        for repo_name, path in discover_worktrees(root)
    ]

    if args.json:
        print(json.dumps([asdict(item) for item in items], indent=2))
    elif args.migration_plan:
        print_migration_plan(items)
    else:
        if not items:
            print("No worktrees found under " + ", ".join(rel(root) for root in roots))
        else:
            print_report(items, args.commands)
            safe_count = sum(1 for item in items if item.bucket == "safe-to-remove")
            review_count = sum(1 for item in items if item.bucket.startswith("review"))
            keep_count = sum(1 for item in items if item.bucket.startswith("keep"))
            print(f"Summary: {safe_count} safe · {keep_count} keep · {review_count} review")
            if safe_count and not args.commands:
                print("Run with --commands to print cleanup commands for safe worktrees.")

    if args.apply:
        return apply_safe(items)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
