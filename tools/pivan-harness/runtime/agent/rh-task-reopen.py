#!/usr/bin/env python3
from __future__ import annotations

import argparse
from dataclasses import dataclass, field
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys

import kanban_transition as kanban
import task_closure
import task_completion as writer
from atomic_write import write_atomic
from checklist_progress import visible_lines
from checklist_rules import verify as verify_checklist
from task_resource_fence import AdmissionBusy
from task_scratch import ACTIVE_DISPATCHER_STATES, no_symlink_components, task_scratch_path
from terminal_gate_facts import owner

DONE = "✅ Done"
ACTIVE = "🟡 In progress"
NEXT = "Operator: Start or Resume to work on the reopened follow-up."
PHASE = re.compile(r"^###\s+Phase\s+(\S+)(?:\s|$)")
FOLLOW_UP = re.compile(r"### Phase (\S+) — Follow-up \(reopened \d{4}-\d{2}-\d{2}\)")
EFFECTS = ("checklist", "kanban", "trace", "progress")


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise ValueError(message)


@dataclass
class Result:
    outcome: str = "refused"
    effects: dict = field(default_factory=lambda: dict.fromkeys(EFFECTS, "not written"))
    detail: str | None = None
    successor: bool = False
    dry_run: bool = False

    def emit(self, as_json):
        if as_json:
            print(json.dumps({"outcome": self.outcome, "effects": self.effects, "detail": self.detail,
                              "dryRun": self.dry_run, "chainApprovalUnaffected": self.successor}, ensure_ascii=False))
        else:
            print(f"RESULT: {self.outcome}" + (" (dry run)" if self.dry_run else ""))
            for effect, state in self.effects.items():
                print(f"{effect}: {state}")
            if self.detail:
                print(self.detail)
            if self.successor:
                print("Successor link and chain approval are unaffected.")
        return {"refused": 1, "partial": 2}.get(self.outcome, 0)


def single_line(value, flag):
    if not value.strip() or value.splitlines() != [value]:
        raise ValueError(f"{flag} must be a non-empty single line")
    return value.strip()


def target(requested, workspace):
    path = requested.expanduser().absolute()
    if path != path.resolve():
        raise ValueError("Reopen requires a canonical task path, not a symlink or redirected path.")
    task = path.parent if path.name == "checklist.md" else path
    writer.task_workspace(task, workspace)
    return task


def phase_section(text):
    raw = text.splitlines(keepends=True)
    visible = list(visible_lines(text))
    first = next((i for i, line in enumerate(visible) if re.fullmatch(r"##\s+Phases\s*", line)), None)
    if first is None:
        raise ValueError("Checklist has no ## Phases section for follow-up work.")
    end = next((i for i in range(first + 1, len(visible)) if re.match(r"^#{1,2}\s+", visible[i])), len(raw))
    phases = [(i, match[1]) for i in range(first + 1, end) if (match := PHASE.match(visible[i]))]
    return raw, visible, end, phases


def follow_up_checklist(text, items, date):
    text = re.sub(r"^## Status:[^\r\n]*", f"## Status: {ACTIVE}", task_closure.remove(text), flags=re.M)
    raw, _, end, phases = phase_section(text)
    labels = [label for _, label in phases]
    if all(re.fullmatch(r"[0-9]+", label) for label in labels):
        label = str(max(map(int, labels), default=0) + 1)
    else:
        label = f"R{max((int(label[1:]) for label in labels if re.fullmatch(r'R[0-9]+', label)), default=0) + 1}"
    heading = f"### Phase {label} — Follow-up (reopened {date})"
    newline = "\r\n" if raw[0].endswith("\r\n") else "\n"
    before = "".join(raw[:end])
    separator = "" if before.endswith(newline * 2) else newline if before.endswith(newline) else newline * 2
    phase = newline.join([heading, "", *(f"- [ ] {item}" for item in items), ""])
    return before + separator + phase + (newline if end < len(raw) else "") + "".join(raw[end:]), heading


def matching_phase(text, items):
    _, visible, end, phases = phase_section(text)
    if phases:
        start, _ = phases[-1]
        if (FOLLOW_UP.fullmatch(visible[start]) and
                [line for line in visible[start + 1:end] if line.strip()] == [f"- [ ] {item}" for item in items]):
            return visible[start]
    raise ValueError("In-progress task has no matching untouched reopen phase.")


def normalize(data, profile):
    try:
        return kanban.normalize_metadata(data, profile=profile, bookkeeping=True)
    except SystemExit as error:
        raise ValueError(str(error)) from error


