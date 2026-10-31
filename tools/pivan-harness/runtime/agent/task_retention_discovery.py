"""Bounded physical-first scheduled inventory. Observations never authorize effects.

Only configured roots and verified primary registrations are inspected. Receipts
resolve canonical task identity; names are diagnostic hints, never ownership.
Manual discovery and proof remain independent.
"""
from __future__ import annotations

import json
from collections import Counter
import os
from pathlib import Path
import re
import stat
import subprocess

from repository_paths import canonical_root as repositories_root, repository_path
from worktree_paths import canonical_root, worktree_path
from task_scratch import no_symlink_components, path_identity
from task_worktree_owner import NAME, git_paths
from task_retention_orphans import regular
import task_retention_identity as identity

PARENT_LIMIT = 256
ENTRY_LIMIT = 4096
TOTAL_LIMIT = 16384
TASK_HINT = re.compile(r"(?:^|[^a-z0-9])t([0-9]{4})(?=$|[^0-9])", re.I)
ERRORS = (OSError, ValueError, RuntimeError, KeyError, TypeError, subprocess.SubprocessError)


def children(path, limit, check):
    """Bound allocation before sorting; never follow a directory entry symlink."""
    check()
    no_symlink_components(path, path.parent)
    if not path.exists():
        return []
    result = []
    with os.scandir(path) as entries:
        for entry in entries:
            check()
            if len(result) >= limit:
                raise ValueError("physical inventory bounds exhausted; review configured root")
            result.append(Path(entry.path))
    return sorted(result)


def target_topology(target):
    base = canonical_root()
    relative = target.relative_to(base)
    if len(relative.parts) != 2 or any(part in (".", "..") for part in relative.parts):
        raise ValueError("unsafe physical worktree topology; review configured root")
    no_symlink_components(target, base)
    if (path_identity(base)[2] != stat.S_IFDIR or path_identity(target.parent)[2] != stat.S_IFDIR
            or path_identity(base)[0] != path_identity(target.parent)[0]
            or (os.path.lexists(target) and path_identity(base)[0] != path_identity(target)[0])):
        raise ValueError("unsafe physical worktree parent/device; preserve")


