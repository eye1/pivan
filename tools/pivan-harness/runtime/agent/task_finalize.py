from __future__ import annotations

from contextlib import ExitStack
from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import sys

import task_completion
from git_mutation_lock import COMMAND, kanban_writer, task_folder
import task_scratch_hygiene
from atomic_write import write_atomic
from llm_turn_session import count_assistant_turns
from kanban_schema_runtime import validate as validate_kanban
from task_closure import closing, fact
from task_completion_policy import (
    FinalizeError,
    apply_kanban_close,
    busy_enrollment_lock,
    busy_enrollment_payload,
    checklist_attribution,
    checklist_terminal_status,
    close_evidence_note,
    kanban_close_recorded,
    next_action_refusal,
    parse_kanban_close,
    pr_metadata_has_merged_pr as contains_merged_pr,
    prior_completion,
    recovery_next_action,
    refusal_outcome,
    same_close,
    task_ref,
    without_completed_blockers,
)
from task_scratch import task_workspace
from task_start import COMPLETION_ACKNOWLEDGMENTS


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
    llm_turns: int | None = None


@dataclass
class DependentUnblock:
    checklist_path: Path
    epic_slug: str
    task_id: str
    removed_count: int
    remaining_blocker_count: int
    status_changed: bool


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

    task_workspace(task_dir, workspace)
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
        env=task_completion.managed_tools.helper_git_environment(dict(os.environ)),
        text=True,
        capture_output=True,
        check=False,
        timeout=120,
    )
    return CommandResult(args, completed.returncode, completed.stdout, completed.stderr)


def set_checklist_closed(path: Path, *, actor: str | None = None, judgment: str | None = None,
                         expected: bytes | None = None, cancel: bool = False) -> bool:
    before = task_completion.read_regular(path) if expected is None else expected
    text = before.decode("utf-8")
    new_text = checklist_terminal_status(text, str(path), cancel=cancel)
    attributed = checklist_attribution(text, new_text, actor, judgment, cancel=cancel)
    return task_completion.replace(path, before, closing(text, attributed))


def set_kanban_closed(path: Path, *, actor: str = "caller", judgment: str | None = None,
                      expected: bytes | None = None, closed_at: str | None = None,
                      next_action: str | None = None, lane: str = "Done") -> bool:
    before = task_completion.read_regular(path) if expected is None else expected
    metadata = parse_kanban_close(before.decode("utf-8"), str(path))
    note = close_evidence_note(actor, judgment, cancel=lane == "Cancelled")
    already_recorded = kanban_close_recorded(metadata, closed_at, lane=lane)
    if already_recorded and next_action is not None:
        return False
    now = None
    if not already_recorded:
        now = closed_at or (
            datetime.now(timezone.utc)
            .replace(microsecond=0)
            .isoformat()
            .replace("+00:00", "Z")
        )
    new_text = apply_kanban_close(metadata, note, now, task_completion.ACTIVE_DISPATCHER_STATES, next_action, lane=lane)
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
    return contains_merged_pr(raw)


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
        diagnostic = busy_enrollment_payload(command.returncode, command.stdout, command.stderr)
        lock = busy_enrollment_lock(diagnostic, str(ctx.kanban_path.resolve())) if isinstance(diagnostic, dict) else None
        if lock is not None:
            result.blockers.append(f"remote CI enrollment busy: {lock} is held; enrollment did not complete")
            result.next_action = ("Completion persisted; after the lock holder releases, inspect current controls/ownership "
                                  "before explicitly recovering the enrollment tail. Do not remove the lock or replay lifecycle acceptance.")
        else:
            detail = (command.stderr or command.stdout).strip() or "base remote CI registration failed"
            result.blockers.append(detail)
        return False
    result.changed.append("enrolled task PR for protected-branch monitoring")
    return True


def backstop_change_size(ctx: FinalizeContext, result: FinalizeResult, *, recheck=None) -> dict | None:
    if ctx.kanban_path is None:
        return None
    try:
        import pr_change_size_record
        outcomes = pr_change_size_record.backfill_missing(ctx.task_dir, recheck=recheck)
        for outcome in outcomes:
            for warning in outcome["warnings"]:
                print(f"WARNING: {warning}", file=sys.stderr)
            if outcome["record"] == "recorded":
                result.changed.append("recorded PR change-size breakdown")
        return json.loads(task_completion.read_regular(ctx.kanban_path))
    except Exception as exc:
        print(f"WARNING: change-size backstop failed: {str(exc)[:200]}", file=sys.stderr)
        return None