def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate JSON field: {key}")
        result[key] = value
    return result


def admit(task, before):
    if before[".lock"] is not None:
        raise ValueError("Task has a .lock; reconcile ownership before reopening.")
    text = before["checklist.md"].decode("utf-8")
    status = task_closure.status(text).strip()
    if status not in (DONE, ACTIVE):
        raise ValueError(f"Only Done tasks may be reopened (found {status}).")
    closure = task_closure.fact(text)
    if closure is not None:
        start = re.search(task_closure.STATUS, text, re.M).end()
        meta = re.split(r"^#{1,2}\s+", text[start:], maxsplit=1, flags=re.M)[0]
        if task_closure.fact(meta) != closure:
            raise ValueError("Closure fields are outside checklist status metadata; restore canonical closure evidence.")
    if status == ACTIVE and closure is not None:
        raise ValueError("In-progress checklist still has a closure fact; reconcile before reopening.")
    violations = verify_checklist(visible_lines(text), task / "checklist.md")
    if violations:
        raise ValueError(f"Checklist verification failed: {violations[0]}")
    board = None
    if before["kanban.json"] is not None:
        board = normalize(json.loads(before["kanban.json"], object_pairs_hook=unique_fields),
                          "terminal" if status == DONE else "active")
        if board["ownerSession"] is not None or (board["scheduler"] or {}).get("runState") in ACTIVE_DISPATCHER_STATES:
            raise ValueError("Task has an owner or active scheduler; reconcile the worker before reopening.")
        if status == DONE and (board["currentLane"], board["substate"]) != ("Done", "Complete"):
            raise ValueError(f"Kanban close is incomplete. Reconcile with task-finalize {str(task)!r} --close-authorized first.")
    return text, status, closure, board


def receipt_path(task, workspace):
    path = task_scratch_path(task, workspace) / "task-reopen-recovery.json"
    no_symlink_components(path, workspace)
    return path


def fingerprint(data):
    return sha256(data).hexdigest() if data is not None else None


def trace_request(phase, reason, items):
    return [f"Phase: {phase.removeprefix('### ')}", f"Reason: {reason}", *(f"Follow-up: {item}" for item in items)]


def trace_recorded(trace, request):
    body = "\n".join(f"- {bullet}" for bullet in request) + "\n"
    return bool(re.search(r"^### \d{4}-\d{2}-\d{2} \d{2}:\d{2} — task reopened\n\n"
                          r"- Reopened by: [^\n]+\n- Previous closure: [^\n]+\n" + re.escape(body)
                          + r"(?=\n|\Z)", trace.decode("utf-8"), re.M))


def reopened_board(board, reason, at, evidence):
    if board is None:
        return None
    event = {"at": at, "fromLane": "Done", "toLane": "Coding", "reason": f"reopened — {reason}",
             "evidence": evidence, "phase": None}
    return normalize({**board, "currentLane": "Coding", "substate": "Reopened", "lastUpdated": at,
                      "ownerSession": None, "scheduler": {**(board["scheduler"] or kanban.empty_scheduler()), "runState": "idle"},
                      "handoffNextAction": NEXT, "handoffEvidence": reason,
                      "transitions": [*board["transitions"], event]}, "active")


def matching_board(board, reason):
    if board is None or (board["currentLane"], board["substate"]) != ("Coding", "Reopened"):
        return None
    event = board["transitions"][-1] if board["transitions"] else {}
    if ((event.get("fromLane"), event.get("toLane"), event.get("reason"), event.get("phase"))
            == ("Done", "Coding", f"reopened — {reason}", None)
            and (board["scheduler"] or {}).get("runState") == "idle"):
        return event
    return None


def actor_name(workspace):
    return single_line(writer.git(workspace, "config", "user.name").decode("utf-8").rstrip("\r\n"), "git config user.name")


def sync_progress(workspace, task):
    command = [sys.executable, str(Path(__file__).with_name("rh-sync-progress.py")), task.parent.name, task.name[:5]]
    result = subprocess.run(command, cwd=workspace, capture_output=True, text=True, timeout=120)
    if result.returncode:
        raise ValueError((result.stderr or result.stdout).strip()[-1000:] or f"sync-progress exit {result.returncode}")


