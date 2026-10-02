"""Strict worktree retention proof. Never execute generic audit shell commands."""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from repository_paths import repository_path
from worktree_paths import canonical_root, normalize_segment, worktree_path
from task_scratch import no_symlink_components, path_identity, task_scratch_path
from task_worktree_owner import NAME, git, owner, registration


def git_path(path, *args):
    output = git(path, *args).splitlines()
    if not output:
        raise ValueError("Git path probe returned no path")
    return output[-1]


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
    """Exclude only references with a provably different canonical path component.

    An invalid/missing component is unknown, not a wildcard exclusion. Aliases are
    independently checked by callers; this classifies repository records only.
    """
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
    """Resolve one receipt-backed selected worktree whose recorded branch drifted.

    This is not used for no-receipt legacy verification. The owning receipt and
    caller's terminal-task checks identify the task; this helper only recovers the
    repository resource when stale task metadata names the right repository but an
    old feature branch. Later inspect/remove checks still revalidate ownership,
    clean status, delivery proof, aliases, HEAD and branch.
    """
    field, repo_component, branch_component = manual_components(root, task, repo, index)
    if repo_component is None or branch_component is None:
        missing = []
        if repo_component is None:
            missing.append("name")
        if branch_component is None:
            missing.append("featureBranch")
        raise metadata_refusal(root, task, field + "." + "/".join(missing),
                               "incomplete/invalid identity could reference the selected worktree")
    candidate_parent = canonical_root() / repo_component
    try:
        no_symlink_components(candidate_parent, canonical_root())
        no_symlink_components(candidate_parent / branch_component, canonical_root())
    except (OSError, ValueError) as exc:
        raise metadata_refusal(root, task, field, "repository path has uncertain physical aliases") from exc
    if repo_component != target.parent.name or branch_component == target.name:
        return None
    name, base = repo.get("name"), repo.get("baseBranch")
    if not isinstance(name, str) or not name or not isinstance(base, str) or not base:
        raise metadata_refusal(root, task, field + ".baseBranch",
                               "incomplete task repository ownership metadata")
    no_symlink_components(target, canonical_root())
    current_branch = git(target, "branch", "--show-current")
    if not current_branch:
        raise metadata_refusal(root, task, field + ".featureBranch",
                               "current worktree branch is unavailable")
    workspace_common = Path(git_path(root, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    target_common = Path(git_path(target, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    primary = root if target_common == workspace_common else repository_path(name)
    primary_common = Path(git_path(primary, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    if target_common != primary_common:
        raise metadata_refusal(root, task, field,
                               "current worktree Git repository disagrees with task repository metadata")
    return {"path": target, "primary": primary, "branch": current_branch,
            "base": base.removeprefix("origin/"), "metadata": repo}


def read_references(root, task):
    path = task / "kanban.json"
    try:
        no_symlink_components(path, root)
        if not path.exists():
            return []
        return repository_records(root, task, json.loads(path.read_text()))
    except (OSError, ValueError) as exc:
        raise metadata_refusal(root, task, "repositories", "unreadable or malformed catalog") from exc


def associated(root, task, metadata, scratch, *, manual_target=None, allow_branch_drift=False):
    resources = []
    alias_targets = set()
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
    aliases = []
    if os.path.lexists(scratch):
        no_symlink_components(scratch, root)
        named = scratch / "source-worktrees"
        no_symlink_components(named, root)
        if named.exists():
            if not named.is_dir():
                raise ValueError("source alias parent is not a directory")
            aliases.extend(named.iterdir())
        if os.path.lexists(scratch / "source-worktree"):
            aliases.append(scratch / "source-worktree")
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
    # Squash/rebase delivery needs authoritative exact-head merged-PR evidence,
    # plus merge commit reachability from the current remote base. CLOSED is not
    # a merge proof and remote feature-branch disappearance proves nothing.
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


def exclusive_owner(root, task, path):
    """Validate receipt authority, not merely its JSON or task-name field."""
    receipt = owner(path)
    if (receipt.get("exclusive") is not True or receipt.get("workspace") != str(root)
            or receipt.get("task") != str(task.relative_to(root))
            or receipt.get("workspaceIdentity") != path_identity(root)
            or receipt.get("taskIdentity") != path_identity(task)):
        raise ValueError("legacy, shared or conflicting worktree ownership; preserve")
    return receipt


def historical_null_reference(root, task, other, resource, repo, index):
    """Supplement explicit historical nulls with independent settled nonownership.

    Exclusive allocation plus a verified owning association and committed,
    unprotected historical nonowner establish nonownership. Neither missing data
    nor terminal status alone does. Concrete references/aliases still veto in the
    full catalog scan; legacy and automatic callers never acquire this proof.
    """
    import task_retention as retention
    from task_retention_policy import terminal_generation

    path = resource["path"]
    field, name, branch = manual_components(root, other, repo, index)
    if (name != path.parent.name or branch is not None
            or "featureBranch" not in repo or repo["featureBranch"] is not None):
        return None
    no_symlink_components(path, canonical_root())
    receipt_path = registration(path) / NAME
    try:
        receipt_path.lstat()
    except FileNotFoundError:
        return None
    exclusive_owner(root, task, path)
    owning_state = retention.read_task(root, task)
    if (terminal_generation(*owning_state) is None
            or retention.protected(task, owning_state[1])):
        raise ValueError("Owning task is not settled; preserve worktree")
    owning_resources = associated(root, task, owning_state[1], task_scratch_path(task, root),
                                  manual_target=path, allow_branch_drift=True)
    if [item for item in owning_resources if item["path"] == path] != [resource]:
        raise ValueError("Worktree lacks a unique verified owning association; Recheck")
    try:
        state = retention.read_task(root, other)
        if (state[1] is None or state[1].get("schemaVersion") != 1
                or terminal_generation(*state) is None):
            raise ValueError("historical terminal nonownership is unavailable")
        reason = retention.protected(other, state[1])
        if reason:
            raise ValueError(reason)
        # Bind the exact record we classified to the independently read state.
        if state[1]["repositories"][index] != repo:
            raise ValueError("historical repository record changed during proof")
    except (OSError, ValueError, KeyError, TypeError, IndexError) as exc:
        raise metadata_refusal(root, other, field + ".featureBranch",
                               "historical nonownership proof unavailable: " + str(exc)[:250]) from exc
    return state


def shared_reference(root, task, resource, tasks, *, manual=False):
    observations = []
    for other in tasks:
        if other == task:
            continue
        metadata_path = other / "kanban.json"
        if not manual:
            no_symlink_components(metadata_path, root)
        historical = []
        records = []
        if manual:
            records = read_references(root, other)
            for index, repo in enumerate(records):
                # Run the cheap classifier first, including physical-path checks.
                # Only an explicit same-repository historical null can obtain the
                # independent supplemental proof; all other uncertainty refuses.
                try:
                    relevant = manual_reference(root, other, repo, index, resource["path"])
                except ValueError:
                    state = historical_null_reference(root, task, other, resource, repo, index)
                    if state is None:
                        raise
                    historical.append([index, state])
                    relevant = False
                if relevant:
                    raise metadata_refusal(root, other, f"repositories[{index}]",
                                           "worktree is referenced by another task")
        elif metadata_path.exists():
            metadata = json.loads(metadata_path.read_text())
            if not isinstance(metadata, dict) or not isinstance(metadata.get("repositories", []), list):
                raise ValueError("uncertain workspace worktree-reference catalog")
            for repo in metadata.get("repositories", []):
                if not isinstance(repo, dict):
                    raise ValueError("malformed workspace repository reference")
                name, branch = repo.get("name"), repo.get("featureBranch")
                if not all(isinstance(value, str) and value for value in (name, branch)):
                    raise ValueError("incomplete workspace repository reference; reconcile task metadata")
                if worktree_path(name, branch) == resource["path"]:
                    raise ValueError("worktree is referenced by another task; reconcile task repository metadata")
        scratch = task_scratch_path(other, root)
        named = scratch / "source-worktrees"
        no_symlink_components(named, root)
        if historical and os.path.lexists(named) and not named.is_dir():
            raise metadata_refusal(root, other, "source alias", "historical alias catalog is not a directory")
        aliases = list(named.iterdir()) if named.is_dir() else []
        aliases.append(scratch / "source-worktree")
        if historical and any(os.path.lexists(alias) and not alias.is_symlink() for alias in aliases):
            raise metadata_refusal(root, other, "source alias", "historical alias ownership is uncertain")
        if any(alias.is_symlink() and alias.resolve() == resource["path"] for alias in aliases):
            if manual:
                raise metadata_refusal(root, other, "source alias",
                                       "worktree has another task's source alias")
            raise ValueError("worktree has another task's source alias; reconcile conflicting task references")
        if manual:
            observations.append([str(other.relative_to(root)), records, historical,
                                 [[str(alias.relative_to(root)), os.readlink(alias), str(alias.resolve())]
                                  for alias in aliases if alias.is_symlink()]])
    return observations


def legacy_candidate(root, path, tasks):
    """Read-only manual proof, never an exclusive ownership/adoption receipt.

    Branch spelling or an alias alone is insufficient. Every canonical task is
    considered, including nonterminal tasks, so a shared reference cannot become
    unique merely because its other claimant is currently active.
    """
    admin = registration(path)
    receipt_path = admin / NAME
    try:
        receipt_path.lstat()
    except FileNotFoundError:
        pass
    else:
        raise ValueError("Ownership receipt appeared; choose Recheck for fresh verification")
    matches = []
    tasks = tuple(tasks)
    for task in tasks:
        records = read_references(root, task)
        for index, repo in enumerate(records):
            if manual_reference(root, task, repo, index, path):
                matches.append((task, {"repositories": records}))
    if len(matches) != 1:
        claims = ", ".join(str((item[0] / "kanban.json").relative_to(root)) for item in matches[:2])
        raise ValueError("Legacy worktree needs one unique canonical task repository association; "
                         + (f"conflicting repositories in {claims[:350]}; " if claims else "")
                         + "reconcile missing or conflicting task metadata, then Recheck")
    task, metadata = matches[0]
    resources = associated(root, task, metadata, task_scratch_path(task, root), manual_target=path)
    resources = [item for item in resources if item["path"] == path]
    if len(resources) != 1:
        raise ValueError("Legacy worktree association is ambiguous; reconcile task metadata, then Recheck")
    resource = resources[0]
    shared_reference(root, task, resource, tasks, manual=True)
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


def inspect(root, task, resource, tasks=(), *, manual_legacy=None, manual=False):
    path, primary = resource["path"], resource["primary"]
    tasks = tuple(tasks)
    no_symlink_components(path, canonical_root())
    if path_identity(path)[0] != path_identity(canonical_root())[0]:
        raise ValueError("worktree mount/device boundary")
    references = shared_reference(root, task, resource, tasks, manual=manual)
    if path == primary or not path.is_dir():
        raise ValueError("primary or missing worktree is protected")
    if manual_legacy is None:
        exclusive_owner(root, task, path)
    else:
        # An explicit proof is not a bypass: re-resolve authoritative association
        # and absence on every check. Automatic callers never supply this proof.
        fresh = legacy_candidate(root, path, tasks)
        if fresh != (task, resource, manual_legacy):
            raise ValueError("Legacy worktree proof changed; choose Recheck")
    expected_common = Path(git_path(primary, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    actual_common = Path(git_path(path, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    if actual_common != expected_common:
        raise ValueError("worktree does not belong to expected primary repository")
    admin = registration(path)
    if (admin / "locked").exists() or list(admin.glob("*.lock")) or list(expected_common.glob("*.lock")):
        raise ValueError("Git operation/worktree lock present")
    if git(path, "branch", "--show-current") != resource["branch"]:
        raise ValueError("worktree branch ownership changed")
    if git(path, "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"):
        raise ValueError("dirty or untracked worktree content")
    head = merged_proof(primary, path, resource["branch"], resource["base"], resource["metadata"])
    proof = {"identity": path_identity(path), "parent": path_identity(path.parent),
             "registration": path_identity(admin), "head": head}
    if manual:
        proof["references"] = references
    return proof


def remove(root, task, resource, proof, tasks=(), *, before_remove=None, manual_legacy=None, manual=False):
    # A second authoritative check runs immediately before ordinary Git removal.
    if inspect(root, task, resource, tasks, manual_legacy=manual_legacy, manual=manual) != proof:
        raise ValueError("worktree changed immediately before removal")
    if before_remove is not None:
        before_remove()  # Caller repeats live-use/cancellation after possibly slow Git proof.
    # The callback may itself observe slow task/process evidence. A replaced
    # checkout/admin or a newly committed clean HEAD must not inherit old proof.
    path = resource["path"]
    if (path_identity(path) != proof["identity"]
            or path_identity(path.parent) != proof["parent"]
            or path_identity(registration(path)) != proof["registration"]
            or git(path, "rev-parse", "HEAD") != proof["head"]):
        raise ValueError("worktree identity/HEAD changed immediately before removal")
    result = subprocess.run(["git", "-C", str(resource["primary"]), "worktree", "remove", "--", str(resource["path"])],
                            text=True, capture_output=True, timeout=60, check=False)
    if result.returncode:
        raise RuntimeError("ordinary Git worktree removal failed; preserve residuals: " + result.stderr.strip()[:500])
