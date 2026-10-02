#!/usr/bin/env python3
"""Finalize the deterministic tail of a Pivan task close.

This helper intentionally starts after the judgment-heavy close gates have been
handled by the normal task workflow: final task-state/friction scan, completion
evidence review, PR/merge/deploy decisions, and any human authorization. It
composes the existing checklist verifier, Kanban terminal verifier, and progress
sync helper, then removes the task lock only after a successful authorized close.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

from checklist_progress import has_unchecked_phase_items

DONE_STATUS = "✅ Done"
BLOCKED_STATUS = "🔴 Blocked"
NOT_STARTED_STATUS = "🟡 Not started"
BLOCKED_BY_LINE_RE = re.compile(r"^Blocked by:\s+(E\d{4})/(T(?!0000)[0-9]{4})\s+[—–-]\s+.+$")


@dataclass
class CommandResult:
    argv: list[str]
    returncode: int
    stdout: str = ""
    stderr: str = ""


@dataclass
class FinalizeContext:
    workspace: Path
    task_dir: Path
    version_dir: Path
    checklist_path: Path
    kanban_path: Path | None
    lock_path: Path
    epic_slug: str
    task_id: str


@dataclass
class FinalizeResult:
    outcome: str
    closure: str = "not-closed"
    acknowledgment: str = "not-applicable"
    cleanup: str = "not-attempted"
    terminal_result: str | None = None
    hosted_ci_override_used: bool = False
    changed: list[str] = field(default_factory=list)
    blockers: list[str] = field(default_factory=list)
    commands: list[CommandResult] = field(default_factory=list)
    next_action: str | None = None


@dataclass
class DependentUnblock:
    checklist_path: Path
    epic_slug: str
    task_id: str
    removed_count: int
    remaining_blocker_count: int
    status_changed: bool


class FinalizeError(RuntimeError):
    pass


def find_workspace(path: Path) -> Path:
    current = path.resolve()
    if current.is_file():
        current = current.parent
    for candidate in [current, *current.parents]:
        if (candidate / "AGENTS.md").is_file() and (candidate / "README.md").is_file() and (candidate / "epics").is_dir():
            return candidate
    raise FinalizeError(f"could not find workspace root for {path}")


def resolve_context(input_path: Path) -> FinalizeContext:
    path = input_path.resolve()
    workspace = find_workspace(path)

    if path.is_file():
        if path.name not in {"checklist.md", "kanban.json"}:
            raise FinalizeError(f"expected task directory, checklist.md, or kanban.json: {path}")
        task_dir = path.parent
    elif (path / "checklist.md").is_file() or (path / "kanban.json").is_file():
        task_dir = path
    else:
        raise FinalizeError(f"could not find root checklist.md or kanban.json under {path}")

    if not re.match(r"^T(?!0000)[0-9]{4}-", task_dir.name):
        raise FinalizeError(f"could not derive task directory from {task_dir}")
    epic_dir = task_dir.parent
    if not re.match(r"^E\d{4}-", epic_dir.name):
        raise FinalizeError(f"could not derive epic directory from {task_dir}")

    checklist_path = task_dir / "checklist.md"
    kanban_path = task_dir / "kanban.json"
    return FinalizeContext(
        workspace=workspace,
        task_dir=task_dir,
        version_dir=task_dir,
        checklist_path=checklist_path,
        kanban_path=kanban_path if kanban_path.is_file() else None,
        lock_path=task_dir / ".lock",
        epic_slug=epic_dir.name,
        task_id=task_dir.name.split("-", 1)[0],
    )



def runtime_script(relative: str) -> str:
    root = Path(os.environ.get("PIVAN_HARNESS_RUNTIME_ROOT", Path(__file__).resolve().parents[1]))
    return str((root / relative).resolve())

def run_command(ctx: FinalizeContext, args: list[str]) -> CommandResult:
    completed = subprocess.run(
        args,
        cwd=ctx.workspace,
        text=True,
        capture_output=True,
        check=False,
    )
    return CommandResult(args, completed.returncode, completed.stdout, completed.stderr)


def epic_ref(epic_slug: str) -> str:
    match = re.match(r"^(E\d{4})-", epic_slug)
    if not match:
        raise FinalizeError(f"could not derive epic reference from {epic_slug}")
    return match.group(1)


def task_ref(epic_slug: str, task_id: str) -> str:
    return f"{epic_ref(epic_slug)}/{task_id}"


def checklist_has_unchecked_phase_items(path: Path) -> bool:
    if not path.is_file():
        return False
    return has_unchecked_phase_items(path.read_text())


def replace_task_state(path: Path, original: str, candidate: str) -> None:
    from task_state_io import compare_replace
    try:
        compare_replace(path, original, candidate)
    except (ValueError, OSError) as error:
        raise FinalizeError(str(error)) from error


def verify_checklist_path(ctx: FinalizeContext, result: FinalizeResult, checklist_path: Path) -> bool:
    command = run_command(ctx, [sys.executable, runtime_script("agent/rh-checklist.py"), "verify", str(checklist_path)])
    result.commands.append(command)
    if command.returncode != 0:
        detail = (command.stderr or command.stdout).strip() or "checklist verification failed"
        result.blockers.append(detail)
        return False
    return True


def verify_checklist(ctx: FinalizeContext, result: FinalizeResult) -> bool:
    return verify_checklist_path(ctx, result, ctx.checklist_path)


def pr_metadata_has_merged_pr(path: Path | None) -> bool:
    if path is None or not path.is_file():
        return False
    try:
        raw = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError):
        return False
    items = raw if isinstance(raw, list) else [raw]
    for item in items:
        if not isinstance(item, dict):
            continue
        state = str(item.get("state") or "").upper()
        if item.get("merged") is True or item.get("mergedAt") or item.get("mergeCommit") or state == "MERGED":
            return True
    return False


def register_base_remote_ci(ctx: FinalizeContext, pr_json: Path | None, result: FinalizeResult) -> bool:
    if ctx.kanban_path is None or not pr_metadata_has_merged_pr(pr_json):
        return True
    assert pr_json is not None
    command = run_command(
        ctx,
        [
            sys.executable,
            runtime_script("agent/rh-kanban-remote-ci.py"),
            "register-pr-json",
            "--task",
            str(ctx.version_dir),
            "--pr-json",
            str(pr_json),
            "--kind",
            "base",
        ],
    )
    result.commands.append(command)
    if command.returncode != 0:
        detail = (command.stderr or command.stdout).strip() or "base remote CI registration failed"
        result.blockers.append(detail)
        return False
    result.changed.append("registered base remote CI request")
    return True


def dependent_checklists(ctx: FinalizeContext) -> list[Path]:
    epics_dir = ctx.workspace / "epics"
    if not epics_dir.is_dir():
        return []
    checklists = []
    for checklist_path in sorted(epics_dir.glob("E*/T*/checklist.md")):
        if checklist_path.resolve() == ctx.checklist_path.resolve():
            continue
        if not re.match(r"^E\d{4}-", checklist_path.parent.parent.name):
            continue
        if not re.match(r"^T(?!0000)[0-9]{4}-", checklist_path.parent.name):
            continue
        checklists.append(checklist_path)
    return checklists


def remove_completed_blockers(checklist_path: Path, completed_ref: str) -> DependentUnblock | None:
    text = checklist_path.read_text()
    lines = text.splitlines(keepends=True)
    next_lines: list[str] = []
    removed_count = 0
    remaining_blocker_count = 0
    from checklist_progress import canonical_blocker_lines
    declared = dict(canonical_blocker_lines(text))
    for index, line in enumerate(lines):
        content = declared.get(index)
        match = BLOCKED_BY_LINE_RE.match(content) if content else None
        if match and f"{match.group(1)}/{match.group(2)}" == completed_ref:
            removed_count += 1
            continue
        if content:
            remaining_blocker_count += 1
        next_lines.append(line)

    if removed_count == 0:
        return None

    status_changed = False
    if remaining_blocker_count == 0:
        for index, line in enumerate(next_lines):
            content = line.rstrip("\r\n")
            newline = line[len(content) :]
            if content == f"## Status: {BLOCKED_STATUS}":
                next_lines[index] = f"## Status: {NOT_STARTED_STATUS}{newline}"
                status_changed = True
                break

    next_text = "".join(next_lines)
    if next_text != text:
        replace_task_state(checklist_path, text, next_text)

    return DependentUnblock(
        checklist_path=checklist_path,
        epic_slug=checklist_path.parent.parent.name,
        task_id=checklist_path.parent.name.split("-", 1)[0],
        removed_count=removed_count,
        remaining_blocker_count=remaining_blocker_count,
        status_changed=status_changed,
    )


def sync_task_progress(ctx: FinalizeContext, result: FinalizeResult, epic_slug: str, task_id: str) -> bool:
    command = run_command(ctx, [sys.executable, runtime_script("agent/rh-sync-progress.py"), epic_slug, task_id])
    result.commands.append(command)
    if command.returncode != 0:
        detail = (command.stderr or command.stdout).strip() or "INDEX.md row sync failed"
        result.blockers.append(detail)
        return False
    return True


def run_index_row_sync(ctx: FinalizeContext, result: FinalizeResult) -> bool:
    """Sync the closing task's canonical INDEX.md row from checklist state before lock removal."""
    if not sync_task_progress(ctx, result, ctx.epic_slug, ctx.task_id):
        return False
    result.changed.append("synced INDEX.md row")
    return True


