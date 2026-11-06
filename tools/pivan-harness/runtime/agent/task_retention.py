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
import time
import uuid

from task_resource_fence import (AdmissionBusy, admission, maintenance, state_directory,
                                 revisions, verify_admission, verify_maintenance, DIRECTORY_FLAGS)
from task_retention_policy import plan_scratch, iso, instant, terminal_generation
from task_retention_provenance import snapshot, terminal_transition
from task_scratch import EPIC_ID, TASK_ID, no_symlink_components, path_identity, task_scratch_path, task_workspace

import task_retention_identity as identities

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
            no_symlink_components(task, root)
            if not task.is_dir():
                continue
            # Missing/malformed current checklist is a candidate-local refusal,
            # not permission and not a reason to omit its competing claims.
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
    from task_completion import read_regular
    raw = read_regular(task / "checklist.md")
    if raw is None:
        raise ValueError("missing canonical checklist; preserve")
    checklist = raw.decode("utf-8")
    if scheduled or scratch:
        # Observe once per sweep. Board schema and Git history are not scheduled
        # retention authority; physical/origin association is observed separately.
        return checklist, None, [identities.current(task)]
    path = task / "kanban.json"
    no_symlink_components(path, root)
    metadata = json.loads(path.read_text()) if path.exists() else None
    if metadata is not None:
        if not isinstance(metadata, dict):
            raise ValueError("malformed lifecycle metadata")
        if not scratch:
            kanban_validator().validate(metadata, profile="active")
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


def invalidate_scratch_measurement(root, scratch, expected, safety):
    """Dirty the existing root stamp before effects, under the task EX lease.

    Storage samples observe that lease only at start/commit. This metadata hint
    survives partial mutation/lost replies and old cache slots without a journal,
    report replay, byte subtraction or an end-of-sweep notification.
    """
    current, _ = scratch_preflight(root, scratch, safety)
    if not identities.same(current, expected):
        raise ValueError("scratch measurement root replaced before effect")
    fd = os.open(scratch, DIRECTORY_FLAGS)
    try:
        if not identities.descriptor_matches(expected, fd):
            raise ValueError("scratch measurement root changed before effect")
        info = os.fstat(fd)
        if (info.st_uid != os.geteuid() or getattr(info, "st_flags", 0)
                or info.st_mode & (stat.S_ISUID | stat.S_ISGID | stat.S_ISVTX)
                or safety.directory_has_acl(fd)):
            raise ValueError("protected/foreign scratch measurement root; preserve")
        # Advance even on clock rollback/coarse clocks. Never relax permissions.
        os.utime(fd, ns=(info.st_atime_ns, max(time.time_ns(), info.st_mtime_ns + 1)))
        os.fsync(fd)
    finally:
        os.close(fd)


