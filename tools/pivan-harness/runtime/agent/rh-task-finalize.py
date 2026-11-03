#!/usr/bin/env python3
"""Finalize the deterministic tail of a Pivan task close.

This helper intentionally starts after the judgment-heavy close gates have been
handled by the normal task workflow: final task-state/friction scan, completion
evidence review, PR/merge/deploy decisions, and any human authorization. It
persists that attributed lifecycle judgment, then runs independent summary and
acknowledgment tails. Optional evidence never authorizes or vetoes completion;
worker/provider observations are not rewritten. Tail failures report partial effects.
"""

from __future__ import annotations

import argparse
from contextlib import ExitStack
import json
import shlex
import os
import re
import subprocess
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

from checklist_progress import has_unchecked_phase_items
import task_completion
import task_content
import task_scratch_hygiene
from terminal_gate_facts import owner as load_owner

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
    changed: list[str] = field(default_factory=list)
    blockers: list[str] = field(default_factory=list)
    commands: list[CommandResult] = field(default_factory=list)
    next_action: str | None = None
    accepted_by: str | None = None
    lifecycle_persisted: bool = False
    lifecycle_preexisting: bool = False
    lifecycle_written: bool = False
    completed_tails: list[str] = field(default_factory=list)
    pending_tail: str | None = "lifecycle"
    scratch_hygiene: dict | None = None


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
    path = input_path.absolute()
    if path.resolve() != path:
        raise FinalizeError("Completion target must be canonical, not a symlink or redirected path.")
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

    task_completion.task_workspace(task_dir, workspace)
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
        env=task_content.managed_tools.helper_git_environment(dict(os.environ)),
        text=True,
        capture_output=True,
        check=False,
        timeout=120,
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


def set_checklist_done(path: Path, *, actor: str | None = None, judgment: str | None = None,
                       expected: bytes | None = None) -> bool:
    before = task_completion.read_regular(path) if expected is None else expected
    text = before.decode("utf-8")
    new_text, status_count = re.subn(r"^## Status:\s+.+$", f"## Status: {DONE_STATUS}", text, count=1, flags=re.MULTILINE)
    if status_count == 0:
        new_text, status_count = re.subn(r"^\*\*Status:\*\*\s+.+$", f"**Status:** {DONE_STATUS}", text, count=1, flags=re.MULTILINE)
    if status_count == 0:
        raise FinalizeError(f"missing Status line in {path}")

    from task_closure import closing
    new_text = closing(text, new_text)
    if new_text != text and actor:
        attribution = f"Task completion accepted by {actor}."
        if judgment:
            attribution += " Judgment: " + " ".join(judgment.split())
        new_text = new_text.rstrip() + "\n\n" + attribution + "\n"
    return task_completion.replace(path, before, new_text)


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


def set_kanban_done(path: Path, *, actor: str = "caller", judgment: str | None = None,
                    expected: bytes | None = None, closed_at: str | None = None,
                    record_close: bool = True) -> bool:
    before = task_completion.read_regular(path) if expected is None else expected
    text = before.decode("utf-8")
    metadata = json.loads(text) if text.strip() else {}
    if not isinstance(metadata, dict):
        raise FinalizeError(f"invalid kanban.json object at {path}")
    if metadata.get("schemaVersion") != 1:
        raise FinalizeError(f"kanban.json must use schemaVersion 1 before finalization: {path}")
    transitions = metadata.get("transitions")
    if not isinstance(transitions, list):
        raise FinalizeError(f"kanban.json transitions must be an array before finalization: {path}")

    note = f"Task completion accepted by {actor}; independent worker, validation and delivery observations are unchanged."
    if judgment:
        note = append_evidence_note(note, "Judgment: " + " ".join(judgment.split()))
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
    if closed_at is not None:
        # The checklist fact owns this instant, including partial-tail recovery
        # and descriptive board departure. A genuine reclose has a new instant.
        already_recorded = any(isinstance(item, dict) and item.get("reason") == transition_reason and item.get("at") == closed_at
                               and item.get("toLane") == "Done" for item in transitions)
    # Already-terminal undated legacy recovery may reconcile board shape, but
    # must not manufacture a dated close that retention could mistake for proof.
    if record_close and not already_recorded:
        now = closed_at or (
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
                "evidence": note,
            }
        )
        metadata["lastUpdated"] = now
        metadata["handoffEvidence"] = append_evidence_note(metadata.get("handoffEvidence"), note)
    metadata["currentLane"] = "Done"
    metadata["substate"] = "Complete"
    # Lifecycle completion is neither worker settlement nor delivery success.
    # Preserve the entire scheduler and next action, including open obligations.
    new_text = json.dumps(metadata, indent=2, ensure_ascii=False) + "\n"
    return task_completion.replace(path, before, new_text)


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
        try:
            diagnostic = json.loads(command.stdout) if command.returncode == 2 and not command.stderr.strip() else None
        except ValueError:
            diagnostic = None
        if isinstance(diagnostic, dict) and diagnostic == {
            "outcome": "busy", "reason": "remote-ci-lock-held", "kanban": str(ctx.kanban_path.resolve()),
            "lock": diagnostic.get("lock"),
        } and isinstance(diagnostic["lock"], str) and diagnostic["lock"] in {"remote-ci-operation.lock", "remote-ci-control.lock"}:
            result.blockers.append(f"remote CI enrollment busy: {diagnostic['lock']} is held; enrollment did not complete")
            result.next_action = ("Completion persisted; after the lock holder releases, inspect current controls/ownership "
                                  "before explicitly recovering the enrollment tail. Do not remove the lock or replay lifecycle acceptance.")
        else:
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
        checklist_path.write_text(next_text)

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


