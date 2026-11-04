"""Scheduler-only physical worktree retention, independent of scratch expiration.

Candidates are discovered from bounded physical inventory and exact receipt task identity.
A planned row is a hint; fresh inode/lifecycle/ownership proofs gate every Git effect.
Maintenance serializes effects; participant activity does not veto physical disposal.
"""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
import time

from task_retention_policy import plan_worktree, validate_legacy_worktree_clock, iso
from task_resource_fence import verify_admission, verify_maintenance
import task_retention_worktrees as worktrees
import task_retention_identity as identities


def physical_identity(resource, proof):
    # Bind terminal grace to the exact resource; never borrow a legacy age clock.
    value = [str(resource["path"]), identities.normalized(proof["identity"]) if proof["identity"] is not None else None,
             identities.normalized(proof["registration"]), identities.key_owner(proof["owner"])]
    if resource.get("registrationOnly"):
        entry = proof["entries"].get(worktrees.NAME)
        value.extend([proof["mode"], [[path, identities.normalized(value)] for path, value in proof["ancestors"]],
                      [identities.normalized(entry[0]), entry[1]] if entry else None])
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def associated(root, task, metadata, ledger, *, discovery_inventory=None, cancelled=lambda: False):
    """Compatibility entry; metadata cannot reconstruct or hide a physical target."""
    from task_retention_discovery import Inventory
    from task_retention import canonical_tasks
    from task_retention_progress import planning
    if isinstance(discovery_inventory, Inventory):
        inventory = discovery_inventory
    else:
        with planning():
            inventory = Inventory(root, canonical_tasks(root), ledger, cancelled=cancelled)
    return inventory.associated(task), inventory.failures


def inspect(root, now, ledger, retention, app_pid=None, parent_stream=None, *, tasks=None, on_row=None):
    from task_retention_progress import planning, RUN, PLANNING_SECONDS
    rows, records = [], {}
    tasks = list(retention.canonical_tasks(root)) if tasks is None else tasks
    claims = tasks if isinstance(tasks, worktrees.PlanningClaims) else worktrees.PlanningClaims(root, tasks, reader=retention.read_task)
    retention.worktree_plans = {}
    progress = RUN.get()
    if progress:
        progress.data["catalogTasks"] = len(tasks)
        progress.stage("worktree-inventory")
    from task_retention_discovery import Inventory
    with planning(time.monotonic() + PLANNING_SECONDS):
        inventory = Inventory(root, tasks, ledger, cancelled=lambda: retention.cancelled(app_pid, parent_stream))
    rows.extend(inventory.failures)
    for task in tasks:
        if retention.cancelled(app_pid, parent_stream):
            break
        key = str(task.relative_to(root))
        deadline = time.monotonic() + PLANNING_SECONDS
        try:
            resources = inventory.associated(task)
            if not resources:
                continue
            progress = RUN.get()
            if progress:
                progress.stage("worktree-planning", key)
            with planning(deadline):
                checklist, metadata, revision = claims.state(root, task, now)
            proofs = []
            for resource in resources:
                try:
                    with planning(deadline):
                        proofs.append(worktrees.inspect(root, task, resource, claims, scheduled=True))
                except (OSError, ValueError, RuntimeError, KeyError, TypeError, subprocess.SubprocessError) as exc:
                    proofs.append(None)
                    rows.append({"task": key, "resource": "worktree-registration" if resource.get("registrationOnly") else "worktree", "target": str(resource["path"]),
                                 "state": "skipped", "reason": str(exc)[:500]})
            for resource, proof in zip(resources, proofs):
                if proof is None:
                    continue
                # Discovery + residual inspection validated the exact original
                # effect. Keep its legacy key/lineage; never rekey uncertain work.
                identity = resource.get("journalKey") or physical_identity(resource, proof)
                try:
                    previous = records.get(identity, ledger.get("worktreeTerminals", {}).get(identity))
                    decision, record = plan_worktree(checklist, metadata, revision, previous, now, policy=getattr(retention, "policy", None))
                    record.update(task=key, target=str(resource["path"]))
                    if previous and previous.get("removalProof"):
                        record["removalProof"] = previous["removalProof"]
                    records[identity] = record
                    row = {"task": key, "resource": "worktree-registration" if resource.get("registrationOnly") else "worktree", "target": str(resource["path"]),
                           "physicalIdentity": identity, **decision}
                    rows.append(row)
                    retention.worktree_plans[identity] = (resource, proof, claims)
                    if on_row:
                        # Persist compatible records/journals, not another age authority.
                        on_row(row, records)
                except (ValueError, KeyError, TypeError) as exc:
                    rows.append({"task": key, "resource": "worktree-registration" if resource.get("registrationOnly") else "worktree", "target": str(resource["path"]),
                                 "state": "skipped", "reason": str(exc)[:500]})
        except (OSError, ValueError, RuntimeError, TypeError, KeyError, subprocess.SubprocessError) as exc:
            # Preserve compatible old records/journals; none supplies age permission.
            rows.append({"task": key, "resource": "worktree", "state": "skipped", "reason": str(exc)[:500]})
    return rows, records


