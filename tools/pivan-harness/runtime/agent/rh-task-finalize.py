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
from datetime import datetime, timezone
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


def set_checklist_done(path: Path) -> bool:
    text = path.read_text()
    new_text, status_count = re.subn(r"^## Status:\s+.+$", f"## Status: {DONE_STATUS}", text, count=1, flags=re.MULTILINE)
    if status_count == 0:
        new_text, status_count = re.subn(r"^\*\*Status:\*\*\s+.+$", f"**Status:** {DONE_STATUS}", text, count=1, flags=re.MULTILINE)
    if status_count == 0:
        raise FinalizeError(f"missing Status line in {path}")

    if new_text != text:
        replace_task_state(path, text, new_text)
        return True
    return False


def markdown_section_bounds(lines: list[str], section: str) -> tuple[int, int] | None:
    section_start = None
    section_end = len(lines)
    for index, line in enumerate(lines):
        if line.strip().lower() == f"## {section}".lower():
            section_start = index
            break
    if section_start is None:
        return None
    for index in range(section_start + 1, len(lines)):
        if lines[index].startswith("## "):
            section_end = index
            break
    return section_start, section_end


def get_markdown_field(lines: list[str], section: str, label: str) -> str | None:
    bounds = markdown_section_bounds(lines, section)
    if bounds is None:
        return None
    start, end = bounds
    prefix = f"**{label}:**"
    for line in lines[start + 1 : end]:
        if line.startswith(prefix):
            return " ".join(line[len(prefix) :].split())
    return None


def set_markdown_field(lines: list[str], section: str, label: str, value: str) -> None:
    bounds = markdown_section_bounds(lines, section)
    if bounds is None:
        if lines and lines[-1].strip():
            lines.append("")
        lines.extend([f"## {section}", ""])
        section_start = len(lines) - 2
        section_end = len(lines)
    else:
        section_start, section_end = bounds

    prefix = f"**{label}:**"
    rendered = f"{prefix} {' '.join(value.split())}"
    for index in range(section_start + 1, section_end):
        if lines[index].startswith(prefix):
            lines[index] = rendered
            return
    insert_at = section_end
    while insert_at > section_start + 1 and lines[insert_at - 1].strip() == "":
        insert_at -= 1
    lines.insert(insert_at, rendered)


def append_transition(lines: list[str], message: str) -> None:
    section_start = None
    section_end = len(lines)
    for index, line in enumerate(lines):
        if line.strip().lower() == "## transitions":
            section_start = index
            break
    if section_start is None:
        if lines and lines[-1].strip():
            lines.append("")
        lines.extend(["## Transitions", ""])
        section_start = len(lines) - 2
        section_end = len(lines)
    else:
        for index in range(section_start + 1, len(lines)):
            if lines[index].startswith("## "):
                section_end = index
                break
    insert_at = section_end
    while insert_at > section_start + 1 and lines[insert_at - 1].strip() == "":
        insert_at -= 1
    lines.insert(insert_at, f"- {message}")


def append_evidence_note(existing: str | None, note: str) -> str:
    existing = " ".join((existing or "").split())
    if not existing or existing == "pending":
        return note
    if note in existing:
        return existing
    return f"{existing}; {note}"


