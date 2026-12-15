from contextlib import ExitStack
from datetime import datetime
import json
from subprocess import TimeoutExpired

import kanban_writer as kanban
from git_mutation_lock import COMMAND, kanban_writer
from kanban_transition_rules import empty_scheduler, normalize_single_line
import task_closure
import task_completion as writer
import task_reopen_rules as rules
import trace_append
from atomic_write import write_atomic
from checklist_progress import visible_lines
from checklist_rules import verify as verify_checklist
from task_reopen_io import actor_name, receipt_path, sync_progress, target
from task_resource_fence import AdmissionBusy
from task_scratch import ACTIVE_DISPATCHER_STATES, task_scratch_path
from trace_files import workspace_root


def normalize(data, profile):
    try:
        return kanban.normalize_metadata(data, profile=profile, bookkeeping=True)
    except SystemExit as error:
        raise ValueError(str(error)) from error


def admit(task, before):
    if before[".lock"] is not None:
        raise ValueError("Task has a .lock; reconcile ownership before reopening.")
    text = before["checklist.md"].decode("utf-8")
    status = task_closure.status(text).strip()
    rules.admit_status(status)
    closure = task_closure.fact(text)
    rules.admit_closure(text, status, closure, status_pattern=task_closure.STATUS, read_fact=task_closure.fact)
    violations = verify_checklist(visible_lines(text), task / "checklist.md")
    if violations:
        raise ValueError(f"Checklist verification failed: {violations[0]}")
    board = None
    if before["kanban.json"] is not None:
        board = normalize(json.loads(before["kanban.json"], object_pairs_hook=rules.unique_fields),
                          "terminal" if status == rules.DONE else "active")
        rules.admit_board(board, status, ACTIVE_DISPATCHER_STATES, task)
    return text, status, closure, board


def reopened_board(board, reason, at, evidence):
    if board is None:
        return None
    scheduler = board["scheduler"] or empty_scheduler()
    return normalize(rules.reopened_board(board, reason, at, evidence, scheduler), "active")


