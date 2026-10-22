"""Deterministic selected-workspace retention orchestration (no agent execution)."""
from __future__ import annotations

from datetime import datetime, timezone
from copy import deepcopy
from functools import lru_cache
from types import SimpleNamespace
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
    validate_generation_records(data["tasks"])
    import task_retention_scheduled as scheduled
    scheduled.validate_records(data.get("worktrees", {}))
    terminals = data.get("worktreeTerminals", {})
    scheduled.validate_terminal_records(terminals)
    import task_retention_branches as branches
    branches.validate_effects(data.get("originBranchEffects", {}))
    return data


def validate_generation_records(records):
    if not isinstance(records, dict) or len(records) > 100000:
        raise ValueError("invalid/bounded terminal generation ledger")
    try:
        for record in records.values():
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


def read_task(root, task, now=None, provenance=None, *, scheduled=False, full_repositories=False):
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
    if not scheduled and relative in provenance["dirty"]:
        raise ValueError("uncommitted task state; terminal generation is uncertain")
    history = provenance["histories"].get(relative, [])
    if not history:
        raise ValueError("missing committed lifecycle provenance")
    revision = history[0]
    now = now or datetime.now(timezone.utc)
    terminal_generation(checklist, metadata, revision)  # Validate raw history before conservative demotion.
    if metadata and any(instant(item["at"]) > now for item in metadata.get("transitions", []) if item.get("at")):
        raise ValueError("future terminal history")
    if scheduled:
        from task_retention_provenance import scheduled_lifecycle
        projected, closure = scheduled_lifecycle(root, task, checklist, metadata, provenance)
        terminal_generation(checklist, projected, closure)
        metadata = None if projected is None else {**projected, "repositories": (
            metadata.get("repositories", []) if full_repositories else [
                {key: repo.get(key) for key in ("name", "baseBranch", "featureBranch")}
                for repo in metadata.get("repositories", [])])}
        status = re.findall(r"^(?:## Status:|\*\*Status:\*\*)\s*(.+)$", checklist, re.M)[0]
        return f"## Status: {status}\n", metadata, [path_identity(task), closure]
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


def participant_conflict(app_pid, root):
    from task_retention_processes import conflict
    return conflict(root, command, app_pid)


def worktree_participant_conflict(app_pid, root, resources=()):
    from task_retention_processes import conflict
    return conflict(root, command, app_pid, paths=[root, *resources])


def worktree_live_use(root, task, resources, app_pid=None):
    """Scheduled physical disposal scopes unknown participants, not real claims."""
    from task_retention_processes import file_use
    return (worktree_participant_conflict(app_pid, root, resources)
            or file_use(command, [task, *resources]))


def live_use(root, task, resources, app_pid=None):
    conflict = participant_conflict(app_pid, root)
    if conflict:
        return conflict
    prefixes = [str(task), *(str(path) for path in resources)]
    files = command(["lsof", "-nP", "-F", "n"]).splitlines()
    if f"p{os.getpid()}" not in files:
        raise ValueError("incomplete open-file ownership probe")
    for line in files:
        if line.startswith("n/") and any(line[1:] == prefix or line[1:].startswith(prefix + "/") for prefix in prefixes):
            return "live process file/cwd use"
    return None


