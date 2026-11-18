"""Strict Git removal proof; target-scoped exceptions are explicit manual intent only."""
from __future__ import annotations

from contextlib import contextmanager
import fcntl
import json
import os
import stat
import time
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from repository_paths import repository_path
from worktree_paths import canonical_root, normalize_segment, worktree_path
from task_scratch import no_symlink_components, path_identity, same_object, task_scratch_path
from task_worktree_owner import NAME, git, git_path, owner, registration, registration_paths, read_owner
import task_retention_identity as identities


def metadata_refusal(root, task, field, problem):
    document = str((task / "kanban.json").relative_to(root))
    return ValueError(f"{document[:300]}: {field}: {problem}; "
                      "reconcile this task's metadata, then Recheck the selected worktree")


def repository_records(root, task, metadata):
    if not isinstance(metadata, dict) or not isinstance(metadata.get("repositories", []), list):
        raise metadata_refusal(root, task, "repositories", "unknown catalog shape")
    return metadata.get("repositories", [])


def manual_components(root, task, repo, index):
    field = f"repositories[{index}]"
    if not isinstance(repo, dict):
        raise metadata_refusal(root, task, field, "malformed repository reference")
    components = []
    for key in ("name", "featureBranch"):
        value = repo.get(key)
        component = None
        if isinstance(value, str) and value:
            try:
                component = normalize_segment(value.removesuffix(".git") if key == "name" else value)
            except ValueError:
                pass
        if component in (".", "..", ""):
            component = None
        components.append(component)
    return field, components[0], components[1]


def manual_reference(root, task, repo, index, target):
    """Exclude only provably different canonical paths, never unknown identity."""
    field, repo_component, branch_component = manual_components(root, task, repo, index)
    if repo_component is not None:
        candidate_parent = canonical_root() / repo_component
        try:
            no_symlink_components(candidate_parent, canonical_root())
            if branch_component is not None:
                no_symlink_components(candidate_parent / branch_component, canonical_root())
        except (OSError, ValueError) as exc:
            raise metadata_refusal(root, task, field, "repository path has uncertain physical aliases") from exc
        if (repo_component != target.parent.name
                or (branch_component is not None and branch_component != target.name)):
            return False
    missing = []
    if repo_component is None:
        missing.append("name")
    if branch_component is None:
        missing.append("featureBranch")
    if missing:
        raise metadata_refusal(root, task, field + "." + "/".join(missing),
                               "incomplete/invalid identity could reference the selected worktree")
    return True