def remove_lock(ctx: FinalizeContext, result: FinalizeResult) -> None:
    if ctx.lock_path.exists():
        ctx.lock_path.unlink()
        result.changed.append(f"removed {ctx.lock_path.relative_to(ctx.workspace)}")
    else:
        result.changed.append("lock already absent")


def resolve_current_owner(ctx: FinalizeContext, result: FinalizeResult) -> str:
    command = run_command(ctx, ["git", "config", "user.name"])
    result.commands.append(command)
    owner = command.stdout.strip()
    return owner or os.environ.get("USER", "unknown")


def verify_lock_owner(ctx: FinalizeContext, result: FinalizeResult, current_owner: str | None) -> bool:
    if not ctx.lock_path.exists():
        return True
    try:
        lock = json.loads(ctx.lock_path.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        result.blockers.append(f"invalid task lock at {ctx.lock_path}: {exc}")
        return False
    lock_owner = lock.get("owner") if isinstance(lock, dict) else None
    if not isinstance(lock_owner, str) or not lock_owner.strip():
        result.blockers.append(f"invalid task lock owner at {ctx.lock_path}")
        return False
    owner = current_owner or resolve_current_owner(ctx, result)
    if lock_owner != owner:
        result.blockers.append(f"task lock is owned by {lock_owner}, not {owner}")
        return False
    return True


def close_effects():
    from types import SimpleNamespace
    return SimpleNamespace(
        task_ref=task_ref, dependent_checklists=dependent_checklists,
        verify_checklist=verify_checklist, verify_lock_owner=verify_lock_owner,
        remove_completed_blockers=remove_completed_blockers,
        verify_checklist_path=verify_checklist_path, sync_task_progress=sync_task_progress,
        run_index_row_sync=run_index_row_sync, remove_lock=remove_lock,
    )


def finalize_structured(ctx, *, close_authorized, pr_json, dry_run, current_owner):
    from pr_metadata import load_pr_items
    import task_close
    import task_completion
    result = FinalizeResult(outcome="failed")
    if not close_authorized:
        result.outcome = "needs-operator"
        result.blockers.append("close authorization flag was not provided")
        return result
    binding = os.environ.get("PIVAN_TASK_PATH")
    if binding and Path(binding).resolve() != ctx.task_dir:
        result.outcome = "blocked"
        result.blockers.append("foreign current task writer binding")
        return result
    if task_close.completed(ctx.task_dir):
        owner = current_owner or resolve_current_owner(ctx, result)
        return task_close.close(ctx, close_effects(), result, owner=owner,
                                pr_items=[], dry_run=dry_run)
    if not verify_lock_owner(ctx, result, current_owner):
        result.outcome = "blocked"
        return result
    owner = current_owner or resolve_current_owner(ctx, result)
    if not verify_checklist(ctx, result):
        return result
    if not dry_run and not (ctx.task_dir / task_close.OPERATION).exists() and not register_base_remote_ci(ctx, pr_json, result):
        return result
    channels = []
    if not dry_run:
        try:
            channels = task_completion.capture(ctx.task_dir)
        except (OSError, ValueError, KeyError, TypeError):
            result.acknowledgment = "unavailable"
    result = task_close.close(ctx, close_effects(), result, owner=owner,
                              pr_items=load_pr_items(pr_json), dry_run=dry_run)
    if result.closure != "closed":
        return result
    result.terminal_result = "close-eligible"
    if result.cleanup != "complete":
        if channels:
            result.acknowledgment = "pending"
        return result
    if channels:
        try:
            task_completion.record_tail(ctx.task_dir, channels)
            result.acknowledgment = task_completion.acknowledge(ctx.task_dir, channels)
        except (OSError, ValueError, KeyError, TypeError):
            result.acknowledgment = "pending"
            result.next_action = "Task durably closed; notification pending. Native acceptance/successor launch unconfirmed; do not reopen or relaunch."
    return result


def finalize(
    ctx: FinalizeContext,
    *,
    close_authorized: bool,
    pr_json: Path | None = None,
    dry_run: bool = False,
    current_owner: str | None = None,
) -> FinalizeResult:
    if ctx.kanban_path is None:
        return FinalizeResult(outcome="blocked", blockers=["Structured delivery metadata required; no implicit legacy close profile."])
    from task_state_io import read_task_metadata
    metadata, _ = read_task_metadata(ctx.task_dir)
    if metadata.get("schemaVersion") != 3:
        return FinalizeResult(outcome="blocked", blockers=["Historical artifacts are read-only; use the installed profile for an actually in-flight worker, never migrate it inline."])
    return finalize_structured(ctx, close_authorized=close_authorized, pr_json=pr_json,
                               dry_run=dry_run, current_owner=current_owner)


def retry_acknowledgment(ctx: FinalizeContext) -> FinalizeResult:
    import task_completion
    result = FinalizeResult(outcome="blocked", closure="unverified", acknowledgment="refused")
    try:
        result.acknowledgment = task_completion.retry(ctx.task_dir)
    except (OSError, ValueError, KeyError, TypeError) as error:
        detail = str(error) if type(error) is ValueError else "original channel/proof unavailable or incompatible; private details redacted"
        result.blockers.append(f"Acknowledgment-only recovery refused: {detail}.")
        result.next_action = "Inspect retained native authority/proof; do not restart, re-finalize, copy channels or reconstruct missing evidence."
        return result
    result.outcome = "finalized"
    result.closure = "closed"
    result.next_action = "Acknowledgment published idempotently; native settlement/acceptance remains required. No task close effects repeated."
    return result


def print_summary(result: FinalizeResult) -> None:
    print(f"RESULT: {result.outcome}")
    print(f"Closure: {result.closure}")
    print(f"Cleanup: {result.cleanup}")
    print(f"Acknowledgment: {result.acknowledgment}")
    if result.terminal_result:
        print(f"Terminal verifier: {result.terminal_result}")
    if result.changed:
        print("Changed:")
        for item in result.changed:
            print(f"- {item}")
    if result.blockers:
        print("Blockers:")
        for item in result.blockers:
            print(f"- {item}")
    if result.next_action:
        print(f"Next action: {result.next_action}")


def exit_code(outcome: str) -> int:
    return {
        "finalized": 0,
        "closed-ack-pending": 4,
        "closed-cleanup-pending": 5,
        "safe-to-continue": 2,
        "needs-operator": 2,
        "blocked": 3,
        "failed": 3,
    }.get(outcome, 1)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Finalize the deterministic tail of a Pivan task close.")
    parser.add_argument("path", type=Path, help="task directory, checklist.md, or kanban.json")
    parser.add_argument("--pr-json", type=Path, help="optional PR metadata JSON to pass to the Kanban terminal verifier")
    parser.add_argument(
        "--close-authorized",
        action="store_true",
        help="confirm that final task-state sweep, evidence checks, and all human gates have already been satisfied",
    )
    parser.add_argument("--dry-run", action="store_true", help="evaluate without writing final checklist/Kanban/sync/lock changes")
    parser.add_argument("--retry-ack", action="store_true", help="publish only the missing acknowledgment using retained original channel and successful close-tail proof")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.retry_ack and (args.close_authorized or args.dry_run or args.pr_json):
        parser.error("--retry-ack cannot be combined with close, dry-run or PR inputs")
    try:
        ctx = resolve_context(args.path)
        pr_json = args.pr_json.resolve() if args.pr_json else None
        result = retry_acknowledgment(ctx) if args.retry_ack else finalize(ctx, close_authorized=args.close_authorized, pr_json=pr_json, dry_run=args.dry_run)
    except Exception as exc:
        result = FinalizeResult(outcome="failed", blockers=[str(exc)], next_action="Fix the reported finalization error, then rerun.")
    print_summary(result)
    return exit_code(result.outcome)


if __name__ == "__main__":
    raise SystemExit(main())