def set_kanban_done(path: Path, *, hosted_ci_override_used: bool = False) -> bool:
    import task_completion
    records = task_completion.load("task-successor")
    text = records.read_bytes(path, limit=records.METADATA_LIMIT, category="task metadata").decode("utf-8")
    metadata = json.loads(text) if text.strip() else {}
    if not isinstance(metadata, dict):
        raise FinalizeError(f"invalid kanban.json object at {path}")
    if metadata.get("schemaVersion") not in (1, 2, 3):
        raise FinalizeError(f"kanban.json requires compatible schemaVersion 1, 2 or 3 before finalization: {path}")
    scheduler = metadata.get("scheduler")
    if not isinstance(scheduler, dict):
        raise FinalizeError(f"kanban.json scheduler must be an object before finalization: {path}")
    transitions = metadata.get("transitions")
    if not isinstance(transitions, list):
        raise FinalizeError(f"kanban.json transitions must be an array before finalization: {path}")

    note = "deterministic finalization tail completed by pivan-harness task-finalize"
    if hosted_ci_override_used:
        note = append_evidence_note(note, "operator-approved hosted-CI override accepted by terminal verifier")
    transition_reason = "finalize helper — task closed"
    # Idempotency belongs to the current lifecycle, not every historical close.
    # Merely appending old recovery evidence must not look like a new reopening.
    def event_instant(item):
        try:
            at = datetime.fromisoformat(item["at"].replace("Z", "+00:00"))
            return at if at.tzinfo is not None else None
        except (KeyError, TypeError, AttributeError, ValueError):
            return None

    closes = [
        (event_instant(item), index) for index, item in enumerate(transitions) if isinstance(item, dict)
        and item.get("reason") == transition_reason and item.get("toLane") == "Done"
    ]
    latest_close, close_index = max(
        ((at, index) for at, index in closes if at is not None), default=(None, -1)
    )
    already_recorded = metadata.get("currentLane") == "Done" and latest_close is not None
    for index, item in enumerate(transitions):
        if isinstance(item, dict) and item.get("toLane") not in (None, "Done"):
            at = event_instant(item)
            if latest_close is None or (at is None and index > close_index) or (at is not None and at > latest_close):
                already_recorded = False
    if not already_recorded:
        now = (
            datetime.now(timezone.utc)
            .replace(microsecond=0)
            .isoformat()
            .replace("+00:00", "Z")
        )
        from_lane = metadata.get("currentLane")
        transitions.append(
            {
                "at": now,
                "fromLane": from_lane if isinstance(from_lane, str) else None,
                "toLane": "Done",
                "reason": transition_reason,
            }
        )
        metadata["lastUpdated"] = now
        scheduler["lastHeartbeat"] = now
    metadata["currentLane"] = "Done"
    metadata["substate"] = "Complete"
    metadata["handoffNextAction"] = "Task closed; no further action."
    metadata["handoffEvidence"] = append_evidence_note(metadata.get("handoffEvidence"), note)
    scheduler.pop("deadline", None)
    scheduler["runState"] = "succeeded"
    scheduler["lastOutcome"] = append_evidence_note(scheduler.get("lastOutcome"), "task finalized and closed by pivan-harness task-finalize")
    new_text = json.dumps(metadata, indent=2, ensure_ascii=False) + "\n"
    if len(new_text.encode("utf-8")) > records.METADATA_LIMIT:
        raise FinalizeError("Task metadata exceeds 1048576 bytes after close update; retain history for reviewed recovery")
    if new_text != text:
        replace_task_state(path, text, new_text)
        return True
    return False


def parse_terminal_result(output: str) -> str | None:
    match = re.search(r"^RESULT:\s*(\S+)", output, flags=re.MULTILINE)
    return match.group(1) if match else None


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


def run_terminal_verifier(ctx: FinalizeContext, pr_json: Path | None, result: FinalizeResult) -> str | None:
    # The terminal verifier is a Kanban-state consistency check. Non-Kanban
    # finalization must not invoke it merely because optional PR metadata was
    # supplied: there is no kanban.json to reconcile in that path.
    if ctx.kanban_path is None:
        return None
    args = [sys.executable, runtime_script("agent/rh-kanban-terminal-state.py"), "--soft-exit", str(ctx.version_dir)]
    if pr_json is not None:
        args.extend(["--pr-json", str(pr_json)])
    command = run_command(ctx, args)
    result.commands.append(command)
    terminal = parse_terminal_result(f"{command.stdout}\n{command.stderr}")
    result.terminal_result = terminal
    terminal_output = f"{command.stdout}\n{command.stderr}"
    if "operator-approved hosted-CI override" in terminal_output or "hosted-CI override" in terminal_output:
        result.hosted_ci_override_used = True
    if command.returncode != 0 or not terminal:
        detail = (command.stderr or command.stdout).strip() or "terminal verifier failed without RESULT"
        result.blockers.append(detail)
        return "failed"
    return terminal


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
    for line in lines:
        content = line.rstrip("\r\n")
        match = BLOCKED_BY_LINE_RE.match(content)
        if match and f"{match.group(1)}/{match.group(2)}" == completed_ref:
            removed_count += 1
            continue
        if match:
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


def unblock_dependents(ctx: FinalizeContext, result: FinalizeResult) -> bool:
    completed_ref = task_ref(ctx.epic_slug, ctx.task_id)
    for checklist_path in dependent_checklists(ctx):
        update = remove_completed_blockers(checklist_path, completed_ref)
        if update is None:
            continue
        dependent_ref = task_ref(update.epic_slug, update.task_id)
        if not verify_checklist_path(ctx, result, update.checklist_path):
            result.blockers.append(f"dependent checklist verification failed after unblocking {dependent_ref}")
            return False
        if not sync_task_progress(ctx, result, update.epic_slug, update.task_id):
            result.blockers.append(f"dependent progress sync failed after unblocking {dependent_ref}")
            return False
        status_note = "; status -> 🟡 Not started" if update.status_changed else ""
        result.changed.append(
            f"unblocked {dependent_ref} from {completed_ref} "
            f"(removed {update.removed_count} blocker line(s); "
            f"{update.remaining_blocker_count} canonical blocker line(s) remain{status_note})"
        )
    return True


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