def reopen(task, workspace, reason, items, result):
    pending = "checklist"
    lifecycle_persisted = False
    recovery_written = False
    try:
        with writer.completion_snapshot(task, workspace, wait=COMMAND) as (before, identity):
            text, status, closure, board = admit(task, before)
            trace_path = task / "trace.md"
            trace = writer.read_regular(trace_path)
            if trace is None:
                raise ValueError("Missing existing trace.md; restore it before reopening.")
            trace.decode("utf-8")
            fresh = status == rules.DONE
            recovery_path = receipt_path(task, workspace)
            candidate = None
            event = None
            receipt = None
            if fresh:
                now = datetime.now().astimezone()
                at = now.isoformat(timespec="seconds")
                active = rules.with_active_status(task_closure.remove(text))
                candidate, phase = rules.follow_up_checklist(active, list(visible_lines(active)), items, now.date().isoformat())
                violations = verify_checklist(visible_lines(candidate), task / "checklist.md")
                if violations:
                    raise ValueError(f"Reopened checklist would be invalid: {violations[0]}")
                rules.matching_phase(candidate, list(visible_lines(candidate)), items)
                evidence = f"Closure ID {closure[1]}; Closed at {closure[0]}" if closure else None
                actor = actor_name(workspace)
                receipt = {"checklist": rules.fingerprint(candidate.encode()), "kanban": rules.fingerprint(before["kanban.json"]),
                           "reason": reason, "at": at, "actor": actor, "evidence": evidence}
                board_update = reopened_board(board, reason, at, evidence)
            else:
                phase = rules.matching_phase(text, list(visible_lines(text)), items)
                event = rules.matching_board(board, reason)
                raw_receipt = writer.read_regular(recovery_path)
                if raw_receipt is not None:
                    saved = json.loads(raw_receipt, object_pairs_hook=rules.unique_fields)
                    if (saved.get("checklist"), saved.get("reason")) == (rules.fingerprint(before["checklist.md"]), reason):
                        receipt = saved
                board_update = None
                recorded = rules.trace_recorded(trace, rules.trace_request(phase, reason, items))
                evidence, needs_update = rules.recovery_evidence(board, event, receipt, recorded, before["kanban.json"])
                if needs_update:
                    board_update = reopened_board(board, reason, receipt["at"], evidence)
                lifecycle_persisted = True
                pending = "trace"
                actor = (receipt["actor"] if receipt else actor_name(workspace)) if not recorded else None

            result.successor = bool(board and board.get("successor"))
            result.effects.update(checklist="planned" if fresh else "already reopened",
                                  kanban="not applicable" if board is None else "planned" if board_update else "already reopened",
                                  trace="planned", progress="planned")
            if not fresh and recorded:
                result.effects["trace"] = "already recorded"
            result.outcome = "reopened" if fresh else "already-reopened"
            if result.dry_run:
                writer.unchanged(task, before, identity=identity)
                return

        with ExitStack() as stack:
            if board_update is not None:
                stack.enter_context(kanban_writer(task, wait=COMMAND))
            stack.enter_context(writer.completion_snapshot(task, workspace, wait=COMMAND))

            def recheck():
                writer.unchanged(task, before, identity=identity)

            recheck()
            if writer.read_regular(trace_path) != trace:
                raise ValueError("Trace changed during reopen; inspect and retry.")

            def publish_lifecycle():
                nonlocal pending, lifecycle_persisted, recovery_written
                recheck()
                if fresh:
                    task_scratch_path(task, workspace, create=True)
                    write_atomic(recovery_path, json.dumps(receipt, ensure_ascii=False) + "\n", before_publish=recheck)
                    recovery_written = True
                    recheck()
                    writer.replace(task / "checklist.md", before["checklist.md"], candidate)
                    lifecycle_persisted = True
                    result.effects["checklist"] = "written"
                    before["checklist.md"] = candidate.encode()
                if board_update is not None:
                    pending = "kanban"
                    recheck()
                    kanban.write_metadata(task / "kanban.json", board_update, bookkeeping=True, expected=before["kanban.json"])
                    result.effects["kanban"] = "written"
                    before["kanban.json"] = (json.dumps(board_update, indent=2, ensure_ascii=False) + "\n").encode()

            if board_update is not None:
                pending = "checklist" if fresh else "kanban"
                publish_lifecycle()
            elif fresh:
                publish_lifecycle()

            pending = "trace"
            recheck()
            current_trace = writer.read_regular(trace_path)
            request = rules.trace_request(phase, reason, items)
            if current_trace is not None and rules.trace_recorded(current_trace, request):
                result.effects["trace"] = "already recorded"
            else:
                trace_append.append_trace(trace_path, workspace=workspace, note="task reopened",
                                               bullets=[f"Reopened by: {actor or actor_name(workspace)}",
                                                        f"Previous closure: {evidence or 'no recorded closure fact'}", *request])
                result.effects["trace"] = "appended"
            pending = "progress"
            recheck()
            sync_progress(workspace, task)
            result.effects["progress"] = "synced"
    except (OSError, ValueError, TypeError, KeyError, AttributeError, AdmissionBusy, TimeoutExpired, SystemExit) as error:
        if isinstance(error, writer.PersistedWriteError) and error.path == task / "checklist.md":
            lifecycle_persisted = True
            result.effects["checklist"] = "written"
        if isinstance(error, writer.PersistedWriteError) and error.path.name == "task-reopen-recovery.json":
            recovery_written = True
        if isinstance(error, writer.PersistedWriteError) and error.path == task / "kanban.json":
            result.effects["kanban"] = "written"
        partial = lifecycle_persisted or recovery_written
        result.outcome = "partial" if partial else "refused"
        result.effects = {effect: "not written" if state == "planned" else state for effect, state in result.effects.items()}
        if partial:
            result.effects[pending] = "unfinished" if result.effects[pending] != "written" else "written; durability uncertain"
        result.detail = str(error)
        if recovery_written and not lifecycle_persisted:
            result.detail += " Only local recovery information was written; lifecycle has not changed."


def run(requested, reason, items, result):
    reason = normalize_single_line(rules.single_line(reason, "--reason"))
    items = rules.follow_up_items(items)
    workspace = workspace_root()
    task = target(requested, workspace)
    reopen(task, workspace, reason, items, result)