def remove_scratch(root, scratch, expected, ancestors, safety, *, before_remove=None, entry=None,
                   measurement_root=None):
    descriptors = []
    try:
        fd = os.open(root, DIRECTORY_FLAGS)
        descriptors.append(fd)
        for part in scratch.relative_to(root).parts[:-1]:
            fd = os.open(part, DIRECTORY_FLAGS, dir_fd=fd)
            descriptors.append(fd)
        for descriptor, expected_ancestor in zip(descriptors, ancestors):
            if not identities.descriptor_matches(expected_ancestor, descriptor):
                raise ValueError("scratch ancestor changed before deletion")
        current = os.stat(scratch.name, dir_fd=fd, follow_symlinks=False)
        if current.st_ino != expected[1] or not identities.matches(expected, scratch):
            raise ValueError("scratch identity changed before deletion")
        if before_remove is not None:
            before_remove()
        actual, actual_ancestors = scratch_preflight(root, scratch, safety)
        if (not identities.same(actual, expected) or len(ancestors) != len(actual_ancestors)
                or any(not identities.same(old, new) for old, new in zip(ancestors, actual_ancestors))):
            raise ValueError("canonical scratch/ancestor changed before traversal")
        if entry is not None:
            name, identity = entry
            if name in ("", ".", "..", "disposable") or "/" in name:
                raise ValueError("invalid independent scratch entry; preserve")
            fd = os.open(scratch.name, DIRECTORY_FLAGS, dir_fd=fd)
            descriptors.append(fd)
            if not identities.descriptor_matches(expected, fd):
                raise ValueError("scratch root changed before entry deletion")
            info = os.stat(name, dir_fd=fd, follow_symlinks=False)
            if list(path_identity(scratch / name)) != identity:
                raise ValueError("scratch entry changed before deletion")
            safety.prepare_scheduled_directory(fd, os.fstat(fd))
            target, target_identity = name, [info.st_dev, info.st_ino]
        else:
            target, target_identity = scratch.name, [current.st_dev, current.st_ino]
        if measurement_root is not None:
            if scratch == measurement_root:
                measurement_identity = expected
            elif scratch == measurement_root / "disposable":
                measurement_identity = ancestors[len(measurement_root.relative_to(root).parts)]
            else:
                raise ValueError("scratch measurement root outside admitted effect")
            invalidate_scratch_measurement(root, measurement_root, measurement_identity, safety)
        safety.remove_tree_at(fd, target, current.st_dev,
                              allow_repository_markers=True, allow_special_entries=True,
                              expected_identity=target_identity,
                              prepare_readonly_directories=True)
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
    parents = [root]
    for part in scratch.relative_to(root).parts[:-1]:
        parents.append(parents[-1] / part)
    for path in parents:
        if path_identity(path)[0] != identity[0]:
            raise ValueError("scratch ancestor mount/device boundary")
    return identities.current(scratch), [identities.current(path) for path in parents]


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


def inspect(root, now, ledger, app_pid=None, parent_stream=None, *, tasks=None, on_row=None, policy=None):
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
                    checklist, metadata, revision = (tasks.state(root, task, now) if hasattr(tasks, "state")
                                                     else read_task(root, task, now, scratch=True))
                    row.update(plan_scratch(checklist, metadata, revision, now, policy=policy))
            except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as exc:
                row["reason"] = str(exc)[:500]
        pending = [row]
        if task is not None and row["state"] in ("eligible", "retained", "nonterminal"):
            scratch = task_scratch_path(task, root)
            target = scratch / "disposable"
            if os.path.lexists(target):
                category_row = {"task": row["task"], "category": "disposable", "target": str(target), "state": "skipped"}
                registered = True
                try:
                    from task_scratch_categories import verify, read_receipt, receipt_name
                    from task_resource_fence import state_directory
                    # Missing registration means default data, not name-based classification.
                    try:
                        with state_directory(root) as category_fd:
                            read_receipt(category_fd, receipt_name(task, "disposable"))
                    except FileNotFoundError:
                        registered = False
                    else:
                        registered = True
                    with planning():
                        category_row["categoryProof"] = verify(task, "disposable", root)
                        category_row.update(plan_scratch(checklist, metadata, revision, now, category="disposable", policy=policy))
                    if row["state"] == "eligible" and category_row["state"] != "eligible":
                        # Preserve the root/category inode and external registration. Only
                        # pinned immediate siblings inherit the due default/evidence clock.
                        from itertools import islice
                        names = sorted(islice(scratch.iterdir(), 4097))
                        if len(names) > 4096:
                            raise ValueError("independent scratch entry inventory bound exhausted")
                        for child in names:
                            if child.name != "disposable":
                                pending.append({**row, "target": str(child), "siblingName": child.name,
                                                "siblingIdentity": list(path_identity(child)),
                                                "preservedCategoryProof": category_row["categoryProof"]})
                        row.update(state="retained", reason="default period elapsed; preserving unexpired registered disposable category and root")
                    if row["state"] != "eligible":
                        pending.append(category_row)
                except (OSError, ValueError, TypeError, KeyError) as exc:
                    category_row["reason"] = "unclassified disposable preserved: " + str(exc)[:400]
                    if row["state"] == "eligible" and registered:
                        row.update(state="skipped", reason="ambiguous disposable allocation; preserve root: " + str(exc)[:350])
                        pending = [row]
                    if row["state"] != "eligible":
                        pending.append(category_row)
        for planned in pending:
            rows.append(planned)
            if on_row:
                on_row(planned)
    return rows, records