def prior_completion(checklist: bytes | None) -> tuple[bool, str | None, str | None]:
    text = (checklist or b"").decode("utf-8")
    done = bool(re.search(r"^(?:## Status:|\*\*Status:\*\*)\s+✅ Done\s*$", text, re.MULTILINE))
    if not done:
        return False, None, None
    attributions = re.findall(r"^Task completion accepted by (.+?)\.(?: Judgment: (.*))?$", text, re.MULTILINE)
    actor, judgment = attributions[-1] if attributions else ("prior lifecycle (attribution unavailable)", None)
    return True, actor, judgment


def finalize(
    ctx: FinalizeContext,
    *,
    close_authorized: bool,
    pr_json: Path | None = None,
    dry_run: bool = False,
    current_owner: str | None = None,
    judgment: str | None = None,
    resolve_closure: bool = False,
    recovery_justification: str | None = None,
) -> FinalizeResult:
    result = FinalizeResult(outcome="failed")
    if not close_authorized:
        result.outcome = "needs-operator"
        result.blockers.append("close authorization flag was not provided")
        result.next_action = "Supply the operator or authorized session's lifecycle judgment with --close-authorized."
        return result
    try:
        with ExitStack() as stack:
            # Snapshot and lifecycle commit share the observer's short write
            # boundary. Release it before enrollment subprocesses/native tails.
            with task_completion.kanban_writer(ctx.task_dir):
                # Retain a prior accepted lifecycle even when a later input or
                # writer-ownership check refuses the recovery invocation.
                prior, prior_actor, prior_judgment = prior_completion(task_completion.read_regular(ctx.checklist_path))
                result.lifecycle_preexisting = result.lifecycle_persisted = prior
                result.accepted_by = prior_actor
                if prior:
                    result.pending_tail = "close-tail ownership/representation"
                before, identity = stack.enter_context(task_completion.task_writer(ctx.task_dir, ctx.workspace))
                actor = current_owner or resolve_current_owner(ctx, result)
                if not prior:
                    result.accepted_by = actor
                if not verify_lock_owner(ctx, result, actor):
                    result.outcome = "finalized-partial" if prior else "blocked"
                    result.next_action = "Resolve the task lock ownership; other task operations are unaffected."
                    return result
                if not verify_checklist(ctx, result):
                    result.outcome = "finalized-partial" if prior else "failed"
                    result.next_action = "Repair unsupported checklist representation, not its completion/evidence content."
                    return result
                index, _, _ = stack.enter_context(task_content.index_lock(
                    ctx.workspace, task=ctx.task_dir,
                    purpose="task-finalize-dry-run" if dry_run else "task-finalize"))
                if ctx.kanban_path is not None:
                    load_owner("rh-kanban-json-validate").validate(json.loads(before["kanban.json"]), profile="active")
                task_completion.unchanged(ctx.task_dir, before, identity=identity)
                content = task_content.inspect(ctx.task_dir, ctx.workspace, index)
                task_content.require_clean(content, ctx.task_dir)
                if not prior and not resolve_closure:
                    result.scratch_hygiene = task_scratch_hygiene.inspect(
                        ctx.task_dir, ctx.workspace, recovery_justification=recovery_justification)
                    task_completion.unchanged(ctx.task_dir, before, identity=identity)
                    if result.scratch_hygiene["refuseClose"]:
                        result.outcome = "blocked"
                        result.blockers.append("Scratch hygiene positively identified substantial generated bulk outside verified disposable storage without justified recovery.")
                        result.next_action = task_scratch_hygiene.REMEDIATION
                        return result
                if dry_run:
                    result.outcome = "finalized"
                    result.next_action = "Dry run only; no lifecycle, monitoring, summary or acknowledgment effects occurred."
                    return result
                # External/old editors still require compare-before-replace.
                task_content.recheck(ctx.task_dir, ctx.workspace, index, content)
                if resolve_closure:
                    result.pending_tail = "closure resolution"
                    from task_closure import resolve_legacy
                    text = resolve_legacy(ctx.workspace, ctx.task_dir, before["checklist.md"].decode("utf-8"),
                                          json.loads(before["kanban.json"]) if before["kanban.json"] else None)
                    task_completion.unchanged(ctx.task_dir, before, identity=identity)
                    task_content.recheck(ctx.task_dir, ctx.workspace, index, content)
                    if task_completion.replace(ctx.checklist_path, before["checklist.md"], text):
                        result.lifecycle_written = True
                        result.changed.append(f"resolved actual closure in {ctx.checklist_path.relative_to(ctx.workspace)}")
                    result.lifecycle_persisted = True
                    result.outcome = "finalized"
                    result.pending_tail = None
                    result.completed_tails.append("closure resolution")
                    result.next_action = "Historical closure fact resolved only; commit the owner evidence before retention. No close tails or cleanup executed."
                    return result
                if set_checklist_done(ctx.checklist_path, actor=actor, judgment=judgment, expected=before["checklist.md"]):
                    result.lifecycle_written = True
                    result.changed.append(f"updated {ctx.checklist_path.relative_to(ctx.workspace)}")
                result.lifecycle_persisted = True
                result.outcome = "finalized-partial"
                result.completed_tails.append("checklist")
                result.pending_tail = "kanban"
                before["checklist.md"] = task_completion.read_regular(ctx.checklist_path)
                task_completion.unchanged(ctx.task_dir, before, identity=identity)
                from task_closure import fact
                closure = fact(before["checklist.md"].decode("utf-8"))
                if ctx.kanban_path is not None and set_kanban_done(
                        ctx.kanban_path, actor=prior_actor if prior else actor,
                        judgment=prior_judgment if prior else judgment, expected=before["kanban.json"],
                        closed_at=closure[0] if closure else None, record_close=closure is not None):
                    result.changed.append(f"updated {ctx.kanban_path.relative_to(ctx.workspace)}")
                result.completed_tails.append("kanban")
                closed = json.loads(task_completion.read_regular(ctx.kanban_path)) if ctx.kanban_path else None
            result.pending_tail = "remote-CI enrollment"
            if not register_base_remote_ci(ctx, pr_json, result):
                if not result.next_action:
                    result.next_action = "Completion persisted; repair the separate remote-CI enrollment tail. No merge was authorized."
                return result
            result.completed_tails.append("remote-CI enrollment")
            result.pending_tail = "dependent summaries/unblock"
            if not unblock_dependents(ctx, result):
                result.next_action = "Completion persisted; repair dependent summary/unblock tail. Lock retained."
                return result
            result.completed_tails.append("dependent summaries/unblock")
            result.pending_tail = "INDEX sync"
            if not run_index_row_sync(ctx, result):
                result.next_action = "Completion persisted; repair INDEX.md sync. Lock retained."
                return result
            result.completed_tails.append("INDEX sync")
            result.pending_tail = "lock release"
            with task_completion.kanban_writer(ctx.task_dir):
                task_completion.unchanged(ctx.task_dir, {
                    "checklist.md": before["checklist.md"], ".lock": before[".lock"]}, identity=identity)
                if closed is not None:
                    current = json.loads(task_completion.read_regular(ctx.kanban_path))
                    if {k: v for k, v in current.items() if k != "remoteCi"} != {
                            k: v for k, v in closed.items() if k != "remoteCi"}:
                        raise ValueError("Lifecycle/control changed during close tail; lock release refused.")
                remove_lock(ctx, result)
            result.completed_tails.append("lock release")
            for variable, helper in (("PIVAN_TASK_SUCCESSOR_CHANNEL", "task-successor"), ("PIVAN_TASK_START_CHANNEL", "task-start")):
                if not os.environ.get(variable):
                    continue
                result.pending_tail = helper + " acknowledgment"
                try:
                    load_owner("rh-" + helper).complete(ctx.task_dir)
                    result.completed_tails.append(result.pending_tail)
                except (OSError, ValueError, KeyError, TypeError):
                    result.blockers.append("Completion persisted; successor acknowledgment refused. No launch authorized by completion.")
                    result.next_action = "Inspect the retained acknowledgment/ownership result; do not restart the predecessor or repeat successful effects."
                    return result
            result.pending_tail = None
            result.outcome = "finalized"
            result.next_action = "Lifecycle completion persisted. Independent worker, delivery, monitoring and retention obligations are unchanged."
    except (OSError, ValueError, KeyError, TypeError, FinalizeError) as error:
        if isinstance(error, task_completion.PersistedWriteError) and error.path == ctx.checklist_path:
            result.lifecycle_persisted = True
            result.lifecycle_written = True
        result.outcome = "finalized-partial" if result.lifecycle_persisted else "failed"
        result.blockers.append(str(error))
        result.next_action = ("Completion persisted with a partial tail; reconcile the reported effect without rewriting the lifecycle."
                              if result.lifecycle_persisted else "Resolve the target, representation or concurrent-writer refusal; no completion was persisted.")
    finally:
        if result.lifecycle_persisted and result.outcome != "finalized":
            recovery = f"pivan-harness task-finalize {shlex.quote(str(ctx.task_dir))} --close-authorized"
            if resolve_closure:
                recovery += " --resolve-closure"
            if pr_json is not None:
                recovery += f" --pr-json {shlex.quote(str(pr_json))}"
            result.next_action = (result.next_action or "Inspect the reported refusal.") + (
                f" After resolving {result.pending_tail or 'the named tail'} under current ownership/controls, "
                f"reconcile with {recovery}. Prior acceptance is retained; no native binding is fabricated.")
    return result


