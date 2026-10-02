"""Deterministic selected-workspace retention orchestration (no agent execution)."""
from __future__ import annotations

from datetime import datetime, timezone
from copy import deepcopy
from functools import lru_cache
import importlib.util
import json
import os
from pathlib import Path
import re
import select
import signal
import stat
import subprocess
import sys
import uuid

from task_resource_fence import (AdmissionBusy, admission, maintenance, state_directory,
                                 revisions, verify_admission, verify_maintenance, DIRECTORY_FLAGS)
from task_retention_policy import plan_clock, iso, instant, terminal_generation
from task_retention_provenance import snapshot, terminal_transition
from task_scratch import EPIC_ID, TASK_ID, no_symlink_components, path_identity, task_scratch_path, task_workspace

LEDGER = "retention-v1.json"
REPORT_LIMIT = 200
_CANCELLED = False


def cancel(_signal=None, _frame=None):
    global _CANCELLED
    _CANCELLED = True


def cancelled(app_pid=None, parent_stream=None):
    if _CANCELLED:
        return True
    if parent_stream is not None:
        try:
            # The native owner keeps the write endpoint alive. EOF (or any
            # unexpected extra input) requests cancellation without signalling
            # launchers or an already-running Git operation.
            return bool(select.select([parent_stream], [], [], 0)[0])
        except (OSError, ValueError):
            return True
    return app_pid is not None and os.getppid() != app_pid