def backstop_ci_time(ctx: FinalizeContext, result: FinalizeResult, *, recheck) -> None:
    if ctx.kanban_path is None:
        return
    try:
        import pr_ci_time_record
        for outcome in pr_ci_time_record.backstop(ctx.task_dir, recheck=recheck):
            for warning in outcome["warnings"]:
                print(f"WARNING: {warning}", file=sys.stderr)
            if outcome["record"] == "recorded":
                result.changed.append("recorded PR CI time")
    except (Exception, SystemExit) as exc:
        print(f"WARNING: PR CI time backstop failed: {str(exc)[:200]}", file=sys.stderr)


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
    update = without_completed_blockers(text, completed_ref)
    if update is None:
        return None
    next_text, removed_count, remaining_blocker_count, status_changed = update
    if next_text != text:
        write_atomic(checklist_path, next_text)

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


def recorded_session_path(metadata: dict) -> object:
    scheduler = metadata.get("scheduler")
    return scheduler.get("piSessionPath") if isinstance(scheduler, dict) else None


def finish_close_tails(ctx: FinalizeContext, result: FinalizeResult, pr_json: Path | None,
                       recheck_close, *, cancel: bool) -> None:
    if not cancel:
        result.pending_tail = "PR measurement backstop"
        backstop_change_size(ctx, result, recheck=recheck_close)
        backstop_ci_time(ctx, result, recheck=recheck_close)
        result.pending_tail = "remote-CI enrollment"
        recheck_close()
        if not register_base_remote_ci(ctx, pr_json, result):
            if not result.next_action:
                result.next_action = "Completion persisted; repair the separate remote-CI enrollment tail. No merge was authorized."
            return
        result.completed_tails.append("remote-CI enrollment")
    result.pending_tail = "INDEX sync" if cancel else "dependent summaries/unblock"
    with task_folder(ctx.task_dir, ctx.workspace, wait=COMMAND), task_completion.index_lock(
            ctx.workspace, task=ctx.task_dir, purpose="task-finalize"):
        recheck_close()
        if not cancel:
            if not unblock_dependents(ctx, result):
                result.next_action = "Completion persisted; repair dependent summary/unblock tail. Lock retained."
                return
            result.completed_tails.append("dependent summaries/unblock")
            result.pending_tail = "INDEX sync"
        if not run_index_row_sync(ctx, result):
            result.next_action = "Closure persisted; repair INDEX.md sync. Lock retained."
            return
        result.completed_tails.append("INDEX sync")
    result.pending_tail = "lock release"
    with kanban_writer(ctx.task_dir, wait=COMMAND), task_folder(ctx.task_dir, ctx.workspace, wait=COMMAND):
        recheck_close()
        remove_lock(ctx, result)
        result.completed_tails.append("lock release")
        for variable, helper, complete in (() if cancel else COMPLETION_ACKNOWLEDGMENTS):
            if not os.environ.get(variable):
                continue
            result.pending_tail = helper + " acknowledgment"
            try:
                complete(ctx.task_dir)
                result.completed_tails.append(result.pending_tail)
            except (OSError, ValueError, KeyError, TypeError):
                result.blockers.append("Completion persisted; successor acknowledgment refused. No launch authorized by completion.")
                result.next_action = "Inspect the retained acknowledgment/ownership result; do not restart the predecessor or repeat successful effects."
                return
        result.pending_tail = None
        result.outcome = "finalized"
        result.next_action = ("Cancellation persisted. Dependents, successors and PR monitoring were not changed."
                              if cancel else "Lifecycle completion persisted. Independent worker, delivery, monitoring and retention obligations are unchanged.")


