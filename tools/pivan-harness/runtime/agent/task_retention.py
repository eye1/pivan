"""Deterministic selected-workspace retention orchestration (no agent execution)."""
from __future__ import annotations

from datetime import datetime, timezone, timedelta
from copy import deepcopy
from contextlib import ExitStack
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
from task_retention_policy import plan_scratch, iso, instant, terminal_generation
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
    if "sweepProgress" in data:
        from task_retention_progress import validate
        validate(data["sweepProgress"])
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


def read_task(root, task, now=None, provenance=None, *, scheduled=False, full_repositories=False, scratch=False):
    task_workspace(task, root)
    no_symlink_components(task / "checklist.md", root)
    checklist = (task / "checklist.md").read_text()
    path = task / "kanban.json"
    no_symlink_components(path, root)
    metadata = json.loads(path.read_text()) if path.exists() else None
    if metadata is not None:
        if not isinstance(metadata, dict):
            raise ValueError("malformed lifecycle metadata")
        if not scratch:
            kanban_validator().validate(metadata, profile="active")
    if scratch and terminal_generation(checklist, None, None) is None:
        # Current valid open status can only exclude. No history/clock/generation
        # from this path may authorize deletion, even with old closure evidence.
        return checklist, None, [path_identity(task), None]
    relative = str(task.relative_to(root))
    # Git provenance is a generation discriminator, never an age clock. Pending
    # uncommitted lifecycle changes cannot become deletion authority.
    provenance = provenance if provenance is not None else (snapshot(root, [task], scratch=True) if scratch else snapshot(root, [task]))
    if not (scheduled or scratch) and relative in provenance["dirty"]:
        raise ValueError("uncommitted task state; terminal generation is uncertain")
    history = provenance["histories"].get(relative, [])
    if not history:
        raise ValueError("history unavailable/truncated: missing committed closure provenance; restore relevant Git history" if scratch
                         else "missing committed lifecycle provenance")
    revision = history[0]
    now = now or datetime.now(timezone.utc)
    if not scratch:
        terminal_generation(checklist, metadata, revision)  # Preserve non-scratch validation.
        if metadata and any(instant(item["at"]) > now for item in metadata.get("transitions", []) if item.get("at")):
            raise ValueError("future terminal history")
    if scheduled or scratch:
        from task_retention_provenance import scheduled_lifecycle
        projected, closure = scheduled_lifecycle(root, task, checklist, metadata, provenance, scratch=scratch)
        terminal_generation(checklist, projected, closure)
        if scratch:
            status = re.findall(r"^(?:## Status:|\*\*Status:\*\*)\s*(.+)$", checklist, re.M)[0]
            return f"## Status: {status}\n", projected, [path_identity(task), closure]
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


def remove_scratch(root, scratch, expected, ancestors, safety, *, before_remove=None):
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
        if before_remove is not None:
            before_remove()
        if scratch_preflight(root, scratch, safety) != (expected, ancestors):
            raise ValueError("canonical scratch/ancestor changed before traversal")
        safety.remove_tree_at(fd, scratch.name, current.st_dev,
                              allow_repository_markers=True, allow_special_entries=True,
                              expected_identity=expected[:2])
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
    ancestors = [path_identity(path) for path in (root, root / "tmp", scratch.parent)]
    return identity, ancestors


def scratch_candidates(root, tasks):
    """Enumerate only canonical physical task scratch, never its disposable contents."""
    mapping = {(task.parent.name[:5], task.name[:5]): task for task in tasks}
    parent = root / "tmp"
    if not os.path.lexists(parent):
        return
    no_symlink_components(parent, root)
    for epic in sorted(parent.iterdir()):
        if not re.fullmatch(r"E[0-9]{4}", epic.name):
            continue
        try:
            no_symlink_components(epic, root)
            if not epic.is_dir():
                raise ValueError("scratch epic is not a physical directory")
            for entry in sorted(epic.iterdir()):
                if not re.fullmatch(r"T[0-9]{4}", entry.name):
                    continue
                task = mapping.get((epic.name, entry.name))
                try:
                    scratch_preflight(root, entry, None)
                    if task is None:
                        raise ValueError("unknown canonical scratch identity; preserve")
                    yield task, None
                except (OSError, ValueError) as exc:
                    yield None, {"task": None, "state": "skipped", "target": str(entry)[:512],
                                 "reason": "unsafe scratch physical directory: " + str(exc)[:400]}
        except (OSError, ValueError) as exc:
            yield None, {"task": None, "state": "skipped", "target": str(epic)[:512], "reason": str(exc)[:500]}