def apply_candidate(root, root_fd, fd, ledger, row, record, now, app_pid, parent_stream):
    """Observed disposable eligibility; pin only the concrete effect target."""
    task = root / row["task"]
    mutation_started = False
    transaction = ExitStack()
    try:
        from task_scratch_categories import scratch_lease
        # Maintenance single-flight is not allocation exclusion. Pin this exact
        # task/root transaction before fresh proof; never wait on active setup.
        transaction.enter_context(scratch_lease(task, root, operation="cleanup", wait=False))
        scratch = task_scratch_path(task, root)
        category = row.get("category")
        preserved = row.get("preservedCategoryProof")
        entry = None
        if preserved is not None:
            from task_scratch_categories import verify
            if verify(task, "disposable", root) != preserved:
                raise ValueError("preserved disposable allocation changed; retain siblings")
            entry = (row["siblingName"], row["siblingIdentity"])
        if category is not None:
            if category != "disposable":
                raise ValueError("unsupported scratch effect category")
            from task_scratch_categories import verify
            proof = verify(task, category, root)
            if proof != row.get("categoryProof"):
                raise ValueError("category allocation changed since observation; preserve")
            scratch = scratch / category
        safety = legacy_safety()
        scratch_proof = scratch_preflight(root, scratch, safety) if os.path.lexists(scratch) else None
        if scratch_proof is None:
            row.update(state="retained", reason="task resources already absent")
            return
        if category and not identities.same(scratch_proof[0], proof["identities"]["target"]):
            raise ValueError("category target changed before effect")
        def recheck():
            if cancelled(app_pid, parent_stream):
                raise ValueError("workspace sweep cancelled before scratch deletion")
            verify_admission(root, root_fd)
            verify_maintenance(root, fd)
            if category and verify(task, category, root) != proof:
                raise ValueError("category allocation changed before deletion")
            if preserved is not None and verify(task, "disposable", root) != preserved:
                raise ValueError("preserved disposable allocation changed before sibling deletion")
        recheck()
        ledger["reports"] = (ledger["reports"] + [{"at": iso(now), "task": row["task"], "state": "started", "resource": str(scratch)[:512]}])[-REPORT_LIMIT:]
        persist(fd, ledger)
        mutation_started = True
        remove_scratch(root, scratch, *scratch_proof, safety, before_remove=recheck, entry=entry,
                       measurement_root=task_scratch_path(task, root))
        row.update(state="deleted", reason="expired canonical " + ("disposable category" if category else "scratch entry" if entry else "scratch") + " removed independently of activity/content")
    except (OSError, ValueError, RuntimeError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        row.update(state="failed" if mutation_started else "skipped", reason=str(exc)[:500])
    finally:
        transaction.close()
    ledger["reports"] = (ledger["reports"] + [{"at": iso(now), **row}])[-REPORT_LIMIT:]
    verify_maintenance(root, fd)
    persist(fd, ledger)


def sweep(root, *, apply=False, now=None, app_pid=None, parent_stream=None, smoke_scope=None, policy=None):
    from task_cleanup_configuration import Policy, load
    # Configuration is resolved exactly once, before planning/effects, never a
    # mutable global or a fallback after a malformed/unreadable saved policy.
    policy = load() if policy is None else policy
    if not isinstance(policy, Policy):
        raise ValueError("Validated cleanup policy snapshot required")
    root = Path(root).absolute()
    now = now or datetime.now(timezone.utc)
    import task_retention_branches as branches
    retention = SimpleNamespace(**globals(), policy=policy)
    budget = branches.Budget(retention, app_pid, parent_stream)
    budget.smoke_scope = smoke_scope
    if smoke_scope is not None:
        smoke_scope.revalidate()
    try:
        if not apply:
            with admission(root):
                ledger = read_ledger(root)
                from task_retention_worktrees import PlanningClaims
                tasks = PlanningClaims(root, canonical_tasks(root), reader=read_task)
                retention.claims = budget.claims = tasks
                rows, _ = ([], {}) if smoke_scope else inspect(root, now, ledger, tasks=tasks, policy=policy)
                import task_retention_scheduled as scheduled
                physical, _ = scheduled.inspect(root, now, ledger, retention, tasks=tasks)
                remote = branches.inspect(root, now, ledger, retention, budget)
                selected = physical + rows + remote
                return report(root, [row for row in selected if smoke_scope is None or smoke_scope.admits_row(row)], now, False, policy)
        with maintenance(root) as fd, ExitStack() as stack:
            # Only the admitted owner writes progress; a skipped contender never does.
            ledger = read_ledger(root)
            from task_retention_progress import Progress
            progress = stack.enter_context(Progress(root, fd, ledger, retention))
            progress.stage("canonical-discovery")
            from task_retention_worktrees import PlanningClaims
            tasks = PlanningClaims(root, canonical_tasks(root), reader=read_task)
            retention.claims = budget.claims = tasks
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
                            scheduled.apply(root, root_fd, fd, ledger, row, now, SimpleNamespace(**vars(retention), smoke_scope=smoke_scope), app_pid, parent_stream)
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
                rows, records = ([], {}) if smoke_scope else inspect(root, now, ledger, app_pid, parent_stream, tasks=tasks, on_row=apply_row, policy=policy)
                progress.stage("worktree-discovery")
                physical, clocks = scheduled.inspect(root, now, ledger, retention, app_pid, parent_stream, tasks=tasks, on_row=physical_row)
                # Scope narrows effects/reports, never the independent physical
                # uncertainty feeding origin safety (including missing receipts).
                physical_observations = physical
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
                return report(root, rows, now, True, policy)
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
                            uncertain = any((item.get("target") == target
                                             or (item.get("resource") == "worktree-registration" and item.get("task") == row.get("task")))
                                            and item.get("resource") in ("worktree", "worktree-registration")
                                            and item["state"] in ("failed", "skipped") for item in physical_observations)
                            if pending or uncertain:
                                row.update(state="skipped", reason="associated worktree/registration uncertainty; preserve origin")
                        rows.append(row)
                        yield row

            progress.stage("origin-planning")
            for row in origin_rows():
                apply_row(row)
            result = report(root, rows, now, True, policy)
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
                        persist(fd, ledger)
            except AdmissionBusy:
                pass  # Operation journals are durable; return the full summary.
            return result
    except AdmissionBusy as exc:
        return {**report(root, [{"task": None, "state": "skipped", "reason": str(exc)}], now, apply, policy), "deferred": True}


def report(root, rows, now, applied, policy=None):
    states = ("deleted", "skipped", "failed", "cancelled", "eligible", "retained", "nonterminal")
    # Eligibility and diagnostic failures do not accelerate the hourly owner.
    next_seconds = 3600
    return {"schemaVersion": 1, "workspace": str(root), "at": iso(now), "applied": applied,
            "nextSweepSeconds": next_seconds,
            "effectivePolicy": policy.as_dict() if policy is not None else None,
            "counts": {state: sum(row["state"] == state for row in rows) for state in states},
            "items": rows[-REPORT_LIMIT:], "omitted": max(0, len(rows) - REPORT_LIMIT),
            "eligibility": "current canonical status/Closed at plus captured effectivePolicy periods; independent scratch categories; concrete target safeguards on apply"}