def apply(root, root_fd, fd, ledger, row, now, retention, app_pid, parent_stream):
    task = root / row["task"]
    started = False
    try:
        identity = row["physicalIdentity"]
        resource, proof, claims = retention.worktree_plans[identity]
        if str(resource["path"]) != row["target"]:
            raise ValueError("physical worktree target binding changed")

        def before_remove():
            scope = getattr(retention, "smoke_scope", None)
            if scope is not None:
                scope.revalidate()
                if not scope.admits_row(row) or not scope.admits_repo(task, resource["metadata"]):
                    raise ValueError("worktree effect excluded by narrowing-only smoke scope")
            if retention.cancelled(app_pid, parent_stream):
                raise ValueError("workspace sweep cancelled before worktree disposal")
            verify_admission(root, root_fd)
            verify_maintenance(root, fd)

        before_remove()
        # Per-identity retry proof cannot be evicted by the bounded report history.
        ledger["worktreeTerminals"][identity]["removalProof"] = proof
        ledger["reports"] = (ledger["reports"] + [{"at": iso(now), **row, "state": "started"}])[-retention.REPORT_LIMIT:]
        retention.persist(fd, ledger)
        started = True
        if resource.get("registrationOnly"):
            import task_retention_orphans as orphans
            admin_present = os.path.lexists(resource["admin"])
            orphans.remove(root, task, resource, proof, claims, fd,
                           lambda: retention.persist(fd, ledger), before_remove)
            if admin_present:
                row.update(state="deleted", removedRegistrationCount=1, removedRegistrations=[proof["admin"]])
            else:
                row.update(state="retained", reason="previous registration effect reconciled; already absent")
        else:
            worktrees.remove(root, task, resource, proof, claims,
                             scheduled=True, before_remove=before_remove)
            row.update(state="deleted", removedWorktreeCount=1, removedWorktrees=[row["target"]])
        ledger["worktreeTerminals"][identity].pop("removalProof", None)
    except (OSError, ValueError, RuntimeError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        row.update(state="failed" if started else "skipped", reason=str(exc)[:500])
    finally:
        ledger["reports"] = (ledger["reports"] + [{"at": iso(now), **row}])[-retention.REPORT_LIMIT:]
        verify_maintenance(root, fd)
        retention.persist(fd, ledger)


def validate_terminal_records(records):
    from task_retention import validate_generation_records
    validate_generation_records(records)
    for key, record in records.items():
        if not isinstance(key, str) or len(key) != 64 or any(ch not in "0123456789abcdef" for ch in key):
            raise ValueError("invalid terminal worktree identity")
        if not isinstance(record.get("task"), str) or not isinstance(record.get("target"), str):
            raise ValueError("invalid terminal worktree association")
        proof = record.get("removalProof")
        if isinstance(proof, dict) and proof.get("mode") is not None:
            import task_retention_orphans as orphans
            orphans.validate_proof(proof)


def validate_records(records):
    if not isinstance(records, dict) or len(records) > 100000:
        raise ValueError("invalid/bounded physical worktree ledger")
    for key, record in records.items():
        if not isinstance(key, str) or len(key) != 64 or any(ch not in "0123456789abcdef" for ch in key):
            raise ValueError("invalid physical worktree identity")
        if not isinstance(record, dict):
            raise ValueError("invalid physical worktree clock")
        try:
            validate_legacy_worktree_clock(record)
        except (ValueError, TypeError, KeyError) as exc:
            raise ValueError("corrupt physical worktree ledger; preserve resources") from exc