def finalize(
    ctx: FinalizeContext,
    *,
    close_authorized: bool,
    pr_json: Path | None = None,
    dry_run: bool = False,
    current_owner: str | None = None,
) -> FinalizeResult:
    result = FinalizeResult(outcome="failed")

    if not ctx.checklist_path.is_file():
        result.blockers.append(f"missing checklist.md at {ctx.checklist_path}")
        result.next_action = "Create or restore the active checklist before finalization."
        return result

    if not verify_checklist(ctx, result):
        result.next_action = "Fix checklist schema/status, then rerun finalization."
        return result

    if not register_base_remote_ci(ctx, pr_json, result):
        result.outcome = "failed"
        result.next_action = "Fix PR merge metadata or remote-CI registration before finalization."
        return result

    terminal = run_terminal_verifier(ctx, pr_json, result)

    if terminal in {"needs-operator", "blocked", "failed", "safe-to-continue"}:
        result.outcome = terminal
        result.blockers.append(f"terminal verifier returned {terminal}")
        result.next_action = "Resolve the terminal verifier finding before closing."
        return result

    if not close_authorized:
        result.outcome = "needs-operator"
        result.blockers.append("close authorization flag was not provided")
        result.next_action = "Run only after final task-state sweep, evidence review, and required close authorization; pass --close-authorized."
        return result

    if not verify_lock_owner(ctx, result, current_owner):
        result.outcome = "blocked"
        result.next_action = "Resolve or explicitly force-claim the task lock before finalization."
        return result

    if terminal is not None and terminal != "close-eligible":
        result.outcome = terminal or "failed"
        result.blockers.append(f"terminal verifier returned {terminal or 'no result'}")
        result.next_action = "Resolve verifier output before finalization."
        return result

    if checklist_has_unchecked_phase_items(ctx.checklist_path):
        result.outcome = "needs-operator"
        result.blockers.append("checklist still contains unchecked phase items")
        result.next_action = "Mark completed phase items or record the real blocker before finalization."
        return result

    if dry_run:
        result.outcome = "finalized"
        result.closure = "dry-run"
        result.next_action = "Dry run only; rerun without --dry-run to write finalization changes."
        return result

    import task_completion
    try:
        channels = task_completion.capture(ctx.task_dir)
        original_identity = task_completion.identity(ctx.task_dir)
        if channels and not ctx.lock_path.exists() and f"## Status: {DONE_STATUS}" in ctx.checklist_path.read_text().splitlines():
            result.outcome = "closed-ack-pending"
            result.closure = "closed"
            result.acknowledgment = "pending"
            result.next_action = "Use --retry-ack with retained original close-tail proof; never reconstruct proof by re-finalizing a closed task."
            return result
    except (OSError, ValueError, KeyError, TypeError):
        result.blockers.append("Original completion channel unavailable or invalidated; no close effects applied.")
        return result

    if set_checklist_done(ctx.checklist_path):
        result.changed.append(f"updated {ctx.checklist_path.relative_to(ctx.workspace)}")

    if ctx.kanban_path is not None and set_kanban_done(ctx.kanban_path, hosted_ci_override_used=result.hosted_ci_override_used):
        result.changed.append(f"updated {ctx.kanban_path.relative_to(ctx.workspace)}")
        if result.hosted_ci_override_used:
            result.changed.append("recorded operator-approved hosted-CI override in kanban evidence")

    if not verify_checklist(ctx, result):
        result.outcome = "failed"
        result.next_action = "Fix checklist after final status update, then rerun finalization."
        return result

    if not unblock_dependents(ctx, result):
        result.outcome = "failed"
        result.next_action = "Fix dependent task unblock verification/sync failure; lock was left in place."
        return result

    if not run_index_row_sync(ctx, result):
        result.outcome = "failed"
        result.next_action = "Fix INDEX.md row sync failure; lock was left in place."
        return result

    remove_lock(ctx, result)
    result.closure = "closed"
    if channels:
        result.acknowledgment = "pending"
        try:
            if task_completion.identity(ctx.task_dir) != original_identity:
                raise ValueError("Task directory changed during closure")
            task_completion.record_tail(ctx.task_dir, channels)
            result.acknowledgment = task_completion.acknowledge(ctx.task_dir, channels)
        except (OSError, ValueError, KeyError, TypeError) as error:
            result.outcome = "closed-ack-pending"
            detail = str(error) if type(error) is ValueError else "record unavailable or incompatible; private channel details redacted"
            result.blockers.append(f"Task closed; completion acknowledgment pending: {detail}. Native acceptance/automatic continuation is not confirmed.")
            result.next_action = "Use --retry-ack only with retained original channel and close-tail proof. Missing proof or invalidated authority requires manual evidence review, never restart/re-finalize or fabricate proof."
            return result
    result.outcome = "finalized"
    result.next_action = "Finalization complete."
    return result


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