@lru_cache(maxsize=1)
def legacy_safety():
    spec = importlib.util.spec_from_file_location("retention_filesystem_safety", Path(__file__).with_name("rh-task-scratch.py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


@lru_cache(maxsize=1)
def kanban_validator():
    spec = importlib.util.spec_from_file_location("retention_kanban_validator", Path(__file__).with_name("rh-kanban-json-validate.py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def read_ledger(root):
    try:
        with state_directory(root) as fd:
            handle = os.open(LEDGER, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
            with os.fdopen(handle) as stream:
                info = os.fstat(stream.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_size > 64 * 1024 * 1024:
                    raise ValueError("unsafe or oversized retention ledger")
                data = json.load(stream)
    except FileNotFoundError:
        return {"schemaVersion": 1, "workspace": str(root), "tasks": {}, "reports": []}
    if (not isinstance(data, dict) or data.get("schemaVersion") != 1
            or data.get("workspace") != str(root) or not isinstance(data.get("tasks"), dict)
            or not isinstance(data.get("reports"), list)):
        raise ValueError("corrupt retention ledger; preserve resources and reconcile")
    if len(data["tasks"]) > 100000 or len(data["reports"]) > REPORT_LIMIT:
        raise ValueError("retention ledger exceeds safety bound")
    try:
        for record in data["tasks"].values():
            if not isinstance(record, dict):
                raise ValueError("invalid generation record")
            first, last = instant(record["firstObservedAt"]), instant(record["lastObservedAt"])
            if last < first:
                raise ValueError("reversed observation history")
            if record.get("generation") is None:
                if instant(record["notTerminalSince"]) != first or record.get("terminalAt") is not None:
                    raise ValueError("invalid ineligible tombstone")
            else:
                if not isinstance(record["generation"], str) or not re.fullmatch(r"[a-f0-9]{64}", record["generation"]):
                    raise ValueError("invalid generation identity")
                clock = instant(record["clockAt"])
                if record.get("clockSource") == "first-observed grace":
                    if clock != first:
                        raise ValueError("grace clock predates observation")
                elif record.get("clockSource") == "terminal timestamp":
                    if clock != instant(record["terminalAt"]) or clock > first:
                        raise ValueError("invalid terminal clock")
                else:
                    raise ValueError("invalid clock source")
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError("corrupt retention generation ledger; preserve resources") from exc
    return data


def persist(fd, data):
    name = f".retention-{uuid.uuid4().hex}.tmp"
    try:
        handle = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=fd)
        with os.fdopen(handle, "w") as stream:
            json.dump(data, stream, sort_keys=True)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, LEDGER, src_dir_fd=fd, dst_dir_fd=fd)
    finally:
        try:
            os.unlink(name, dir_fd=fd)
        except FileNotFoundError:
            pass


def canonical_tasks(root):
    no_symlink_components(root / "epics", root)
    identities = set()
    for epic in sorted((root / "epics").iterdir()):
        if not EPIC_ID.fullmatch(epic.name):
            continue
        no_symlink_components(epic, root)
        if not epic.is_dir():
            continue
        for task in sorted(epic.iterdir()):
            if not TASK_ID.fullmatch(task.name):
                continue
            task_workspace(task, root)
            identity = (epic.name[:5], task.name[:5])
            if identity in identities:
                raise ValueError("ambiguous task scratch identity")
            identities.add(identity)
            yield task


def command(args):
    result = subprocess.run(args, text=True, capture_output=True, timeout=30, check=False,
                            env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"})
    if result.returncode or result.stderr.strip():
        raise ValueError(f"safety probe failed: {args[0]}: {result.stderr.strip()[:300] or result.returncode}")
    return result.stdout


def read_task(root, task, now=None, provenance=None):
    task_workspace(task, root)
    checklist = (task / "checklist.md").read_text()
    path = task / "kanban.json"
    no_symlink_components(path, root)
    metadata = json.loads(path.read_text()) if path.exists() else None
    if metadata is not None:
        kanban_validator().validate(metadata, profile="active")
    relative = str(task.relative_to(root))
    # Git provenance is a generation discriminator, never an age clock. Pending
    # uncommitted lifecycle changes cannot become deletion authority.
    provenance = provenance if provenance is not None else snapshot(root, [task])
    if relative in provenance["dirty"]:
        raise ValueError("uncommitted task state; terminal generation is uncertain")
    history = provenance["histories"].get(relative, [])
    if not history:
        raise ValueError("missing committed lifecycle provenance")
    revision = history[0]
    now = now or datetime.now(timezone.utc)
    terminal_generation(checklist, metadata, revision)  # Validate raw history before conservative demotion.
    if metadata and any(instant(item["at"]) > now for item in metadata.get("transitions", []) if item.get("at")):
        raise ValueError("future terminal history")
    admitted = revisions(root, task)
    raw_terminal = None
    if metadata and metadata.get("transitions"):
        raw_terminal = metadata["transitions"][-1].get("at")
        if raw_terminal and (not terminal_transition(root, task, checklist, metadata, provenance)
                or any(instant(entry["at"]) > instant(raw_terminal) for entry in admitted)):
            # There was resource admission after the recorded terminal epoch.
            # Even a reopen/reclose with identical final bytes gets fresh grace.
            metadata = deepcopy(metadata)
            metadata["transitions"][-1]["at"] = None
    return checklist, metadata, [path_identity(task), revision, admitted, raw_terminal]


def protected(task, metadata):
    if os.path.lexists(task / ".lock"):
        return "execution lock present"
    if metadata is None:
        return None
    scheduler = metadata.get("scheduler") or {}
    if metadata.get("ownerSession") or scheduler.get("runState") not in (None, "succeeded", "stopped", "cancelled"):
        return "live or unresolved session/scheduler"
    if (metadata.get("remoteCi") or {}).get("activeRequests"):
        return "unresolved Remote CI work"
    return None


def participant_conflict(app_pid, root, task=None):
    from task_retention_processes import conflict
    return conflict(root, command, app_pid, task=task)


def live_use(root, task, resources, app_pid=None, own_pins=()):
    conflict = participant_conflict(app_pid, root, task)
    if conflict:
        return conflict
    from task_retention_processes import file_use
    return file_use(command, [task, *resources], own_pins=own_pins)


def remove_scratch(root, scratch, expected, ancestors, safety, *, selective=False, guard=lambda _pins=(): None):
    descriptors = []
    try:
        fd = os.open(root, DIRECTORY_FLAGS)
        descriptors.append(fd)
        for part in scratch.relative_to(root).parts[:-1]:
            fd = os.open(part, DIRECTORY_FLAGS, dir_fd=fd)
            descriptors.append(fd)
        for descriptor, expected_ancestor in zip(descriptors, ancestors):
            info = os.fstat(descriptor)
            if [info.st_dev, info.st_ino] != expected_ancestor[:2]:
                raise ValueError("scratch ancestor changed before deletion")
        current = os.stat(scratch.name, dir_fd=fd, follow_symlinks=False)
        if [current.st_dev, current.st_ino] != expected[:2]:
            raise ValueError("scratch identity changed before deletion")
        guard()
        from task_retention_scratch import remove_at
        return remove_at(fd, scratch.name, current.st_dev,
                         lambda relatives: guard(tuple(scratch / relative for relative in relatives)),
                         retain_distributions=selective)
    finally:
        for fd in reversed(descriptors):
            os.close(fd)


def scratch_preflight(root, scratch, safety):
    no_symlink_components(scratch, root)
    identity = path_identity(scratch)
    if identity[0] != path_identity(root)[0]:
        raise ValueError("scratch mount/device boundary")
    if identity[2] != stat.S_IFDIR:
        raise ValueError("root task scratch is not a physical directory")
    relative = str(scratch.relative_to(root))
    if command(["git", "-C", str(root), "ls-files", "--", relative]).strip():
        raise ValueError("tracked scratch content is protected")
    conflict = safety.tree_conflict(scratch, identity[0])
    if conflict:
        raise ValueError(conflict)
    ancestors = [path_identity(path) for path in (root, root / "tmp", scratch.parent)]
    return identity, ancestors


def inspect(root, now, ledger, app_pid=None, parent_stream=None):
    rows, records = [], {}
    tasks = list(canonical_tasks(root))
    provenance = snapshot(root, tasks)
    import task_retention_scheduled_worktrees as scheduled_worktrees
    owned = scheduled_worktrees.inventory(root)
    for task in tasks:
        if cancelled(app_pid, parent_stream):
            rows.append({"task": None, "state": "cancelled", "reason": "workspace sweep cancelled during inspection"})
            break
        key = str(task.relative_to(root))
        previous = ledger["tasks"].get(key)
        row = {"task": key, "state": "skipped"}
        try:
            checklist, metadata, revision = read_task(root, task, now, provenance)
            if any(instant(entry["at"]) > now for entry in revision[2]):
                raise ValueError("future resource admission timestamp or clock rollback")
            decision, record = plan_clock(checklist, metadata, revision, previous, now)
            row.update(decision)
            if decision["state"] in ("eligible", "retained"):
                delayed = decision["state"] == "eligible"
                row.update(state="eligible", delayedEligible=delayed,
                           stage="expiry" if delayed else "immediate-scratch")
            if decision["state"] in ("eligible", "retained"):
                paths = scheduled_worktrees.associated(root, task, metadata, owned)
                row["worktreePaths"] = [str(path) for path in paths]
                row["worktreeCount"] = len(paths)
                if paths:
                    record["worktreeScratchHold"] = True
            if record is not None:
                records[key] = record
            reason = protected(task, metadata)
            if reason:
                row.update(state="skipped", reason=reason)
        except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as exc:
            row["reason"] = str(exc)[:500]
            # An unreadable interval cannot preserve an old deletion permission.
            # Keep an ineligible tombstone; a restored terminal task needs fresh
            # transition evidence or a new grace period. Ledger corruption itself
            # is rejected before inspection and never reset here.
            records[key] = {"generation": None, "terminalAt": None, "notTerminalSince": iso(now),
                            "firstObservedAt": iso(now), "lastObservedAt": iso(now)}
        rows.append(row)
    return rows, records


def apply_candidate(root, root_fd, fd, ledger, row, record, now, app_pid, parent_stream):
    """Called only under exclusive resource admission; nothing cached authorizes deletion."""
    task = root / row["task"]
    mutation_started = False
    try:
        checklist, metadata, revision = read_task(root, task, now)
        decision, _ = plan_clock(checklist, metadata, revision, record, now)
        if (decision.get("generation") != row.get("generation")
                or decision["state"] not in ("eligible", "retained")
                or (decision["state"] == "eligible") != row.get("delayedEligible")):
            raise ValueError("terminal generation changed before deletion")
        reason = protected(task, metadata)
        if reason:
            raise ValueError(reason)
        scratch = task_scratch_path(task, root)
        import task_retention_scheduled_worktrees as worktrees
        resources = [Path(path) for path in row.get("worktreePaths", [])]
        if len(resources) > 64:
            raise ValueError("task worktree set exceeds bounded retention scope")
        if resources and not decision["worktreeEligible"]:
            row.update(state="retained", reason="24-hour worktree age hold: preserve scratch support evidence and source aliases")
            return
        paths = [scratch, *resources]
        for resource in resources:
            if not os.path.lexists(resource):
                continue  # A prior supported removal is idempotent.
            proof = worktrees.inspect(root, task, resource, canonical_tasks(root))
            reason = live_use(root, task, paths, app_pid)
            if reason:
                raise ValueError(reason)
            if cancelled(app_pid, parent_stream):
                raise ValueError("workspace sweep cancelled before next worktree removal")
            if read_task(root, task, now) != (checklist, metadata, revision) or protected(task, metadata):
                raise ValueError("task state changed before worktree removal")
            mutation_started = True
            ledger["reports"] = (ledger["reports"] + [{"at": iso(now), "task": row["task"], "state": "started", "resource": str(resource)[:512]}])[-REPORT_LIMIT:]
            persist(fd, ledger)
            verify_admission(root, root_fd)
            verify_maintenance(root, fd)
            def worktree_guard():
                verify_admission(root, root_fd)
                verify_maintenance(root, fd)
                if cancelled(app_pid, parent_stream):
                    raise ValueError("workspace sweep cancelled before worktree removal")
                if read_task(root, task, now) != (checklist, metadata, revision) or protected(task, metadata):
                    raise ValueError("task state changed before worktree removal")
                reason = live_use(root, task, paths, app_pid)
                if reason:
                    raise ValueError(reason)

            worktrees.remove(root, task, resource, proof, canonical_tasks(root), guard=worktree_guard)
            row["removedWorktreeCount"] = row.get("removedWorktreeCount", 0) + 1
            row["removedWorktrees"] = (row.get("removedWorktrees", []) + [str(resource)[:512]])[-16:]
            ledger["reports"] = (ledger["reports"] + [{"at": iso(now), **row}])[-REPORT_LIMIT:]
            persist(fd, ledger)
        if record.get("worktreeScratchHold") and not row["delayedEligible"]:
            row.update(state="retained", reason="worktree-associated scratch retains its seven-day support-evidence hold")
            return
        safety = legacy_safety()
        scratch_proof = scratch_preflight(root, scratch, safety) if scratch.exists() else None
        if scratch_proof is None and not row.get("removedWorktreeCount"):
            row.update(state="retained", reason="task resources already absent")
            return
        if scratch_proof is not None:
            reason = live_use(root, task, paths, app_pid)
            if reason:
                raise ValueError(reason)
            if cancelled(app_pid, parent_stream):
                raise ValueError("workspace sweep cancelled before scratch deletion")
            if read_task(root, task, now) != (checklist, metadata, revision) or protected(task, metadata):
                raise ValueError("task state changed before scratch deletion")
            def guard(own_pins=()):
                verify_admission(root, root_fd)
                verify_maintenance(root, fd)
                no_symlink_components(scratch, root)
                if [path_identity(path) for path in (root, root / "tmp", scratch.parent)] != scratch_proof[1]:
                    raise ValueError("scratch ancestors changed during deletion")
                if cancelled(app_pid, parent_stream):
                    raise ValueError("workspace sweep cancelled during scratch deletion")
                if read_task(root, task, now) != (checklist, metadata, revision) or protected(task, metadata):
                    raise ValueError("task state changed during scratch deletion")
                reason = live_use(root, task, paths, app_pid, own_pins)
                if reason:
                    raise ValueError(reason)
                if command(["git", "-C", str(root), "ls-files", "--", str(scratch.relative_to(root))]).strip():
                    raise ValueError("new tracked scratch content is protected")

            # Classify before journaling a destructive attempt so malformed
            # provenance is a safety skip, not a claimed deletion failure.
            if not row["delayedEligible"]:
                from task_retention_scratch import declared_outputs, select as select_scratch
                check_fd = os.open(scratch, DIRECTORY_FLAGS)
                try:
                    declared, _ = declared_outputs(check_fd)
                    select_scratch(check_fd, scratch_proof[0][0], declared)
                finally:
                    os.close(check_fd)
            mutation_started = True
            ledger["reports"] = (ledger["reports"] + [{"at": iso(now), "task": row["task"], "state": "started", "resource": str(scratch)[:512]}])[-REPORT_LIMIT:]
            persist(fd, ledger)
            row.update(remove_scratch(root, scratch, *scratch_proof, safety,
                                      selective=not row["delayedEligible"], guard=guard))
        if row.get("cleanupDeferred"):
            row.update(state="retained", reason="scratch cleanup slice complete; remaining entries deferred to a later sweep")
        elif row.get("retainedDistributionEntries"):
            row.update(state="retained", reason="ordinary scratch cleaned; distributions retained until eligibleAt")
        else:
            row.update(state="deleted", reason="expired quiescent task resources removed" if row["delayedEligible"]
                       else "ordinary terminal-task scratch removed immediately")
    except (OSError, ValueError, RuntimeError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        row.update(state="failed" if mutation_started else "skipped", reason=str(exc)[:500])
    ledger["reports"] = (ledger["reports"] + [{"at": iso(now), **row}])[-REPORT_LIMIT:]
    verify_maintenance(root, fd)
    persist(fd, ledger)


def sweep(root, *, apply=False, now=None, app_pid=None, parent_stream=None):
    root = Path(root).absolute()
    now = now or datetime.now(timezone.utc)
    try:
        if not apply:
            with admission(root):
                rows, _ = inspect(root, now, read_ledger(root))
                return report(root, rows, now, False)
        with maintenance(root) as fd:
            # Observation is not deletion authority. Persist it even while a
            # session/legacy participant prevents destructive admission.
            # Single-flight remains held, but planning does not exclude Pi/writers.
            with admission(root):
                ledger = read_ledger(root)
                rows, records = inspect(root, now, ledger, app_pid, parent_stream)
            if cancelled(app_pid, parent_stream):
                return report(root, rows, now, True)
            # Missing/reopened identities retain bounded tombstones. Discarding
            # them could resurrect an expired clock after a task is restored.
            ledger["tasks"].update(records)
            if len(ledger["tasks"]) > 100000:
                raise ValueError("retention ledger exceeds safety bound; preserve resources")
            with admission(root):
                verify_maintenance(root, fd)
                persist(fd, ledger)
            for row in rows:
                if row["state"] == "eligible":
                    conflict = participant_conflict(app_pid, root, root / row["task"])
                    if conflict:
                        row.update(state="skipped", reason=conflict)
            for row in rows:
                if cancelled(app_pid, parent_stream):
                    row.update(state="cancelled", reason="workspace sweep cancelled before next mutation")
                    continue
                if row["state"] != "eligible":
                    continue
                try:
                    with admission(root, exclusive=True) as root_fd:
                        verify_maintenance(root, fd)
                        from task_retention_processes import retire_quiescent
                        retire_quiescent(root, fd, command, app_pid)
                        apply_candidate(root, root_fd, fd, ledger, row, records.get(row["task"]),
                                        now, app_pid, parent_stream)
                except AdmissionBusy as exc:
                    row.update(state="skipped", reason=str(exc))
                if row.get("cleanupDeferred"):
                    # End this invocation, not just this candidate. Immediate
                    # reacquisition across slices/tasks can starve interactive
                    # admission just as surely as one unbounded deletion.
                    break
            result = report(root, rows, now, True, observation_persisted=True)
            try:
                with admission(root):
                    verify_maintenance(root, fd)
                    ledger["lastSweep"] = result
                    persist(fd, ledger)
            except AdmissionBusy:
                pass  # Operation journals are durable; return the full summary.
            return result
    except AdmissionBusy as exc:
        return report(root, [{"task": None, "state": "skipped", "reason": str(exc)}], now, apply)


def report(root, rows, now, applied, *, observation_persisted=False):
    states = ("deleted", "skipped", "failed", "cancelled", "eligible", "retained", "nonterminal")
    deadlines = [instant(row["worktreeEligibleAt"]) for row in rows
                 if row.get("worktreeCount") and row.get("worktreeEligibleAt")
                 and instant(row["worktreeEligibleAt"]) > now]
    return {"schemaVersion": 1, "workspace": str(root), "at": iso(now), "applied": applied,
            "nextWorktreeSweepAt": iso(min(deadlines)) if deadlines else None,
            "observationPersisted": observation_persisted,
            "counts": {state: sum(row["state"] == state for row in rows) for state in states},
            "items": rows[-REPORT_LIMIT:], "omitted": max(0, len(rows) - REPORT_LIMIT),
            "eligibility": "stage-only; apply always repeats ownership and live-use checks"}
