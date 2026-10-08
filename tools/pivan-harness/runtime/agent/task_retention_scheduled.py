"""Scheduler-only physical worktree retention, independent of scratch expiration.

Candidates are discovered from canonical task metadata, never caller deletion paths.
A planned row is a hint; fresh exclusive admission and proofs gate every Git effect.
"""
from __future__ import annotations

from functools import lru_cache
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys

from task_retention_policy import plan_worktree, terminal_generation, iso, instant
from task_resource_fence import verify_admission, verify_maintenance
from task_scratch import task_scratch_path
import task_retention_worktrees as worktrees


@lru_cache(maxsize=1)
def remote_ci():
    spec = importlib.util.spec_from_file_location("scheduled_retention_remote_ci", Path(__file__).with_name("rh-kanban-remote-ci.py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def physical_identity(resource, proof):
    # A recreated registration/directory starts its own clock. Lifecycle changes
    # and content/HEAD changes do not reset a physical worktree's age.
    value = [str(resource["path"]), proof["identity"], proof["registration"], proof["owner"]]
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def protected(task):
    # Retained worker labels and red/pending CI are not current resource claims.
    # Real task/Git locks, exclusive admission and participant/file probes remain.
    if os.path.lexists(task / ".lock"):
        return "execution lock present"
    return None


def ci_satisfied(task, metadata, resources, proofs):
    try:
        return bool(resources and all(proofs) and all(remote_ci().worktree_ci_satisfied(task / "kanban.json", metadata or {}, resource, proof["head"])
                                      for resource, proof in zip(resources, proofs)))
    except (OSError, ValueError, RuntimeError, KeyError, TypeError, subprocess.SubprocessError):
        return False  # unavailable/ambiguous CI cannot take the normal path


def inspect(root, now, ledger, retention, app_pid=None, parent_stream=None):
    rows, records = [], {}
    tasks = list(retention.canonical_tasks(root))
    provenance = retention.snapshot(root, tasks)
    for task in tasks:
        if retention.cancelled(app_pid, parent_stream):
            break
        key = str(task.relative_to(root))
        try:
            checklist, metadata, revision = retention.read_task(root, task, now, provenance)
            terminal = terminal_generation(checklist, metadata, revision) is not None
            resources = worktrees.associated(root, task, metadata, task_scratch_path(task, root))
            if len(resources) > 64:
                raise ValueError("task worktree set exceeds bounded retention scope")
            proofs = []
            for resource in resources:
                try:
                    proofs.append(worktrees.inspect(root, task, resource, tasks, scheduled=True))
                except (OSError, ValueError, RuntimeError, KeyError, TypeError, subprocess.SubprocessError) as exc:
                    proofs.append(None)
                    rows.append({"task": key, "resource": "worktree", "target": str(resource["path"]),
                                 "state": "skipped", "reason": str(exc)[:500]})
            ci = all(proofs) and ci_satisfied(task, metadata, resources, proofs)
            for resource, proof in zip(resources, proofs):
                if proof is None:
                    continue
                identity = physical_identity(resource, proof)
                try:
                    decision, record = plan_worktree(terminal, proof["owner"].get("createdAt"),
                        ledger.get("worktrees", {}).get(identity), now, ci)
                    record["target"] = str(resource["path"])
                    records[identity] = record
                    row = {"task": key, "resource": "worktree", "target": str(resource["path"]),
                           "physicalIdentity": identity, **decision}
                    if protected(task):
                        row.update(state="skipped", reason=protected(task))
                    rows.append(row)
                except (ValueError, KeyError, TypeError) as exc:
                    rows.append({"task": key, "resource": "worktree", "target": str(resource["path"]),
                                 "state": "skipped", "reason": str(exc)[:500]})
        except (OSError, ValueError, RuntimeError, TypeError, KeyError, subprocess.SubprocessError) as exc:
            # Scratch owner also reports task-level gaps. No clock is erased or
            # reset by an unreadable interval in physical-worktree bookkeeping.
            rows.append({"task": key, "resource": "worktree", "state": "skipped", "reason": str(exc)[:500]})
    return rows, records


def apply(root, root_fd, fd, ledger, row, now, retention, app_pid, parent_stream):
    task = root / row["task"]
    started = False
    try:
        checklist, metadata, revision = retention.read_task(root, task, now)
        if terminal_generation(checklist, metadata, revision) is None or protected(task):
            raise ValueError(protected(task) or "task reopened before disposal")
        resources = worktrees.associated(root, task, metadata, task_scratch_path(task, root))
        proofs = []
        for item in resources:
            try:
                proofs.append(worktrees.inspect(root, task, item, retention.canonical_tasks(root), scheduled=True))
            except (OSError, ValueError, RuntimeError, KeyError, TypeError, subprocess.SubprocessError):
                proofs.append(None)
        matches = [(item, proof) for item, proof in zip(resources, proofs) if str(item["path"]) == row["target"]]
        if not matches:
            if not os.path.lexists(row["target"]):
                row.update(state="retained", reason="physical worktree already absent")
                return
            raise ValueError("worktree association changed before disposal")
        if len(matches) != 1:
            raise ValueError("ambiguous worktree target")
        resource, proof = matches[0]
        if proof is None:
            raise ValueError("selected worktree safety proof unavailable")
        identity = physical_identity(resource, proof)
        if identity != row["physicalIdentity"]:
            raise ValueError("physical worktree identity changed before disposal")
        decision, _ = plan_worktree(True, proof["owner"].get("createdAt"), ledger["worktrees"][identity], now,
                                   ci_satisfied(task, metadata, resources, proofs))
        if decision["state"] != "eligible":
            raise ValueError("worktree CI/age eligibility changed before disposal")
        row["reason"] = decision["reason"]

        def before_remove():
            if retention.cancelled(app_pid, parent_stream):
                raise ValueError("workspace sweep cancelled before worktree disposal")
            if retention.read_task(root, task, now) != (checklist, metadata, revision) or protected(task):
                raise ValueError("task/admission generation changed before worktree disposal")
            reason = retention.worktree_live_use(root, task, [task_scratch_path(task, root), resource["path"]], app_pid)
            if reason:
                raise ValueError(reason)
            verify_admission(root, root_fd)
            verify_maintenance(root, fd)

        before_remove()
        ledger["reports"] = (ledger["reports"] + [{"at": iso(now), **row, "state": "started"}])[-retention.REPORT_LIMIT:]
        retention.persist(fd, ledger)
        started = True
        worktrees.remove(root, task, resource, proof, retention.canonical_tasks(root),
                         scheduled=True, before_remove=before_remove)
        row.update(state="deleted", removedWorktreeCount=1, removedWorktrees=[row["target"]])
    except (OSError, ValueError, RuntimeError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        row.update(state="failed" if started else "skipped", reason=str(exc)[:500])
    finally:
        ledger["reports"] = (ledger["reports"] + [{"at": iso(now), **row}])[-retention.REPORT_LIMIT:]
        verify_maintenance(root, fd)
        retention.persist(fd, ledger)


def validate_records(records):
    if not isinstance(records, dict) or len(records) > 100000:
        raise ValueError("invalid/bounded physical worktree ledger")
    for key, record in records.items():
        if not isinstance(key, str) or len(key) != 64 or any(ch not in "0123456789abcdef" for ch in key):
            raise ValueError("invalid physical worktree identity")
        if not isinstance(record, dict):
            raise ValueError("invalid physical worktree clock")
        try:
            plan_worktree(False, record.get("createdAt"), record, instant(record["lastObservedAt"]), False)
        except (ValueError, TypeError, KeyError) as exc:
            raise ValueError("corrupt physical worktree ledger; preserve resources") from exc