def inspect(root, now, ledger, app_pid=None, parent_stream=None, *, tasks=None, on_row=None):
    from task_retention_progress import planning, RUN
    rows, records = [], {}
    tasks = list(canonical_tasks(root)) if tasks is None else tasks
    for task, refusal in scratch_candidates(root, tasks):
        if cancelled(app_pid, parent_stream):
            rows.append({"task": None, "state": "cancelled", "reason": "workspace sweep cancelled during inspection"})
            break
        row = refusal or {"task": str(task.relative_to(root)), "state": "skipped"}
        if task is not None:
            try:
                progress = RUN.get()
                if progress:
                    progress.stage("scratch-planning", row["task"])
                with planning():
                    checklist, metadata, revision = read_task(root, task, now, scratch=True)
                    row.update(plan_scratch(checklist, metadata, revision, now))
            except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as exc:
                row["reason"] = str(exc)[:500]
        rows.append(row)
        if on_row:
            on_row(row)
    return rows, records


def apply_candidate(root, root_fd, fd, ledger, row, record, now, app_pid, parent_stream):
    """Shared participant admission + single-flight; fresh closure/target proofs."""
    task = root / row["task"]
    mutation_started = False
    try:
        checklist, metadata, revision = read_task(root, task, now, scratch=True)
        decision = plan_scratch(checklist, metadata, revision, now)
        if decision.get("generation") != row.get("generation") or decision["state"] != "eligible":
            raise ValueError("terminal generation changed before deletion")
        scratch = task_scratch_path(task, root)
        safety = legacy_safety()
        scratch_proof = scratch_preflight(root, scratch, safety) if os.path.lexists(scratch) else None
        if scratch_proof is None:
            row.update(state="retained", reason="task resources already absent")
            return
        def recheck():
            if cancelled(app_pid, parent_stream):
                raise ValueError("workspace sweep cancelled before scratch deletion")
            if read_task(root, task, now, scratch=True) != (checklist, metadata, revision):
                raise ValueError("task lifecycle changed before scratch deletion")
            # Recheck exact identity uniqueness after potentially slow provenance.
            tuple(canonical_tasks(root))
            verify_admission(root, root_fd)
            verify_maintenance(root, fd)
        recheck()
        ledger["reports"] = (ledger["reports"] + [{"at": iso(now), "task": row["task"], "state": "started", "resource": str(scratch)[:512]}])[-REPORT_LIMIT:]
        persist(fd, ledger)
        mutation_started = True
        remove_scratch(root, scratch, *scratch_proof, safety, before_remove=recheck)
        row.update(state="deleted", reason="expired canonical scratch removed independently of activity/content")
    except (OSError, ValueError, RuntimeError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        row.update(state="failed" if mutation_started else "skipped", reason=str(exc)[:500])
    ledger["reports"] = (ledger["reports"] + [{"at": iso(now), **row}])[-REPORT_LIMIT:]
    verify_maintenance(root, fd)
    persist(fd, ledger)


def sweep(root, *, apply=False, now=None, app_pid=None, parent_stream=None, smoke_scope=None):
    root = Path(root).absolute()
    injected_clock = now is not None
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
        with maintenance(root) as fd, ExitStack() as stack:
            # Only the admitted owner writes progress; a skipped contender never does.
            ledger = read_ledger(root)
            automatic = app_pid is not None and smoke_scope is None
            if automatic:
                next_at = ledger.get("automaticSweepNotBefore")
                if next_at is not None:
                    remaining = (instant(next_at) - now).total_seconds()
                    if remaining > 3600:
                        # Clock rollback: start one normal interval, never keep
                        # extending a stale future timestamp on every tick.
                        ledger["automaticSweepNotBefore"] = iso(now + timedelta(hours=1))
                        persist(fd, ledger)
                    if remaining > 0:
                        return {**report(root, [{"task": None, "state": "skipped", "reason": "shared automatic retention cadence; no new sweep admitted"}], now, True), "deferred": True}
                ledger["automaticSweepNotBefore"] = iso(now + timedelta(hours=1))
                persist(fd, ledger)
            from task_retention_progress import Progress
            progress = stack.enter_context(Progress(root, fd, ledger, retention))
            progress.stage("canonical-discovery")
            tasks = list(canonical_tasks(root))
            progress.data["catalogTasks"] = len(tasks)
            import task_retention_scheduled as scheduled

            def apply_row(row):
                progress.planned(row)
                if cancelled(app_pid, parent_stream):
                    row.update(state="cancelled", reason="workspace sweep cancelled before next mutation")
                    progress.data["outcome"] = "cancelled"
                    return
                if row["state"] != "eligible" and not branches.needs_reconciliation(ledger, row):
                    return
                progress.stage(row.get("resource", "scratch") + "-effect", row.get("target", row.get("task")))
                progress.effect(row, started=True)
                try:
                    with admission(root) as root_fd:
                        verify_maintenance(root, fd)
                        if smoke_scope is not None:
                            smoke_scope.revalidate()
                            if not smoke_scope.admits_row(row):
                                row.update(state="skipped", reason="excluded by narrowing-only smoke scope")
                                progress.effect(row)
                                return
                        if row.get("resource") == "origin-branch":
                            branches.apply(root, root_fd, fd, ledger, row, now, retention, budget)
                        elif row.get("resource") in ("worktree", "worktree-registration"):
                            scheduled.apply(root, root_fd, fd, ledger, row, now, SimpleNamespace(**globals(), smoke_scope=smoke_scope), app_pid, parent_stream)
                        else:
                            apply_candidate(root, root_fd, fd, ledger, row, None, now, app_pid, parent_stream)
                except AdmissionBusy as exc:
                    row.update(state="skipped", reason=str(exc))
                progress.effect(row)

            def physical_row(row, records):
                if smoke_scope and not smoke_scope.admits_row(row):
                    return
                ledger.setdefault("worktreeTerminals", {}).update(records)
                scheduled.validate_terminal_records(ledger["worktreeTerminals"])
                persist(fd, ledger)
                apply_row(row)

            # Plan -> fresh effect per candidate, not all resources -> all effects.
            with admission(root):
                rows, records = ([], {}) if smoke_scope else inspect(root, now, ledger, app_pid, parent_stream, tasks=tasks, on_row=apply_row)
                progress.stage("worktree-discovery")
                physical, clocks = scheduled.inspect(root, now, ledger, SimpleNamespace(**globals()), app_pid, parent_stream, tasks=tasks, on_row=physical_row)
                if smoke_scope:
                    physical = [row for row in physical if smoke_scope.admits_row(row)]
                    clocks = {key: record for key, record in clocks.items() if any(
                        record.get("task") == entry["task"] and record.get("target") == entry["target"]
                        for entry in smoke_scope.data["resources"])}
                rows = physical + rows
            if cancelled(app_pid, parent_stream):
                progress.data["outcome"] = "cancelled"
                if not any(row["state"] == "cancelled" for row in rows):
                    rows.append({"task": None, "state": "cancelled", "reason": "workspace sweep cancelled during planning"})
                return report(root, rows, now, True)
            # Missing/reopened identities retain bounded tombstones. Discarding
            # them could resurrect an expired clock after a task is restored.
            ledger["tasks"].update(records)
            ledger.setdefault("worktreeTerminals", {}).update(clocks)
            scheduled.validate_terminal_records(ledger["worktreeTerminals"])
            if len(ledger["tasks"]) > 100000:
                raise ValueError("retention ledger exceeds safety bound; preserve resources")
            # Maintenance serializes bookkeeping/effects; long-lived shared
            # participants are not scratch expiry permission or vetoes. Receipt
            # retirement is not a prerequisite (nor an effect) of this sweep.
            with admission(root):
                verify_maintenance(root, fd)
                persist(fd, ledger)
            bookkeeping_admitted = True
            remote_seen = False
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

            progress.stage("origin-planning")
            for row in origin_rows():
                apply_row(row)
            result = report(root, rows, now, True)
            progress.data["resourceResults"] = {
                kind: {state: sum(row.get("resource", "scratch") == kind and row["state"] == state for row in rows)
                       for state in result["counts"]}
                for kind in ("scratch", "worktree", "worktree-registration", "origin-branch")}
            progress.data["outcome"] = ("cancelled" if cancelled(app_pid, parent_stream) else
                                        "failed" if result["counts"]["failed"] else "complete")
            try:
                with admission(root):
                    verify_maintenance(root, fd)
                    if bookkeeping_admitted or remote_seen:
                        ledger["lastSweep"] = result
                        if automatic:
                            completed = now if injected_clock else datetime.now(timezone.utc)
                            ledger["automaticSweepNotBefore"] = iso(completed + timedelta(hours=1))
                        persist(fd, ledger)
            except AdmissionBusy:
                pass  # Operation journals are durable; return the full summary.
            return result
    except AdmissionBusy as exc:
        return {**report(root, [{"task": None, "state": "skipped", "reason": str(exc)}], now, apply), "deferred": True}


def report(root, rows, now, applied):
    states = ("deleted", "skipped", "failed", "cancelled", "eligible", "retained", "nonterminal")
    # Eligibility and diagnostic failures do not accelerate the hourly owner.
    next_seconds = 3600
    return {"schemaVersion": 1, "workspace": str(root), "at": iso(now), "applied": applied,
            "nextSweepSeconds": next_seconds,
            "counts": {state: sum(row["state"] == state for row in rows) for state in states},
            "items": rows[-REPORT_LIMIT:], "omitted": max(0, len(rows) - REPORT_LIMIT),
            "eligibility": "scratch seven-day age; physical worktree six-hour latest terminal age; origin branch seven-day committer tip age; fresh safety checks on apply"}