def finalize(
    ctx: FinalizeContext,
    *,
    close_authorized: bool,
    pr_json: Path | None = None,
    dry_run: bool = False,
    current_owner: str | None = None,
    judgment: str | None = None,
    next_action: str | None = None,
    resolve_closure: bool = False,
    recovery_justification: str | None = None,
    cancel: bool = False,
) -> FinalizeResult:
    result = FinalizeResult(outcome="failed")
    session_path = None
    if not close_authorized:
        result.outcome = "needs-operator"
        result.blockers.append("close authorization flag was not provided")
        result.next_action = "Supply the operator or authorized session's lifecycle judgment with --close-authorized."
        return result
    if cancel and resolve_closure:
        result.blockers.append("--cancel cannot be used with --resolve-closure.")
        return result
    if next_action is not None:
        refusal = next_action_refusal(next_action, resolve_closure, ctx.kanban_path is not None)
        if refusal:
            result.blockers.append(refusal)
            return result
    try:
        with kanban_writer(ctx.task_dir, wait=COMMAND):
            with ExitStack() as stack:
                initial_checklist = task_completion.read_regular(ctx.checklist_path)
                cancel = cancel or (not resolve_closure and prior_completion(initial_checklist, cancel=True)[0])
                lane = "Cancelled" if cancel else "Done"
                prior, prior_actor, prior_judgment = prior_completion(initial_checklist, cancel=cancel)
                result.lifecycle_preexisting = result.lifecycle_persisted = prior
                result.accepted_by = prior_actor
                if prior:
                    result.pending_tail = "close-tail ownership/representation"
                before, identity = stack.enter_context(task_completion.completion_snapshot(ctx.task_dir, ctx.workspace, wait=COMMAND))
                if before["checklist.md"] != initial_checklist:
                    raise FinalizeError("Checklist changed during close admission; inspect the current lifecycle before retrying.")
                if cancel and pr_json is not None:
                    result.blockers.append("Cancellation cannot enroll PR monitoring with --pr-json.")
                    result.next_action = "Omit --pr-json to finalize cancellation."
                    result.pending_tail = None
                    return result
                actor = current_owner or resolve_current_owner(ctx, result)
                if not prior:
                    result.accepted_by = actor
                if not verify_lock_owner(ctx, result, actor):
                    result.outcome = refusal_outcome(prior, "blocked")
                    result.next_action = "Resolve the task lock ownership; other task operations are unaffected."
                    return result
                if not verify_checklist(ctx, result):
                    result.outcome = refusal_outcome(prior, "failed")
                    result.next_action = "Repair unsupported checklist representation, not its completion/evidence content."
                    return result
                index, _, _ = stack.enter_context(task_completion.index_lock(
                    ctx.workspace, task=ctx.task_dir,
                    purpose="task-finalize-dry-run" if dry_run else "task-finalize"))
                if ctx.kanban_path is not None:
                    metadata = json.loads(before["kanban.json"])
                    validate_kanban(metadata, profile="active")
                    session_path = recorded_session_path(metadata)
                task_completion.unchanged(ctx.task_dir, before, identity=identity)
                checklist_text = before["checklist.md"].decode("utf-8")
                if not resolve_closure:
                    checklist_terminal_status(checklist_text, str(ctx.checklist_path), cancel=cancel)
                    if ctx.kanban_path is not None and metadata["currentLane"] in {"Done", "Cancelled"} - {lane}:
                        raise FinalizeError(f"Cannot replace terminal Kanban lane {metadata['currentLane']} with {lane}.")
                closure = fact(checklist_text) if prior and not resolve_closure else None
                if next_action is not None:
                    if (kanban_close_recorded(metadata, closure[0] if closure else None, lane=lane)
                            and metadata.get("handoffNextAction") != next_action):
                        result.outcome = "blocked"
                        result.pending_tail = None
                        result.blockers.append("Kanban close already recorded with a different next action.")
                        result.next_action = "Use kanban-transition --bookkeeping for later next-action corrections."
                        return result
                git_state = task_completion.git_snapshot(ctx.workspace, index)
                if not prior and not resolve_closure:
                    result.scratch_hygiene = task_scratch_hygiene.inspect(
                        ctx.task_dir, ctx.workspace, recovery_justification=recovery_justification)
                    task_completion.unchanged(ctx.task_dir, before, identity=identity)
                    if result.scratch_hygiene["refuseClose"]:
                        result.outcome = "blocked"
                        result.blockers.append("Scratch hygiene positively identified substantial generated bulk outside verified disposable storage without justified recovery.")
                        result.next_action = task_scratch_hygiene.REMEDIATION
                        return result
                task_completion.recheck_git(ctx.workspace, index, git_state)
                if dry_run:
                    result.outcome = "finalized"
                    result.next_action = "Dry run only; no lifecycle, monitoring, summary or acknowledgment effects occurred."
                    return result
                if resolve_closure:
                    result.pending_tail = "closure resolution"
                    from task_closure import resolve_legacy
                    text = resolve_legacy(ctx.workspace, ctx.task_dir, before["checklist.md"].decode("utf-8"),
                                          json.loads(before["kanban.json"]) if before["kanban.json"] else None)
                    task_completion.unchanged(ctx.task_dir, before, identity=identity)
                    task_completion.recheck_git(ctx.workspace, index, git_state)
                    if task_completion.replace(ctx.checklist_path, before["checklist.md"], text):
                        result.lifecycle_written = True
                        result.changed.append(f"resolved actual closure in {ctx.checklist_path.relative_to(ctx.workspace)}")
                    result.lifecycle_persisted = True
                    result.outcome = "finalized"
                    result.pending_tail = None
                    result.completed_tails.append("closure resolution")
                    result.next_action = "Historical closure fact resolved only; commit the owner evidence before retention. No close tails or cleanup executed."
                    return result
                if set_checklist_closed(ctx.checklist_path, actor=actor, judgment=judgment,
                                        expected=before["checklist.md"], cancel=cancel):
                    result.lifecycle_written = True
                    result.changed.append(f"updated {ctx.checklist_path.relative_to(ctx.workspace)}")
                result.lifecycle_persisted = True
                result.outcome = "finalized-partial"
                result.completed_tails.append("checklist")
                result.pending_tail = "kanban"
                before["checklist.md"] = task_completion.read_regular(ctx.checklist_path)
                task_completion.unchanged(ctx.task_dir, before, identity=identity)
                closure = fact(before["checklist.md"].decode("utf-8"))
                if closure is None:
                    raise FinalizeError("Closure fields missing after checklist write; inspect before recovering tails.")
                if ctx.kanban_path is not None and set_kanban_closed(
                        ctx.kanban_path, actor=prior_actor if prior else actor,
                        judgment=prior_judgment if prior else judgment, expected=before["kanban.json"],
                        closed_at=closure[0], next_action=next_action, lane=lane):
                    result.changed.append(f"updated {ctx.kanban_path.relative_to(ctx.workspace)}")
                result.completed_tails.append("kanban")
                closed = json.loads(task_completion.read_regular(ctx.kanban_path)) if ctx.kanban_path else None

        def recheck_close():
            task_completion.unchanged(ctx.task_dir, {
                "checklist.md": before["checklist.md"], ".lock": before[".lock"]}, identity=identity)
            if closed is not None:
                current = json.loads(task_completion.read_regular(ctx.kanban_path))
                if not same_close(closed, current):
                    raise ValueError("Lifecycle/control changed during close tail; lock release refused.")
            elif task_completion.read_regular(ctx.task_dir / "kanban.json") is not None:
                raise ValueError("Kanban appeared during close tail; lock release refused.")

        finish_close_tails(ctx, result, pr_json, recheck_close, cancel=cancel)
    except (OSError, ValueError, KeyError, TypeError, FinalizeError) as error:
        if isinstance(error, task_completion.PersistedWriteError) and error.path == ctx.checklist_path:
            result.lifecycle_persisted = True
            result.lifecycle_written = True
        result.outcome = refusal_outcome(result.lifecycle_persisted, "failed")
        result.blockers.append(str(error))
        result.next_action = ("Closure persisted with a partial tail; reconcile the reported effect without rewriting the lifecycle."
                              if result.lifecycle_persisted else "Resolve the target, representation or concurrent-writer refusal; no closure was persisted.")
    finally:
        if result.outcome in {"finalized", "finalized-partial"}:
            result.llm_turns = count_assistant_turns(session_path)
        if result.lifecycle_persisted and result.pending_tail is not None and result.outcome != "finalized":
            result.next_action = recovery_next_action(
                result.next_action, result.pending_tail, str(ctx.task_dir), resolve_closure,
                str(pr_json) if pr_json is not None else None, next_action, cancel=cancel,
            )
    return result