def remove_scratch(root, scratch, expected, ancestors, safety):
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
        safety.remove_tree_at(fd, scratch.name, current.st_dev)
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
        if decision.get("generation") != row.get("generation") or decision["state"] != "eligible":
            raise ValueError("terminal generation changed before deletion")
        reason = protected(task, metadata)
        if reason:
            raise ValueError(reason)
        scratch = task_scratch_path(task, root)
        import task_retention_worktrees as worktrees
        resources = worktrees.associated(root, task, metadata, scratch)
        if len(resources) > 64:
            raise ValueError("task worktree set exceeds bounded retention scope")
        if resources:
            raise ValueError("physical worktree retained; preserve scratch aliases/evidence")
        safety = legacy_safety()
        scratch_proof = scratch_preflight(root, scratch, safety) if scratch.exists() else None
        if scratch_proof is None and not resources:
            row.update(state="retained", reason="task resources already absent")
            return
        paths = [scratch, *(resource["path"] for resource in resources)]
        if scratch_proof is not None:
            reason = live_use(root, task, paths, app_pid)
            if reason:
                raise ValueError(reason)
            if cancelled(app_pid, parent_stream):
                raise ValueError("workspace sweep cancelled before scratch deletion")
            if read_task(root, task, now) != (checklist, metadata, revision) or protected(task, metadata):
                raise ValueError("task state changed before scratch deletion")
            mutation_started = True
            ledger["reports"] = (ledger["reports"] + [{"at": iso(now), "task": row["task"], "state": "started", "resource": str(scratch)[:512]}])[-REPORT_LIMIT:]
            persist(fd, ledger)
            verify_admission(root, root_fd)
            verify_maintenance(root, fd)
            remove_scratch(root, scratch, *scratch_proof, safety)
        row.update(state="deleted", reason="expired quiescent task resources removed")
    except (OSError, ValueError, RuntimeError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        row.update(state="failed" if mutation_started else "skipped", reason=str(exc)[:500])
    ledger["reports"] = (ledger["reports"] + [{"at": iso(now), **row}])[-REPORT_LIMIT:]
    verify_maintenance(root, fd)
    persist(fd, ledger)


def sweep(root, *, apply=False, now=None, app_pid=None, parent_stream=None, smoke_scope=None):
    root = Path(root).absolute()
    now = now or datetime.now(timezone.utc)
    import task_retention_branches as branches
    retention = SimpleNamespace(**globals())
    budget = branches.Budget(retention, app_pid, parent_stream)
    budget.smoke_scope = smoke_scope
    if smoke_scope is not None:
        smoke_scope.revalidate()
    try:
        if not apply:
            with admission(root):
                ledger = read_ledger(root)
                rows, _ = ([], {}) if smoke_scope else inspect(root, now, ledger)
                import task_retention_scheduled as scheduled
                physical, _ = scheduled.inspect(root, now, ledger, SimpleNamespace(**globals()))
                remote = branches.inspect(root, now, ledger, retention, budget)
                selected = physical + rows + remote
                return report(root, [row for row in selected if smoke_scope is None or smoke_scope.admits_row(row)], now, False)
        with maintenance(root) as fd:
            # Scratch alone requires global participant quiescence. Failure to
            # probe it is a scratch refusal, not a physical-worktree veto.
            try:
                conflict = "scoped smoke excludes scratch and participant retirement" if smoke_scope else participant_conflict(app_pid, root)
            except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
                conflict = str(exc)[:500]
            # Single-flight remains held, but planning does not exclude Pi/writers.
            with admission(root):
                ledger = read_ledger(root)
                rows, records = ([], {}) if conflict else inspect(root, now, ledger, app_pid, parent_stream)
                import task_retention_scheduled as scheduled
                physical, clocks = scheduled.inspect(root, now, ledger, SimpleNamespace(**globals()), app_pid, parent_stream)
                if smoke_scope:
                    physical = [row for row in physical if smoke_scope.admits_row(row)]
                    clocks = {key: record for key, record in clocks.items() if any(
                        record.get("task") == entry["task"] and record.get("target") == entry["target"]
                        for entry in smoke_scope.data["resources"])}
                if conflict:
                    rows = [{"task": None, "state": "skipped", "reason": conflict}]
                rows = physical + rows
            if cancelled(app_pid, parent_stream):
                return report(root, rows, now, True)
            # Missing/reopened identities retain bounded tombstones. Discarding
            # them could resurrect an expired clock after a task is restored.
            ledger["tasks"].update(records)
            ledger.setdefault("worktreeTerminals", {}).update(clocks)
            scheduled.validate_terminal_records(ledger["worktreeTerminals"])
            if len(ledger["tasks"]) > 100000:
                raise ValueError("retention ledger exceeds safety bound; preserve resources")
            # Preserve scratch-only exclusive bookkeeping. Branch discovery is
            # deferred until siblings finish; a scratch refusal must not consume
            # branch time or prevent independently admitted branch work.
            bookkeeping_admitted = False
            if physical or not conflict:
                try:
                    with admission(root, exclusive=not physical):
                        verify_maintenance(root, fd)
                        persist(fd, ledger)
                        bookkeeping_admitted = True
                except AdmissionBusy as exc:
                    rows = [{"task": None, "state": "skipped", "reason": str(exc)}]
            remote_seen = False
            if not conflict:
                try:
                    with admission(root, exclusive=True):
                        from task_retention_processes import retire_quiescent
                        retire_quiescent(root, fd, command, app_pid)
                except AdmissionBusy:
                    pass  # Scratch/receipt housekeeping waits; physical effects continue.
                except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
                    rows.append({"task": None, "state": "skipped", "reason": str(exc)[:500]})
                    for row in rows:
                        if row.get("resource") not in ("worktree", "origin-branch") and row["state"] == "eligible":
                            row.update(state="skipped", reason="scratch participant proof changed")
            def origin_rows():
                nonlocal remote_seen
                # Keep planning hints adjacent to their fresh effects. Do not
                # spend branch time on sibling resources or a full proof window.
                with admission(root):
                    for row in branches.iter_inspect(root, now, ledger, retention, budget):
                        remote_seen = True
                        # A partial registration transaction cannot silently
                        # unblock origin deletion merely by losing its HEAD file.
                        if row.get("repository") and row.get("ref"):
                            from worktree_paths import worktree_path
                            target = str(worktree_path(row["repository"], row["ref"].removeprefix("refs/heads/")))
                            pending = any(record.get("target") == target and record.get("removalProof", {}).get("mode") == "orphan-registration-v1"
                                          for record in ledger.get("worktreeTerminals", {}).values())
                            uncertain = any(item.get("target") == target and item.get("resource") in ("worktree", "worktree-registration")
                                            and item["state"] in ("failed", "skipped") for item in rows)
                            if pending or uncertain:
                                row.update(state="skipped", reason="associated worktree/registration uncertainty; preserve origin")
                        rows.append(row)
                        yield row

            from itertools import chain
            for row in chain(list(rows), origin_rows()):
                if cancelled(app_pid, parent_stream):
                    row.update(state="cancelled", reason="workspace sweep cancelled before next mutation")
                    continue
                if row["state"] != "eligible" and not branches.needs_reconciliation(ledger, row):
                    continue
                try:
                    with admission(root, exclusive=row.get("resource") not in ("worktree", "worktree-registration", "origin-branch")) as root_fd:
                        verify_maintenance(root, fd)
                        if smoke_scope is not None:
                            smoke_scope.revalidate()
                            if not smoke_scope.admits_row(row):
                                row.update(state="skipped", reason="excluded by narrowing-only smoke scope")
                                continue
                        if row.get("resource") == "origin-branch":
                            branches.apply(root, root_fd, fd, ledger, row, now, retention, budget)
                        elif row.get("resource") in ("worktree", "worktree-registration"):
                            scheduled.apply(root, root_fd, fd, ledger, row, now, SimpleNamespace(**globals(), smoke_scope=smoke_scope), app_pid, parent_stream)
                        else:
                            apply_candidate(root, root_fd, fd, ledger, row, records.get(row["task"]),
                                            now, app_pid, parent_stream)
                except AdmissionBusy as exc:
                    row.update(state="skipped", reason=str(exc))
            result = report(root, rows, now, True)
            try:
                with admission(root):
                    verify_maintenance(root, fd)
                    if bookkeeping_admitted or remote_seen:
                        ledger["lastSweep"] = result
                        persist(fd, ledger)
            except AdmissionBusy:
                pass  # Operation journals are durable; return the full summary.
            return result
    except AdmissionBusy as exc:
        return report(root, [{"task": None, "state": "skipped", "reason": str(exc)}], now, apply)


def report(root, rows, now, applied):
    states = ("deleted", "skipped", "failed", "cancelled", "eligible", "retained", "nonterminal")
    # Eligibility and diagnostic failures do not accelerate the hourly owner.
    next_seconds = 3600
    return {"schemaVersion": 1, "workspace": str(root), "at": iso(now), "applied": applied,
            "nextSweepSeconds": next_seconds,
            "counts": {state: sum(row["state"] == state for row in rows) for state in states},
            "items": rows[-REPORT_LIMIT:], "omitted": max(0, len(rows) - REPORT_LIMIT),
            "eligibility": "scratch seven-day age; physical worktree six-hour latest terminal age; origin branch seven-day committer tip age; fresh safety checks on apply"}