def receipt_backed_drift_resource(root, task, repo, index, target):
    """Recover a stale recorded branch only for an independently owned target."""
    field, repo_component, branch_component = manual_components(root, task, repo, index)
    # A different verified repository is unrelated even if its branch is absent.
    if repo_component is not None and repo_component != target.parent.name:
        return None
    if repo_component is None or branch_component is None:
        raise metadata_refusal(root, task, field + ".name/featureBranch",
                               "incomplete/invalid identity could reference the selected worktree")
    candidate_parent = canonical_root() / repo_component
    try:
        no_symlink_components(candidate_parent, canonical_root())
        no_symlink_components(candidate_parent / branch_component, canonical_root())
    except (OSError, ValueError) as exc:
        raise metadata_refusal(root, task, field, "repository path has uncertain physical aliases") from exc
    if branch_component == target.name:
        return None
    name, base = repo.get("name"), repo.get("baseBranch")
    if not isinstance(base, str) or not base:
        raise metadata_refusal(root, task, field + ".baseBranch", "incomplete task repository ownership metadata")
    no_symlink_components(target, canonical_root())
    current_branch = git(target, "branch", "--show-current")
    if not current_branch:
        raise metadata_refusal(root, task, field + ".featureBranch", "current worktree branch is unavailable")
    workspace_common = Path(git_path(root, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    target_common = Path(git_path(target, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    primary = root if target_common == workspace_common else repository_path(name)
    primary_common = Path(git_path(primary, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    if target_common != primary_common:
        raise metadata_refusal(root, task, field, "current worktree Git repository disagrees with task metadata")
    return {"path": target, "primary": primary, "branch": current_branch,
            "base": base.removeprefix("origin/"), "metadata": repo}


def read_references(root, task):
    path = task / "kanban.json"
    try:
        no_symlink_components(path, root)
        if not path.exists():
            return []
        from task_completion import read_regular
        raw = read_regular(path)
        return repository_records(root, task, json.loads(raw)) if raw is not None else []
    except (OSError, ValueError) as exc:
        raise metadata_refusal(root, task, "repositories", "unreadable or malformed catalog") from exc


class AliasInventoryIncomplete(ValueError):
    """An incomplete alias inventory cannot prove absence of competing claims."""


def source_aliases(root, scratch):
    """Bounded current default and explicit-allocation claims, never follow parents."""
    result = []
    observed = 0
    no_symlink_components(scratch, root)
    for directory in (scratch / "source-worktrees", scratch / "source-allocations"):
        no_symlink_components(directory, root)
        if not directory.exists():
            continue
        if not directory.is_dir():
            raise ValueError("source alias parent is not a directory")
        for entry in directory.iterdir():
            observed += 1
            if observed > 4096:
                raise AliasInventoryIncomplete("source alias inventory exceeds bound")
            if directory.name == "source-allocations":
                no_symlink_components(entry, root)
                if not entry.is_dir():
                    raise ValueError("source allocation alias parent is not a directory")
                for alias in entry.iterdir():
                    result.append(alias)
                    observed += 1
                    if observed > 4096:
                        raise AliasInventoryIncomplete("source alias inventory exceeds bound")
            else:
                result.append(entry)
    if os.path.lexists(scratch / "source-worktree"):
        result.append(scratch / "source-worktree")
    return result


def associated(root, task, metadata, scratch, *, manual_target=None, allow_branch_drift=False, scheduled=False):
    resources, alias_targets = [], set()
    records = repository_records(root, task, metadata) if manual_target is not None else (metadata or {}).get("repositories", [])
    for index, repo in enumerate(records):
        if manual_target is not None:
            relevant = manual_reference(root, task, repo, index, manual_target)
            name, branch = repo.get("name"), repo.get("featureBranch")
            if all(isinstance(value, str) and value for value in (name, branch)):
                alias_targets.add(str(worktree_path(name, branch)))
            if not relevant:
                continue
        name, branch, base = (repo.get(key) for key in ("name", "featureBranch", "baseBranch"))
        if not all(isinstance(value, str) and value for value in (name, branch, base)):
            if manual_target is not None:
                raise metadata_refusal(root, task, f"repositories[{index}].baseBranch",
                                       "incomplete task repository ownership metadata")
            raise ValueError("incomplete task repository ownership metadata")
        candidate = worktree_path(name, branch)
        if os.path.lexists(candidate):
            no_symlink_components(candidate, canonical_root())
            workspace_common = git_path(root, "rev-parse", "--path-format=absolute", "--git-common-dir")
            candidate_common = git_path(candidate, "rev-parse", "--path-format=absolute", "--git-common-dir")
            primary = root if candidate_common == workspace_common else repository_path(name)
            resources.append({"path": candidate, "primary": primary, "branch": branch,
                              "base": base.removeprefix("origin/"), "metadata": repo})
    if manual_target is not None and allow_branch_drift and not resources:
        for index, repo in enumerate(records):
            recovered = receipt_backed_drift_resource(root, task, repo, index, manual_target)
            if recovered is not None:
                resources.append(recovered)
    if scheduled:
        return resources  # Task metadata plus exclusive receipt, not mutable scratch aliases.
    aliases = source_aliases(root, scratch)
    targets = {str(item["path"]) for item in resources} | alias_targets
    for alias in aliases:
        if not alias.is_symlink():
            raise ValueError("source alias is not a symlink; preserve scratch")
        target = Path(os.readlink(alias))
        if not target.is_absolute():
            raise ValueError("relative source alias ownership is uncertain")
        if os.path.lexists(target) and str(target) not in targets:
            raise ValueError("source alias has no matching task repository ownership")
    return resources


def merged_proof(primary, worktree, branch, base, metadata):
    prs = metadata.get("pullRequests", [])
    if any(pr.get("state") != "MERGED" for pr in prs):
        raise ValueError("open, closed-unmerged or unknown task PR state")
    head = git(worktree, "rev-parse", "HEAD")
    remote = git(primary, "ls-remote", "--exit-code", "origin", f"refs/heads/{base}")
    rows = [line.split() for line in remote.splitlines()]
    if len(rows) != 1 or len(rows[0]) != 2 or rows[0][1] != f"refs/heads/{base}":
        raise ValueError("ambiguous remote base evidence")
    base_sha = rows[0][0]
    def reachable(commit):
        result = subprocess.run(["git", "-C", str(primary), "merge-base", "--is-ancestor", commit, base_sha],
                                capture_output=True, text=True, timeout=30, check=False)
        if result.returncode not in (0, 1):
            raise ValueError("current remote base object unavailable; preserve worktree")
        return result.returncode == 0
    if reachable(head):
        return head
    # Squash/rebase delivery needs exact-head merged-PR evidence plus reachability.
    result = subprocess.run(["gh", "pr", "list", "--state", "all", "--head", branch,
                             "--limit", "100", "--json", "state,headRefOid,baseRefName,mergeCommit"],
                            cwd=primary, text=True, capture_output=True, timeout=30, check=False)
    if result.returncode:
        raise ValueError("authoritative merged PR evidence unavailable")
    items = json.loads(result.stdout)
    if not isinstance(items, list) or len(items) >= 100 or any(item.get("state") == "OPEN" for item in items):
        raise ValueError("ambiguous or open branch PR evidence")
    matches = [item for item in items if item.get("headRefOid") == head and item.get("baseRefName") == base]
    if len(matches) != 1 or matches[0].get("state") != "MERGED":
        raise ValueError("worktree HEAD lacks a unique merged PR proof")
    merge = (matches[0].get("mergeCommit") or {}).get("oid")
    if not isinstance(merge, str) or not reachable(merge):
        raise ValueError("merge commit is not reachable from the current remote base")
    return head


def exclusive_owner(root, task, path, *, admin=None):
    receipt = owner(path) if admin is None else read_owner(path, admin)
    if (receipt.get("exclusive") is not True or receipt.get("workspace") != str(root)
            or receipt.get("task") != str(task.relative_to(root))
            or not same_object(receipt.get("workspaceIdentity"), path_identity(root))
            or not same_object(receipt.get("taskIdentity"), path_identity(task))):
        raise ValueError("legacy, shared or conflicting worktree ownership; preserve")
    return receipt


def scheduled_owner(root, task, path, admin):
    from task_retention_orphans import regular
    receipt = json.loads(regular(admin / NAME))
    if (not isinstance(receipt, dict) or receipt.get("schemaVersion") != 1
            or receipt.get("exclusive") is not True or receipt.get("workspace") != str(root)
            or receipt.get("task") != str(task.relative_to(root))
            or any(not identities.owner_matches(receipt, field, current, root)
                   for field, current in zip(identities.FIELDS, (root, task, path, admin)))):
        raise ValueError("scheduled ownership identity changed or is foreign; preserve and reconcile exact target")
    return receipt


def historical_null_reference(root, task, other, resource, repo, index, *, manual_legacy=None):
    """Explicit nulls need independent manual committed settled nonownership."""
    import task_manual_settlement as manual_settlement
    import task_retention as retention

    path = resource["path"]
    field, name, branch = manual_components(root, other, repo, index)
    if (name != path.parent.name or branch is not None
            or "featureBranch" not in repo or repo["featureBranch"] is not None):
        return None
    no_symlink_components(path, canonical_root())
    if manual_legacy is None:
        try:
            (registration(path) / NAME).lstat()
        except FileNotFoundError:
            return None
        exclusive_owner(root, task, path)
    elif legacy_candidate(root, path, retention.canonical_tasks(root)) != (task, resource, manual_legacy):
        raise ValueError("Legacy target association changed during historical proof; Recheck")
    owning_state = manual_settlement.read_task(root, task)
    owning_resources = associated(root, task, owning_state[1], task_scratch_path(task, root),
                                  manual_target=path, allow_branch_drift=manual_legacy is None)
    if [item for item in owning_resources if item["path"] == path] != [resource]:
        raise ValueError("Worktree lacks a unique verified owning association; Recheck")
    try:
        state = manual_settlement.read_task(root, other)
        if state[1] is None:
            raise ValueError("historical terminal nonownership is unavailable")
        reason = manual_settlement.protected(other, state[1]) or manual_settlement.current_use(other)
        if reason:
            raise ValueError(reason)
        if state[1]["repositories"][index] != repo:
            raise ValueError("historical repository record changed during proof")
    except (OSError, ValueError, KeyError, TypeError, IndexError) as exc:
        raise metadata_refusal(root, other, field + ".featureBranch",
                               "historical nonownership proof unavailable: " + str(exc)[:250]) from exc
    return state


def shared_reference(root, task, resource, tasks, *, manual=False, manual_legacy=None):
    observations = []
    for other in tasks:
        if other == task:
            continue
        metadata_path = other / "kanban.json"
        historical, records = [], []
        if manual:
            records = read_references(root, other)
            for index, repo in enumerate(records):
                if (isinstance(repo, dict) and repo.get("name") == resource["metadata"]["name"]
                        and isinstance(repo.get("baseBranch"), str)
                        and repo["baseBranch"].removeprefix("origin/") == resource["branch"]):
                    raise metadata_refusal(root, other, f"repositories[{index}].baseBranch", "worktree is referenced by another task")
                try:
                    relevant = manual_reference(root, other, repo, index, resource["path"])
                except ValueError:
                    state = historical_null_reference(root, task, other, resource, repo, index,
                                                      manual_legacy=manual_legacy)
                    if state is None:
                        raise
                    historical.append([index, state])
                    relevant = False
                if relevant:
                    raise metadata_refusal(root, other, f"repositories[{index}]", "worktree is referenced by another task")
        else:
            # Preserve the restored automatic caller's conservative catalog policy.
            no_symlink_components(metadata_path, root)
            if metadata_path.exists():
                metadata = json.loads(metadata_path.read_text())
                if not isinstance(metadata, dict) or not isinstance(metadata.get("repositories", []), list):
                    raise ValueError("uncertain workspace worktree-reference catalog")
                for repo in metadata.get("repositories", []):
                    if not isinstance(repo, dict):
                        raise ValueError("malformed workspace repository reference")
                    base = repo.get("baseBranch")
                    base = base.removeprefix("origin/") if isinstance(base, str) else None
                    if (repo.get("name") == resource["metadata"]["name"]
                            and resource["branch"] in (repo.get("featureBranch"), base)):
                        raise ValueError("worktree is referenced by another task")
        scratch = task_scratch_path(other, root)
        aliases = source_aliases(root, scratch)
        if historical and any(os.path.lexists(alias) and not alias.is_symlink() for alias in aliases):
            raise metadata_refusal(root, other, "source alias", "historical alias ownership is uncertain")
        if any(alias.is_symlink() and (alias.resolve() == resource["path"] if manual
                                      else os.readlink(alias) == str(resource["path"])) for alias in aliases):
            if manual:
                raise metadata_refusal(root, other, "source alias", "worktree has another task's source alias")
            raise ValueError("worktree has another task's source alias")
        if manual:
            observations.append([str(other.relative_to(root)), records, historical,
                                 [[str(alias.relative_to(root)), os.readlink(alias), str(alias.resolve())]
                                  for alias in aliases if alias.is_symlink()]])
    return observations


class PlanningClaims(list):
    """One sweep-local current association view; late claimants are an accepted race."""
    def __init__(self, root, tasks, *, reader=None):
        super().__init__(tasks)
        self.reader = reader
        self.targets = {}
        self.repositories = {}
        self.records = []
        self.by_task = {}
        self.states = {}
        self.incomplete = False
        def add(other, records):
            self.by_task[other] = records
            self.records.extend((other, repo) for repo in records if isinstance(repo, dict))
            for repo in records:
                if not isinstance(repo, dict):
                    continue
                name, base = repo.get("name"), repo.get("baseBranch")
                base = base.removeprefix("origin/") if isinstance(base, str) else None
                for branch in (repo.get("featureBranch"), base):
                    if isinstance(name, str) and name and isinstance(branch, str) and branch:
                        try:
                            self.targets.setdefault(str(worktree_path(name, branch)), set()).add(other)
                            self.repositories.setdefault((str(repository_path(name)), normalize_segment(branch)), set()).add(other)
                        except ValueError:
                            pass
        from task_retention_progress import RUN
        for other in self:
            progress = RUN.get()
            if progress:
                progress.data["claimMetadataReads"] = progress.data.get("claimMetadataReads", 0) + 1
                progress.tick()
            try:
                add(other, read_references(root, other))
            except (OSError, ValueError):
                pass  # Unrelated malformed metadata does not defeat an exclusive receipt.
            try:
                scratch = task_scratch_path(other, root)
                aliases = source_aliases(root, scratch)
                for alias in aliases:
                    if alias.is_symlink():
                        self.targets.setdefault(os.readlink(alias), set()).add(other)
            except AliasInventoryIncomplete:
                self.incomplete = True
            except (OSError, ValueError):
                pass
        if len(self) > 100000 or len(self.records) > 100000:
            raise ValueError("current association catalog bound exhausted")

    def state(self, root, task, now):
        from task_retention import read_task
        if task not in self.states:
            try:
                self.states[task] = (self.reader or read_task)(root, task, now, scheduled=True)
            except (OSError, ValueError) as exc:
                self.states[task] = exc
        result = self.states[task]
        if isinstance(result, Exception):
            raise result
        return result


def scheduled_shared_reference(root, task, resource, tasks):
    """Refuse actual exact-target sharing, not unrelated catalog uncertainty.

    The exclusive inode/registration-bound receipt is the primary owner proof.
    Other tasks cannot veto it merely through absent/malformed unrelated records.
    Never follow their redirected scratch/catalog paths.
    """
    if isinstance(tasks, PlanningClaims):
        claims = tasks
    else:
        # Standalone callers build one current view; scheduler always carries its
        # existing observation through the concrete effect checks.
        from task_retention import canonical_tasks
        claims = PlanningClaims(root, canonical_tasks(root))
    if claims.incomplete:
        raise ValueError("current source-alias inventory bound exhausted; preserve")
    owners = set(claims.targets.get(str(resource["path"]), set()))
    # Logical names may differ from physical namespaces; compare the independently
    # verified primary identity as well as literal physical/alias claims.
    for name in (resource["primary"].name, resource["metadata"].get("name")):
        if isinstance(name, str) and name:
            owners.update(claims.repositories.get((str(repository_path(name)), resource["path"].name), set()))
    if owners - {task}:
        raise ValueError("worktree is referenced by another task or source alias")


def legacy_candidate(root, path, tasks):
    """Read-only manual association proof, never adoption or an ownership receipt."""
    admin = registration(path)
    try:
        (admin / NAME).lstat()
    except FileNotFoundError:
        pass
    else:
        raise ValueError("Ownership receipt appeared; choose Recheck for fresh verification")
    matches = []
    tasks = tuple(tasks)
    for task in tasks:
        records = read_references(root, task)
        for index, repo in enumerate(records):
            try:
                relevant = manual_reference(root, task, repo, index, path)
            except ValueError:
                # Defer only a supported explicit null, never missing/invalid identity.
                # It must later pass independent committed nonownership in inspect.
                _, name, branch = manual_components(root, task, repo, index)
                if (name == path.parent.name and branch is None
                        and "featureBranch" in repo and repo["featureBranch"] is None):
                    continue
                raise
            if relevant:
                matches.append((task, {"repositories": records}))
    if len(matches) != 1:
        raise ValueError("Legacy worktree needs one unique canonical task repository association; "
                         "reconcile missing or conflicting task metadata, then Recheck")
    task, metadata = matches[0]
    resources = associated(root, task, metadata, task_scratch_path(task, root), manual_target=path)
    resources = [item for item in resources if item["path"] == path]
    if len(resources) != 1:
        raise ValueError("Legacy worktree association is ambiguous; reconcile task metadata, then Recheck")
    resource = resources[0]
    common = Path(git_path(path, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    primary_common = Path(git_path(resource["primary"], "rev-parse", "--path-format=absolute", "--git-common-dir"))
    if common != primary_common or git(path, "branch", "--show-current") != resource["branch"]:
        raise ValueError("Legacy worktree Git repository/branch disagrees with task metadata; preserve and reconcile")
    proof = {"mode": "manual-legacy", "workspace": str(root), "task": str(task.relative_to(root)),
             "workspaceIdentity": path_identity(root), "taskIdentity": path_identity(task),
             "identity": path_identity(path), "registration": path_identity(admin),
             "common": str(common), "commonIdentity": path_identity(common),
             "primaryIdentity": path_identity(resource["primary"]), "receipt": "absent"}
    return task, resource, proof


def residual_proof(root, task, resource, proof, tasks):
    """Retry only a journaled scheduled effect's exact surviving identities.

    Git may remove .git/content before failing to remove the directory or admin.
    Never adopt a replacement path/receipt, prune globally or recursively delete.
    """
    path, primary = resource["path"], resource["primary"]
    admin = Path(proof["admin"])
    common = Path(git_path(primary, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    no_symlink_components(path, canonical_root())
    no_symlink_components(admin, common)
    if resource.get("physicalDiscovery"):
        from task_retention_discovery import target_topology
        target_topology(path)
    elif path != worktree_path(resource["metadata"]["name"], resource["branch"]):
        raise ValueError("scheduled residual canonical association changed; preserve")
    if (path in (root, primary)
            or not identities.matches(proof["parent"], path.parent)
            or (os.path.lexists(path) and not identities.matches(proof["identity"], path))
            or not identities.matches(proof["primary"], primary)
            or str(common) != proof["common"][0] or not identities.matches(proof["common"][1], common)
            or admin.parent != common / "worktrees"
            or (os.path.lexists(admin) and not identities.matches(proof["registration"], admin))):
        raise ValueError("scheduled residual ownership/topology changed; preserve")
    receipt = proof["owner"]
    if (receipt.get("exclusive") is not True
            or receipt.get("workspace") != str(root) or receipt.get("task") != str(task.relative_to(root))
            or not identities.owner_matches(receipt, "workspaceIdentity", root, root)
            or not identities.owner_matches(receipt, "taskIdentity", task, root)
            or not identities.same(identities.owner_value(receipt, "identity", root), proof["identity"])
            or not identities.same(identities.owner_value(receipt, "registration", root), proof["registration"])):
        raise ValueError("scheduled residual owner changed; preserve")
    if os.path.lexists(admin):
        receipt_path = admin / NAME
        no_symlink_components(receipt_path, common)
        if json.loads(receipt_path.read_text()) != receipt:
            raise ValueError("scheduled residual owner changed; preserve")
        gitdir = admin / "gitdir"
        no_symlink_components(gitdir, common)
        if Path(gitdir.read_text().strip()) != path / ".git":
            raise ValueError("scheduled residual registration changed; preserve")
        if os.path.lexists(path / ".git"):
            if registration(path) != admin or scheduled_owner(root, task, path, admin) != receipt:
                raise ValueError("scheduled residual Git association changed; preserve")
    else:
        # Git can drop admin/receipt even after physical removal fails. The
        # durable started-effect proof binds the still-identical directory, not
        # an adopted worktree; a new registration/link must refuse this retry.
        listed = git(primary, "worktree", "list", "--porcelain").splitlines()
        if f"worktree {path}" in listed:
            raise ValueError("scheduled residual has a replacement registration; preserve")
        link = path / ".git"
        no_symlink_components(link, canonical_root())
        if os.path.lexists(link) and (not link.is_file() or link.read_text().strip() != f"gitdir: {admin}"):
            raise ValueError("scheduled residual has a replacement Git link; preserve")
    scheduled_shared_reference(root, task, resource, tasks)
    return proof


def inspect(root, task, resource, tasks=(), *, manual_legacy=None, manual=False, scheduled=False):
    if scheduled and (manual or manual_legacy is not None):
        raise ValueError("scheduled disposal cannot borrow manual exceptions")
    path, primary = resource["path"], resource["primary"]
    tasks = tasks if isinstance(tasks, PlanningClaims) else tuple(tasks)
    if scheduled and resource.get("registrationOnly"):
        import task_retention_orphans as orphans
        return orphans.inspect(root, task, resource, tasks)
    if scheduled and resource.get("residualProof") is not None:
        return residual_proof(root, task, resource, resource["residualProof"], tasks)
    no_symlink_components(path, canonical_root())
    if path_identity(path)[0] != path_identity(canonical_root())[0]:
        raise ValueError("worktree mount/device boundary")
    if scheduled:
        scheduled_shared_reference(root, task, resource, tasks)
        references = None
    else:
        references = shared_reference(root, task, resource, tasks, manual=manual, manual_legacy=manual_legacy)
    if path in (primary, root) or not path.is_dir():
        raise ValueError("primary or missing worktree is protected")
    if scheduled:
        # Compose compatible fields only inside this inspection. Keep a second
        # complete target/receipt observation below, after the independent
        # primary probe and filesystem work; nothing is shared across calls.
        admin, actual_common = registration_paths(path)
        receipt = scheduled_owner(root, task, path, admin)
    elif manual_legacy is None:
        exclusive_owner(root, task, path)
    elif not manual or legacy_candidate(root, path, tasks) != (task, resource, manual_legacy):
        raise ValueError("Legacy worktree proof changed or lacks manual intent; choose Recheck")
    expected_common = Path(git_path(primary, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    if not scheduled:
        actual_common = Path(git_path(path, "rev-parse", "--path-format=absolute", "--git-common-dir"))
        admin = registration(path)
    if actual_common != expected_common:
        raise ValueError("worktree does not belong to expected primary repository")
    if scheduled:
        from task_retention_discovery import target_topology
        target_topology(path)
        no_symlink_components(expected_common, primary)
        no_symlink_components(admin, expected_common)
        if admin.parent != expected_common / "worktrees" or (resource.get("admin") is not None and resource["admin"] != admin):
            raise ValueError("scheduled worktree registration/common Git changed; preserve")
    if not scheduled and ((admin / "locked").exists() or list(admin.glob("*.lock")) or list(expected_common.glob("*.lock"))):
        raise ValueError("Git operation/worktree lock present")
    if not scheduled and git(path, "branch", "--show-current") != resource["branch"]:
        raise ValueError("worktree branch ownership changed")
    if scheduled:
        head = None  # Mutable Git content/HEAD is not ownership proof.
    else:
        if git(path, "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"):
            raise ValueError("dirty or untracked worktree content")
        head = merged_proof(primary, path, resource["branch"], resource["base"], resource["metadata"])
    observe = identities.current if scheduled else path_identity
    proof = {"identity": observe(path), "parent": observe(path.parent),
             "registration": observe(admin), "head": head}
    if scheduled:
        ending_admin, ending_common = registration_paths(path)
        ending_receipt = scheduled_owner(root, task, path, ending_admin)
        if (ending_admin, ending_common, ending_receipt) != (admin, actual_common, receipt):
            raise ValueError("scheduled ownership/topology changed during inspection; preserve")
        proof["admin"] = str(admin)
        proof["owner"] = ending_receipt
        proof["primary"] = identities.current(primary)
        proof["common"] = [str(expected_common), identities.current(expected_common)]
    if manual:
        proof["references"] = references
    return proof


@contextmanager
def measurement_change(path, proof, *, scheduled):
    """Only an already-admitted physical removal may notify its measured root.

    Match native short SH sampling with EX through the original effect. A partial
    or lost reply leaves a durable stamp; no byte delta, report or new permission.
    """
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
    fd = os.open(path, flags)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        info = os.fstat(fd)
        expected = proof["identity"]
        if scheduled:
            matches = identities.descriptor_matches(expected, fd) and identities.matches(expected, path)
        else:
            matches = (path_identity(path) == expected
                       and [info.st_dev, info.st_ino, stat.S_IFMT(info.st_mode)] == expected[:3])
        if not matches or info.st_uid != os.geteuid() or not info.st_mode & stat.S_IWUSR:
            raise ValueError("worktree measurement notification identity/protection refused before effects")
        os.utime(fd, ns=(info.st_atime_ns, max(time.time_ns(), info.st_mtime_ns + 1)))
        os.fsync(fd)
        yield
    finally:
        os.close(fd)


def remove(root, task, resource, proof, tasks=(), *, before_remove=None, manual_legacy=None, manual=False, scheduled=False):
    if not scheduled and inspect(root, task, resource, tasks, manual_legacy=manual_legacy, manual=manual) != proof:
        raise ValueError("worktree changed immediately before removal")
    if before_remove is not None:
        before_remove()
    path = resource["path"]
    if not scheduled and (path_identity(path) != proof["identity"]
            or path_identity(path.parent) != proof["parent"]
            or path_identity(registration(path)) != proof["registration"]
            or git(path, "rev-parse", "HEAD") != proof["head"]):
        raise ValueError("worktree identity/HEAD changed immediately before removal")
    if scheduled:
        if inspect(root, task, resource, tasks, scheduled=True) != proof:
            raise ValueError("scheduled ownership/topology changed at effect boundary")
        if before_remove is not None:
            before_remove()  # parent/task lifecycle after final bounded Git probes
    admin = Path(proof["admin"]) if scheduled else registration(path)
    if scheduled and resource.get("residualProof") and not os.path.lexists(admin):
        # Supported no-follow traversal, only for the freshly revalidated exact
        # started-effect inode whose original registration Git already removed.
        from task_resource_fence import DIRECTORY_FLAGS
        from task_retention import legacy_safety
        parent = os.open(path.parent, DIRECTORY_FLAGS)
        try:
            if not identities.descriptor_matches(proof["parent"], parent):
                raise ValueError("scheduled residual parent changed before deletion")
            current = os.stat(path.name, dir_fd=parent, follow_symlinks=False)
            if not identities.matches(proof["identity"], path) or current.st_ino != proof["identity"][1]:
                raise ValueError("scheduled residual target changed before deletion")
            if inspect(root, task, resource, tasks, scheduled=True) != proof:
                raise ValueError("scheduled residual changed at descriptor boundary")
            if before_remove is not None:
                before_remove()
            with measurement_change(path, proof, scheduled=scheduled):
                legacy_safety().remove_tree_at(parent, path.name, current.st_dev,
                                              allow_repository_markers=True)
        finally:
            os.close(parent)
        if os.path.lexists(path) or os.path.lexists(admin):
            raise RuntimeError("scheduled residual removal left target/registration")
        return
    if scheduled and resource.get("residualProof") and path.exists() and not os.path.lexists(path / ".git"):
        # Git cannot remove a partially deleted directory without its .git link.
        # Reconstruct only that link inside the journaled, freshly verified inode;
        # do not adopt a directory, alter refs, prune registrations or recurse.
        from task_resource_fence import DIRECTORY_FLAGS
        directory = os.open(path, DIRECTORY_FLAGS)
        try:
            if not identities.descriptor_matches(proof["identity"], directory):
                raise ValueError("scheduled residual replaced before Git link recovery")
            descriptor = os.open(".git", os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                                 0o600, dir_fd=directory)
            with os.fdopen(descriptor, "w") as stream:
                stream.write(f"gitdir: {admin}\n")
                stream.flush()
                os.fsync(stream.fileno())
        finally:
            os.close(directory)
        if inspect(root, task, resource, tasks, scheduled=True) != proof:
            raise ValueError("scheduled residual changed after Git link recovery")
        if before_remove is not None:
            before_remove()
    args = ["git", "-C", str(resource["primary"]), "worktree", "remove"]
    if scheduled:
        # Git requires force twice for an explicitly locked worktree. This is
        # scheduled-only: no unlock, process signals, ref deletion or manual waiver.
        args.extend(["--force", "--force"])
    with measurement_change(path, proof, scheduled=scheduled):
        result = subprocess.run([*args, "--", str(path)],
                                text=True, capture_output=True, timeout=60, check=False)
    if result.returncode:
        raise RuntimeError("Git worktree removal failed; preserve residuals: " + result.stderr.strip()[:500])
    if scheduled and (os.path.lexists(path) or os.path.lexists(admin)):
        raise RuntimeError("Git reported success but worktree/registration residuals remain")
