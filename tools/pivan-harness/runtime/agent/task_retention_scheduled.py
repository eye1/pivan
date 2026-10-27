"""Scheduler-only physical worktree retention, independent of scratch expiration.

Candidates are discovered from canonical task metadata, never caller deletion paths.
A planned row is a hint; fresh inode/lifecycle/ownership proofs gate every Git effect.
Maintenance serializes effects; participant activity does not veto physical disposal.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import subprocess
import time

from task_retention_policy import plan_worktree, validate_legacy_worktree_clock, terminal_generation, iso, instant
from task_resource_fence import verify_admission, verify_maintenance
from task_scratch import task_scratch_path
import task_retention_worktrees as worktrees


def physical_identity(resource, proof):
    # Bind terminal grace to the exact resource; never borrow a legacy age clock.
    value = [str(resource["path"]), proof["identity"], proof["registration"], proof["owner"]]
    if resource.get("registrationOnly"):
        value.extend([proof["mode"], proof["ancestors"], proof["entries"].get(worktrees.NAME)])
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def invalidate_task(records, ledger, key, now):
    # An unreadable/proof-uncertain interval cannot resurrect old permission.
    for identity, previous in ledger.get("worktreeTerminals", {}).items():
        if previous["task"] == key and instant(previous["lastObservedAt"]) <= now:
            records[identity] = {"task": key, "target": previous["target"],
                "generation": None, "terminalAt": None, "notTerminalSince": iso(now),
                "firstObservedAt": iso(now), "lastObservedAt": iso(now),
                **({"removalProof": previous["removalProof"]} if previous.get("removalProof") else {})}


def associated(root, task, metadata, ledger, *, discovery_inventory=None):
    """Independent repository candidates; a broken target cannot poison siblings."""
    resources, failures = [], []
    repositories = (metadata or {}).get("repositories", [])
    if len(repositories) > 64:
        raise ValueError("task worktree set exceeds bounded retention scope")
    for repo in repositories:
        target = None
        try:
            from worktree_paths import worktree_path
            from repository_paths import repository_path
            if any(not isinstance(repo.get(field), str) or not repo[field]
                   for field in ("name", "featureBranch")):
                raise ValueError("incomplete physical worktree association; preserve")
            target = worktree_path(repo["name"], repo["featureBranch"])
            previous = next((item for item in ledger.get("worktreeTerminals", {}).values()
                             if item.get("task") == str(task.relative_to(root))
                             and item.get("target") == str(target)
                             and item.get("removalProof")), None)
            if previous and previous["removalProof"].get("mode") == "orphan-registration-v1":
                from repository_paths import repository_path
                proof = previous["removalProof"]
                primary = root if proof["common"][0] == worktrees.git_path(root, "rev-parse", "--path-format=absolute", "--git-common-dir") else repository_path(repo["name"])
                resource = {"path": target, "primary": primary, "branch": repo["featureBranch"],
                            "base": repo["baseBranch"], "metadata": repo, "admin": Path(proof["admin"]),
                            "registrationOnly": True, "workspace": root, "residualProof": proof}
                resources.append(resource)
            elif previous:
                proof = previous["removalProof"]
                workspace_common = worktrees.git_path(root, "rev-parse", "--path-format=absolute", "--git-common-dir")
                primary = root if proof["common"][0] == workspace_common else repository_path(repo["name"])
                common = Path(worktrees.git_path(primary, "rev-parse", "--path-format=absolute", "--git-common-dir"))
                admin = Path(proof["admin"])
                if admin.parent != common / "worktrees":
                    raise ValueError("scheduled residual registration outside owning repository")
                from task_scratch import no_symlink_components
                no_symlink_components(admin, common)
                if not os.path.lexists(target) and not os.path.lexists(admin):
                    continue  # No destructive retry needed; both effects already absent.
                resource = {"path": target, "primary": primary, "branch": repo["featureBranch"],
                            "base": repo["baseBranch"], "metadata": repo, "residualProof": proof}
                # Recovery is a fresh exact-target proof, not permission from a journal.
                worktrees.inspect(root, task, resource, scheduled=True)
                resources.append(resource)
            else:
                present = worktrees.associated(root, task, {"repositories": [repo]},
                                              task_scratch_path(task, root), scheduled=True)
                resources.extend(present)
                if not present:
                    import task_retention_orphans as orphans
                    resources.extend(orphans.discover(root, task, repo, discovery_inventory))
        except (OSError, ValueError, RuntimeError, KeyError, TypeError, subprocess.SubprocessError) as exc:
            failures.append({"task": str(task.relative_to(root)), "resource": "worktree",
                             **({"target": str(target)} if target is not None else {}),
                             "state": "skipped", "reason": str(exc)[:500]})
    return resources, failures


def inspect(root, now, ledger, retention, app_pid=None, parent_stream=None, *, tasks=None, on_row=None):
    from task_retention_progress import planning, RUN, PLANNING_SECONDS
    rows, records = [], {}
    tasks = list(retention.canonical_tasks(root)) if tasks is None else tasks
    claims = None
    discovery_inventory = {}  # Planning hint only; every effect rediscovers freshly.
    for task in tasks:
        if retention.cancelled(app_pid, parent_stream):
            break
        key = str(task.relative_to(root))
        deadline = time.monotonic() + PLANNING_SECONDS
        progress = RUN.get()
        if progress:
            progress.data["metadataReads"] = progress.data.get("metadataReads", 0) + 1
            progress.tick()
        try:
            from task_scratch import no_symlink_components
            metadata_path = task / "kanban.json"
            no_symlink_components(metadata_path, root)
            metadata_hint = json.loads(metadata_path.read_text()) if metadata_path.exists() else None
            if not (metadata_hint or {}).get("repositories"):
                invalidate_task(records, ledger, key, now)
                continue
            # Establish actual physical/admin/residual presence before lifecycle history.
            with planning(deadline):
                resources, failures = associated(root, task, metadata_hint, ledger, discovery_inventory=discovery_inventory)
            rows.extend(failures)
            for failure in failures:
                for identity, previous in ledger.get("worktreeTerminals", {}).items():
                    if previous["task"] == key and previous["target"] == failure.get("target"):
                        invalidate_task(records, {"worktreeTerminals": {identity: previous}}, key, now)
            if not resources:
                continue
            progress = RUN.get()
            if progress:
                progress.stage("worktree-planning", key)
            with planning(deadline):
                if claims is None:
                    claims = worktrees.PlanningClaims(root, tasks)
                provenance = retention.snapshot(root, [task])
                checklist, metadata, revision = retention.read_task(root, task, now, provenance, scheduled=True)
            proofs = []
            for resource in resources:
                try:
                    with planning(deadline):
                        proofs.append(worktrees.inspect(root, task, resource, claims, scheduled=True))
                except (OSError, ValueError, RuntimeError, KeyError, TypeError, subprocess.SubprocessError) as exc:
                    proofs.append(None)
                    for identity, previous in ledger.get("worktreeTerminals", {}).items():
                        if previous["task"] == key and previous["target"] == str(resource["path"]):
                            invalidate_task(records, {"worktreeTerminals": {identity: previous}}, key, now)
                    rows.append({"task": key, "resource": "worktree", "target": str(resource["path"]),
                                 "state": "skipped", "reason": str(exc)[:500]})
            for resource, proof in zip(resources, proofs):
                if proof is None:
                    continue
                identity = physical_identity(resource, proof)
                try:
                    previous = records.get(identity, ledger.get("worktreeTerminals", {}).get(identity))
                    decision, record = plan_worktree(checklist, metadata, revision, previous, now)
                    record.update(task=key, target=str(resource["path"]))
                    if previous and previous.get("removalProof"):
                        record["removalProof"] = previous["removalProof"]
                    records[identity] = record
                    row = {"task": key, "resource": "worktree-registration" if resource.get("registrationOnly") else "worktree", "target": str(resource["path"]),
                           "physicalIdentity": identity, **decision}
                    rows.append(row)
                    if on_row:
                        # Persist candidate clocks before the immediate fresh effect.
                        on_row(row, records)
                except (ValueError, KeyError, TypeError) as exc:
                    rows.append({"task": key, "resource": "worktree", "target": str(resource["path"]),
                                 "state": "skipped", "reason": str(exc)[:500]})
        except (OSError, ValueError, RuntimeError, TypeError, KeyError, subprocess.SubprocessError) as exc:
            # Preserve legacy records/history; invalidate only new terminal permission.
            invalidate_task(records, ledger, key, now)
            rows.append({"task": key, "resource": "worktree", "state": "skipped", "reason": str(exc)[:500]})
    return rows, records


def apply(root, root_fd, fd, ledger, row, now, retention, app_pid, parent_stream):
    task = root / row["task"]
    started = False
    try:
        checklist, metadata, revision = retention.read_task(root, task, now, scheduled=True)
        if terminal_generation(checklist, metadata, revision) is None:
            raise ValueError("task reopened before disposal")
        resources, _ = associated(root, task, metadata, ledger)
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
        decision, _ = plan_worktree(checklist, metadata, revision, ledger["worktreeTerminals"][identity], now)
        if decision["state"] != "eligible" or decision.get("generation") != row.get("generation"):
            raise ValueError("worktree terminal generation/age eligibility changed before disposal")
        row["reason"] = decision["reason"]

        def before_remove():
            scope = getattr(retention, "smoke_scope", None)
            if scope is not None:
                scope.revalidate()
                if not scope.admits_row(row) or not scope.admits_repo(task, resource["metadata"]):
                    raise ValueError("worktree effect excluded by narrowing-only smoke scope")
            if retention.cancelled(app_pid, parent_stream):
                raise ValueError("workspace sweep cancelled before worktree disposal")
            if retention.read_task(root, task, now, scheduled=True) != (checklist, metadata, revision):
                raise ValueError("task lifecycle changed before worktree disposal")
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
            orphans.remove(root, task, resource, proof, tuple(retention.canonical_tasks(root)), fd,
                           lambda: retention.persist(fd, ledger), before_remove)
            if admin_present:
                row.update(state="deleted", removedRegistrationCount=1, removedRegistrations=[proof["admin"]])
            else:
                row.update(state="retained", reason="previous registration effect reconciled; already absent")
        else:
            worktrees.remove(root, task, resource, proof, retention.canonical_tasks(root),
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