class Inventory:
    def __init__(self, root, tasks, ledger, *, cancelled=lambda: False):
        self.claims = tasks
        self.root, self.tasks = root, {str(task.relative_to(root)): task for task in tasks}
        self.resources, self.failures, self.primaries = {}, [], {}
        self.hints = {}
        self.count = 0
        self.incomplete = False
        self.omitted_failures = 0
        self.cancelled = cancelled
        for task in self.tasks.values():
            self.hints.setdefault(task.name[:5].lower(), []).append(task)
        self.build(ledger)
        if self.incomplete:
            self.resources.clear()  # An unseen duplicate/competitor is not ruled out.
        if self.omitted_failures:
            self.failures.append({"resource": "worktree", "state": "skipped", "reason":
                f"{self.omitted_failures} additional physical inventory diagnostics omitted; review configured resources"})

    def check(self):
        from task_retention_progress import RUN, probe_timeout
        if self.cancelled():
            raise ValueError("physical inventory cancelled; preserve")
        probe_timeout("inventory")
        progress = RUN.get()
        if progress:
            progress.tick()

    def failure(self, target, exc, task=None):
        reason = str(exc)
        if any(token in reason for token in ("inventory bounds exhausted", "planning budget exhausted", "inventory cancelled")):
            self.incomplete = True
        if len(self.failures) >= 128:
            self.omitted_failures += 1
            return
        self.failures.append({"resource": "worktree", "target": str(target), "state": "skipped",
            **({"task": str(task.relative_to(self.root))} if task else {}),
            "reason": reason[:500]})

    def task_for(self, target, receipt):
        if not isinstance(receipt, dict) or receipt.get("schemaVersion") != 1:
            raise ValueError("unsafe/malformed worktree receipt; review ownership without adoption")
        if receipt.get("workspace") != str(self.root) or not identity.owner_matches(receipt, "workspaceIdentity", self.root, self.root):
            raise ValueError("foreign workspace receipt; review exact workspace ownership")
        task = self.tasks.get(receipt.get("task"))
        if task is None:
            raise ValueError("unknown canonical receipt task; reconcile task identity without adoption")
        no_symlink_components(task, self.root)
        if not identity.owner_matches(receipt, "taskIdentity", task, self.root):
            raise ValueError("replaced task identity in worktree receipt; preserve and review")
        if receipt.get("exclusive") is not True:
            raise ValueError("legacy, shared or nonexclusive worktree ownership; preserve and review")
        return task

    def hint_reason(self, target):
        ids = {"t" + match for match in TASK_HINT.findall(target.name[:512])}
        matches = {task for hint in ids for task in self.hints.get(hint, [])}
        if len(matches) > 1:
            return "colliding epic task IDs; reconcile exact receipt/task identity, never choose by name"
        if not matches:
            return "unknown task ID or missing receipt; review exact owner without adoption"
        return "missing/unsafe exclusive receipt; task-ID hint alone cannot authorize disposal"

    def primary(self, primary):
        self.check()
        no_symlink_components(primary, primary.parent)
        if primary.is_symlink() or not primary.is_dir():
            raise ValueError("unresolved repository identity; primary is not a physical directory")
        top, common = map(Path, git_paths(primary, "--show-toplevel", "--git-common-dir"))
        no_symlink_components(common, primary)
        if top != primary or path_identity(common)[2] != stat.S_IFDIR:
            raise ValueError("unresolved repository identity; configured primary/common Git disagrees")
        if str(common) in self.primaries and self.primaries[str(common)] != primary:
            raise ValueError("ambiguous repository/common Git identity; review configured primaries")
        self.primaries[str(common)] = primary
        return common

    def context(self, task, primary, target):
        """Mutable metadata supplies labels only, not a target or primary."""
        import task_retention_worktrees as worktrees
        from task_retention_progress import RUN
        progress = RUN.get()
        if progress:
            progress.data["metadataReads"] = progress.data.get("metadataReads", 0) + 1
        try:
            records = (self.claims.by_task.get(task, []) if isinstance(self.claims, worktrees.PlanningClaims)
                       else worktrees.read_references(self.root, task))
            matches = [repo for repo in records if isinstance(repo, dict) and isinstance(repo.get("name"), str)
                       and repository_path(repo["name"]) == primary]
            exact = [repo for repo in matches if isinstance(repo.get("featureBranch"), str)
                     and repo["featureBranch"] and worktree_path(repo["name"], repo["featureBranch"]) == target]
            if len(exact) == 1:
                return exact[0]
            if not matches and len(records) == 1 and isinstance(records[0], dict):
                matches = records  # A label only; verified registration owns primary selection.
            if len(matches) == 1:
                return matches[0]
        except ERRORS:
            pass
        return {"name": primary.name, "featureBranch": "", "baseBranch": ""}

    def add(self, target, primary, receipt, *, admin=None, previous=None):
        target_topology(target)
        task = self.task_for(target, receipt)
        repo = self.context(task, primary, target)
        resource = {"path": target, "primary": primary, "branch": repo.get("featureBranch", ""),
                    "base": repo.get("baseBranch", ""), "metadata": repo, "physicalDiscovery": True, "admin": admin}
        if previous:
            resource["residualProof"] = previous
        if (previous or {}).get("mode") == "orphan-registration-v1" or not os.path.lexists(target):
            resource.update(admin=admin, registrationOnly=True, workspace=self.root)
        bucket = self.resources.setdefault(task, {})
        key = str(target)
        if key in bucket and (bucket[key] is None or bucket[key].get("admin") != resource.get("admin")):
            # A second registration is never resolved by enumeration order.
            bucket[key] = None
            raise ValueError("ambiguous registrations claim physical target; preserve and review")
        bucket[key] = resource

    def build(self, ledger):
        physical, observed = set(), set()
        base = canonical_root()
        # Validate raw configured root before canonical_root can hide a redirect.
        try:
            from worktree_paths import DEFAULT_RELATIVE_ROOT as worktree_default
            from repository_paths import DEFAULT_RELATIVE_ROOT as repository_default
            for setting, default in (("PIVAN_WORKTREE_ROOT", worktree_default), ("PIVAN_REPOSITORIES_ROOT", repository_default)):
                raw = os.environ.get(setting) or str(Path(os.environ["HOME"]) / default)
                raw_path = Path(os.path.abspath(os.path.expanduser(raw)))
                no_symlink_components(raw_path, raw_path.anchor)
            for namespace in children(base, PARENT_LIMIT, self.check):
                if namespace.name == ".metadata_never_index":
                    continue
                try:
                    no_symlink_components(namespace, base)
                    if not namespace.is_dir():
                        continue
                    for target in children(namespace, ENTRY_LIMIT, self.check):
                        self.check()
                        if target.name == ".metadata_never_index":
                            continue
                        self.count += 1
                        if self.count > TOTAL_LIMIT:
                            raise ValueError("physical inventory bounds exhausted; review configured root")
                        physical.add(target)
                except ERRORS as exc:
                    self.failure(namespace, exc)
            catalog = repositories_root()
            primaries = [self.root]
            for path in children(catalog, PARENT_LIMIT, self.check):
                if not path.name.startswith(".") and path.is_dir() and not path.is_symlink():
                    primaries.append(path)
            for primary in dict.fromkeys(primaries):
                try:
                    common = self.primary(primary)
                    parent = common / "worktrees"
                    no_symlink_components(parent, common)
                    for admin in children(parent, ENTRY_LIMIT, self.check):
                        target = admin
                        try:
                            self.check()
                            self.count += 1
                            if self.count > TOTAL_LIMIT:
                                raise ValueError("physical inventory bounds exhausted; review configured root")
                            no_symlink_components(admin, common)
                            link = Path(regular(admin / "gitdir").decode().strip())
                            if not link.is_absolute() or link.name != ".git":
                                raise ValueError("unsafe registration gitdir; preserve and review")
                            target = link.parent
                            # Registrations outside the configured root are not scan roots.
                            if not target.is_relative_to(base):
                                continue
                            target_topology(target)
                            observed.add(target)
                            receipt = json.loads(regular(admin / NAME))
                            if not isinstance(receipt, dict) or not identity.owner_matches(receipt, "registration", admin, self.root):
                                raise ValueError("unsafe/replaced registration receipt; preserve")
                            self.add(target, primary, receipt, admin=admin)
                        except ERRORS as exc:
                            reason = self.hint_reason(target) if isinstance(exc, FileNotFoundError) else exc
                            self.failure(target, reason)
                except ERRORS as exc:
                    self.failure(primary, exc)
            # Started effects survive missing .git links, receipts and registrations.
            # Journals are observations only; downstream residual proof is unchanged
            # apart from independent physical topology replacing branch spelling.
            journals = ledger.get("worktreeTerminals", {})
            journal_targets = Counter(previous["target"] for previous in journals.values() if previous.get("removalProof"))
            for journal_key, previous in journals.items():
                proof = previous.get("removalProof")
                if not proof:
                    continue
                target = Path(previous["target"])
                try:
                    self.check()
                    if journal_targets[str(target)] != 1:
                        raise ValueError("multiple started journals claim target; preserve and reconcile original effects")
                    if (not isinstance(proof, dict) or not isinstance(proof.get("owner"), dict)
                            or proof["owner"].get("task") != previous["task"]
                            or previous["task"] not in self.tasks):
                        raise ValueError("started journal/task owner disagrees; preserve and reconcile original effect")
                    primary = self.primaries.get(proof["common"][0])
                    if primary is None:
                        raise ValueError("unresolved journal repository identity; preserve and review")
                    if not os.path.lexists(target) and not os.path.lexists(proof["admin"]) and not proof.get("guard"):
                        continue
                    current = self.resources.get(self.tasks.get(previous.get("task")), {}).get(str(target))
                    if (proof.get("mode") is None and not os.path.lexists(target)
                            and current and current.get("registrationOnly")):
                        # Git finished the physical part of a started removal.
                        # Revalidate that original journal, then let an independent
                        # fresh orphan proof/reservation reconcile the surviving
                        # registration. Never mislabel a physical proof as orphan
                        # or run forced Git removal against an absent target name.
                        import task_retention_worktrees as worktrees
                        worktrees.residual_proof(self.root, self.tasks[previous["task"]], current, proof, self.claims)
                        current["residualPhysicalProof"] = proof
                    else:
                        self.add(target, primary, proof["owner"], admin=Path(proof["admin"]), previous=proof)
                    candidate = self.resources[self.tasks[previous["task"]]][str(target)]
                    candidate["journalKey"] = journal_key
                    observed.add(target)
                    # Missing links/receipt are expected after a started effect.
                    # The fresh residual inspector below still checks every exact
                    # proof, including replacement receipts and registrations.
                    self.failures = [row for row in self.failures if row.get("target") != str(target)]
                except ERRORS as exc:
                    task = self.tasks.get(previous.get("task"))
                    for bucket in self.resources.values():
                        if str(target) in bucket:
                            bucket[str(target)] = None
                    self.failure(target, exc, task)
            for target in sorted(physical - observed):
                self.failure(target, self.hint_reason(target) + "; unresolved repository/registration identity")
        except ERRORS as exc:
            self.failure(base, exc)

    def associated(self, task):
        return [item for item in self.resources.get(task, {}).values() if item is not None]