def print_summary(result: FinalizeResult) -> None:
    print(f"RESULT: {result.outcome}")
    if result.scratch_hygiene is not None:
        print(task_scratch_hygiene.render(result.scratch_hygiene))
    if result.accepted_by:
        print(f"Accepted by: {result.accepted_by}")
    print(f"Lifecycle persisted: {'yes' if result.lifecycle_persisted else 'no'}")
    print(f"Lifecycle preexisting: {'yes' if result.lifecycle_preexisting else 'no'}")
    print(f"Lifecycle written this invocation: {'yes' if result.lifecycle_written else 'no'}")
    print(f"Completed tails: {', '.join(result.completed_tails) or 'none in this invocation'}")
    print(f"Pending/refused tail: {result.pending_tail or 'none'}")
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
        "finalized-partial": 2,
        "safe-to-continue": 2,
        "needs-operator": 2,
        "blocked": 3,
        "failed": 3,
    }.get(outcome, 1)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Finalize the deterministic tail of a Pivan task close.")
    parser.add_argument("path", type=Path, nargs="?", help="task directory, checklist.md, or kanban.json")
    parser.add_argument("--capabilities", action="store_true", help="report supported attributed-completion semantics without mutation")
    parser.add_argument("--judgment", help="optional explanatory lifecycle judgment; never parsed as approval or test results")
    parser.add_argument("--pr-json", type=Path, help="optional merged PR metadata for separate base-CI enrollment; never completion admission")
    parser.add_argument(
        "--close-authorized",
        action="store_true",
        help="attribute this explicit completion judgment to the operator or authorized session; does not certify evidence or authorize follow-on actions",
    )
    parser.add_argument("--resolve-closure", action="store_true", help="explicitly resolve an existing terminal task's historical closure from committed owner evidence only; no synthetic date, tails or cleanup")
    parser.add_argument("--dry-run", action="store_true", help="evaluate without writing final checklist/Kanban/sync/lock changes")
    parser.add_argument("--recovery-justification", help="bounded invocation-scoped exact-tree recovery JSON for first-close scratch hygiene; no persistent waiver")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.capabilities:
        print(json.dumps(task_completion.CAPABILITY))
        return 0
    if args.path is None:
        parser.error("path is required for completion")
    try:
        ctx = resolve_context(args.path)
        pr_json = args.pr_json.resolve() if args.pr_json else None
        result = finalize(ctx, close_authorized=args.close_authorized, pr_json=pr_json, dry_run=args.dry_run, judgment=args.judgment,
                          resolve_closure=args.resolve_closure, recovery_justification=args.recovery_justification)
    except Exception as exc:
        result = FinalizeResult(outcome="failed", blockers=[str(exc)], next_action="Fix the reported finalization error, then rerun.")
    print_summary(result)
    return exit_code(result.outcome)


if __name__ == "__main__":
    raise SystemExit(main())