def reopen(task, workspace, reason, items, result):
    pending = "checklist"
    lifecycle_persisted = False
    recovery_written = False
    try:
        with writer.task_writer(task, workspace) as (before, identity):
            text, status, closure, board = admit(task, before)
            trace_path = task / "trace.md"
            trace = writer.read_regular(trace_path)
            if trace is None:
                raise ValueError("Missing existing trace.md; restore it before reopening.")
            trace.decode("utf-8")
            fresh = status == DONE
            recovery_path = receipt_path(task, workspace)
            candidate = None
            event = None
            receipt = None
            if fresh:
                now = datetime.now().astimezone()
                at = now.isoformat(timespec="seconds")
                candidate, phase = follow_up_checklist(text, items, now.date().isoformat())
                violations = verify_checklist(visible_lines(candidate), task / "checklist.md")
                if violations:
                    raise ValueError(f"Reopened checklist would be invalid: {violations[0]}")
                matching_phase(candidate, items)
                evidence = f"Closure ID {closure[1]}; Closed at {closure[0]}" if closure else None
                actor = actor_name(workspace)
                receipt = {"checklist": fingerprint(candidate.encode()), "kanban": fingerprint(before["kanban.json"]),
                           "reason": reason, "at": at, "actor": actor, "evidence": evidence}
                board_update = reopened_board(board, reason, at, evidence)
            else:
                phase = matching_phase(text, items)
                event = matching_board(board, reason)
                raw_receipt = writer.read_regular(recovery_path)
                if raw_receipt is not None:
                    saved = json.loads(raw_receipt, object_pairs_hook=unique_fields)
                    if (saved.get("checklist"), saved.get("reason")) == (fingerprint(before["checklist.md"]), reason):
                        receipt = saved
                board_update = None
                recorded = trace_recorded(trace, trace_request(phase, reason, items))
                if board is None and (recorded or (receipt and receipt["kanban"] is None)):
                    evidence = receipt["evidence"] if receipt else None
                elif event is not None:
                    evidence = event.get("evidence")
                elif (receipt and board is not None and (board["currentLane"], board["substate"]) == ("Done", "Complete")
                      and receipt["kanban"] == fingerprint(before["kanban.json"])):
                    evidence = receipt["evidence"]
                    board_update = reopened_board(board, reason, receipt["at"], evidence)
                else:
                    raise ValueError("In-progress task has no matching reopen transition or pending reopen.")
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

            def recheck():
                writer.unchanged(task, before, identity=identity)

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
                with writer.kanban_writer(task):
                    publish_lifecycle()
            elif fresh:
                publish_lifecycle()

            pending = "trace"
            recheck()
            current_trace = writer.read_regular(trace_path)
            request = trace_request(phase, reason, items)
            if current_trace is not None and trace_recorded(current_trace, request):
                result.effects["trace"] = "already recorded"
            else:
                owner("rh-trace").append_trace(trace_path, workspace=workspace, note="task reopened",
                                               bullets=[f"Reopened by: {actor or actor_name(workspace)}",
                                                        f"Previous closure: {evidence or 'no recorded closure fact'}", *request])
                result.effects["trace"] = "appended"
            pending = "progress"
            recheck()
            sync_progress(workspace, task)
            result.effects["progress"] = "synced"
    except (OSError, ValueError, TypeError, KeyError, AttributeError, AdmissionBusy, subprocess.TimeoutExpired, SystemExit) as error:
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


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    parser = Parser(prog="pivan-harness task-reopen", description="Reopen a Done task for follow-up without starting a worker.")
    parser.add_argument("task", type=Path, help="canonical task directory or checklist.md in the selected workspace")
    parser.add_argument("--reason", required=True, help="single-line reason for reopening")
    parser.add_argument("--item", required=True, action="append", help="single-line unchecked follow-up item; repeat as needed")
    parser.add_argument("--dry-run", action="store_true", help="report planned effects without writing")
    parser.add_argument("--json", action="store_true", help="emit a JSON result")
    result = Result(dry_run="--dry-run" in argv)
    try:
        args = parser.parse_args(argv)
        reason = kanban.normalize_single_line(single_line(args.reason, "--reason"))
        items = [single_line(item, "--item") for item in args.item]
        if any(re.match(r"^(?:(?:[-*+]|\d+[.)])\s+)?\[[ xX-]\]", item) for item in items):
            raise ValueError("--item must not start with checkbox syntax")
        workspace = owner("rh-trace")._workspace_root()
        task = target(args.task, workspace)
        reopen(task, workspace, reason, items, result)
    except (OSError, ValueError) as error:
        result.detail = str(error)
    return result.emit("--json" in argv)


if __name__ == "__main__":
    raise SystemExit(main())
