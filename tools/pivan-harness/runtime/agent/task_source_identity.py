"""Private source-allocation identity resolver; branch names are not owner proof."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import sys

# Direct shell invocation also needs the runtime path utilities.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from task_scratch import task_workspace, task_scratch_path, no_symlink_components
from task_worktree_owner import git, git_path, owner, registration_paths
from worktree_paths import normalize_segment, worktree_path, canonical_root


def canonical_task(workspace: Path, selector: str, context: str = "") -> Path | None:
    def validate(path):
        path = Path(path)
        task_workspace(path, workspace)
        if not (path / "checklist.md").is_file():
            raise ValueError("canonical task is missing checklist.md; supply a full task path")
        return path

    contextual = validate(context) if context else None
    if selector:
        if "/" in selector:
            requested = Path(selector)
            task = validate(requested if requested.is_absolute() else workspace / requested)
        elif contextual and selector in (contextual.name, contextual.name[:5]):
            task = contextual
        else:
            # No glob metacharacters or selected-epic inference in owner resolution.
            if not re.fullmatch(r"[A-Za-z0-9._-]+", selector):
                raise ValueError("invalid task selector; supply a full task path")
            pattern = selector + "-*" if re.fullmatch(r"T[0-9]{4}", selector) else selector
            matches = list((workspace / "epics").glob("E[0-9][0-9][0-9][0-9]-*/" + pattern))
            if len(matches) > 1:
                raise ValueError("ambiguous task selector; supply a full task path")
            task = validate(matches[0]) if matches else None
        if contextual and task != contextual:
            raise ValueError("task selector contradicts PIVAN_TASK_PATH; supply the matching full task path")
        return task
    return contextual


def source_alias_segment(repo: str) -> str:
    # Preserve the established alias grammar (distinct from worktree segments).
    import hashlib
    name = repo.strip().removesuffix(".git")
    lower = name.lower()
    slug = re.sub(r"[^a-z0-9._-]+", "-", lower).strip(".-_") or "source"
    if slug == lower:
        return slug
    return f"{slug}-{hashlib.sha1(name.encode('utf-8')).hexdigest()[:8]}"


def established_branch(task: Path, workspace: Path, repo: str, primary: Path,
                       explicit: str = "") -> str | None:
    if not (primary / ".git").exists():
        raise ValueError(f"primary repo is not a git checkout: {primary}")
    metadata_path = task / "kanban.json"
    if metadata_path.is_symlink():
        raise ValueError("redirected source repository metadata")
    metadata = json.loads(metadata_path.read_text()) if metadata_path.is_file() else {}
    if not isinstance(metadata, dict) or (metadata_path.is_file() and metadata.get("schemaVersion") != 1):
        raise ValueError("malformed current source repository metadata")
    records = metadata.get("repositories", [])
    if not isinstance(records, list) or any(not isinstance(record, dict) for record in records):
        raise ValueError("malformed current source repository metadata")
    matching = [record for record in records if record.get("name") == repo]
    branches = set()
    for record in matching:
        branch = record.get("featureBranch")
        if branch is not None and (not isinstance(branch, str) or not branch.strip()):
            raise ValueError("malformed established source branch")
        if branch:
            if branch in branches:
                raise ValueError("duplicate repository allocation branch; reconcile exact name/branch rows")
            branches.add(branch)
        elif record.get("pullRequests"):
            raise ValueError("existing PR association has no source branch; reconcile the exact task/repository")
    scratch = task_scratch_path(task, workspace)
    # Use the same collision-safe alias spelling as source setup.
    alias_segment = source_alias_segment(repo)
    aliases = [scratch / "source-worktrees" / alias_segment]
    default_alias = scratch / "source-worktree"
    aliases.append(default_alias)
    targets = {}
    default_branch = None
    # Direct task-worktree callers may have no setup metadata or aliases yet.
    # Read only this primary's bounded current registrations, not other roots/history.
    if (primary / ".git").exists():
        inventory = git(primary, "worktree", "list", "--porcelain")
        if len(inventory) > 1024 * 1024 or inventory.count("worktree ") > 4096:
            raise ValueError("source worktree registration inventory is incomplete/bounded")
        for block in inventory.split("\n\n"):
            lines = block.splitlines()
            if not lines or not lines[0].startswith("worktree "):
                continue
            target = Path(lines[0][9:])
            if not (target / ".git").is_file():
                continue
            admin, _ = registration_paths(target)
            receipt_path = admin / "pivan-task-owner-v1.json"
            if receipt_path.is_symlink():
                raise ValueError("redirected worktree ownership receipt")
            if not receipt_path.exists():
                continue
            raw = json.loads(receipt_path.read_text())
            if not isinstance(raw, dict):
                raise ValueError("malformed worktree ownership receipt")
            if raw.get("workspace") == str(workspace) and raw.get("task") == task.relative_to(workspace).as_posix():
                receipt = owner(target)
                if not receipt.get("exclusive"):
                    raise ValueError("existing source worktree has nonexclusive task ownership")
                branch = git(target, "branch", "--show-current")
                if not branch:
                    raise ValueError("existing source worktree has a detached HEAD")
                branches.add(branch)
                targets[target] = branch
    for alias in aliases:
        no_symlink_components(alias.parent, workspace)
        if not alias.is_symlink():
            if alias.exists():
                raise ValueError("source alias exists but is not a symlink; reconcile before allocation")
            continue
        raw_target = Path(os.readlink(alias))
        if not raw_target.is_absolute():
            raise ValueError("relative source alias identity is uncertain")
        target = raw_target
        if not os.path.lexists(target):
            # A dead link is not owner proof. Only exact current recorded branch
            # identity in the configured namespace may be recreated, never pruned.
            expected = {worktree_path(repo, branch): branch for branch in branches}
            if target not in expected:
                other = any(record.get("name") != repo and isinstance(record.get("name"), str)
                            and isinstance(record.get("featureBranch"), str)
                            and worktree_path(record["name"], record["featureBranch"]) == target
                            for record in records)
                if alias == default_alias and other:
                    continue
                raise ValueError(f"absent source alias has no exact recorded allocation: {alias}; reconcile this task/repository")
            no_symlink_components(target, canonical_root())
            if default_branch and default_branch != expected[target]:
                raise ValueError("source default aliases disagree for this repository")
            default_branch = expected[target]
            continue
        if target in targets:
            if default_branch and default_branch != targets[target]:
                raise ValueError("source default aliases disagree for this repository")
            default_branch = targets[target]
            continue
        if Path(git(target, "rev-parse", "--show-toplevel")) != target:
            raise ValueError("source alias is not a worktree root")
        _, common = registration_paths(target)
        if common != Path(git_path(primary, "rev-parse", "--path-format=absolute", "--git-common-dir")):
            if alias == default_alias:
                continue  # A default alias may belong to another source repository.
            raise ValueError("source alias repository identity conflicts with selected primary")
        receipt = owner(target)
        if (not receipt.get("exclusive") or receipt.get("workspace") != str(workspace)
                or receipt.get("task") != task.relative_to(workspace).as_posix()):
            raise ValueError("source alias has unknown/nonexclusive or conflicting task ownership")
        branch = git(target, "branch", "--show-current")
        if not branch:
            raise ValueError("source alias has a detached HEAD")
        branches.add(branch)
        targets[target] = branch
        if default_branch and default_branch != branch:
            raise ValueError("source default aliases disagree for this repository")
        default_branch = branch
    if len(targets.values()) != len(set(targets.values())):
        raise ValueError("multiple source worktrees check out the same branch; reconcile the exact allocation")
    if matching and default_branch and default_branch not in {record.get("featureBranch") for record in matching}:
        raise ValueError("source alias branch contradicts current repository metadata")
    if explicit:
        if branches and not matching and not default_branch and explicit not in branches:
            raise ValueError("source default is not recorded; run setup without --branch to establish the existing allocation before adding another")
        return explicit if explicit in branches else None
    if default_branch:
        return default_branch
    if len(branches) > 1:
        raise ValueError("ambiguous source default; select an allocation with --branch <literal-branch>")
    return next(iter(branches), None)


def resolve(workspace, selector, context, repo, primary, explicit, prefix):
    workspace = Path(workspace).resolve()
    task = canonical_task(workspace, selector, context)
    previous = established_branch(task, workspace, repo, Path(primary), explicit) if task else None
    branch = explicit or previous
    if not explicit and (not branch or prefix is not None):
        value = normalize_segment(task.name if task else Path(selector).name)
        if prefix is not None:
            requested = value if value.startswith(prefix) else prefix + value
            if previous and previous != requested:
                raise ValueError("explicit prefix contradicts established source identity; reconcile before allocation")
            branch = requested
        elif task:
            branch = task.parent.name[:5].lower() + "-" + value
        else:
            branch = os.environ.get("PIVAN_TASK_WORKTREE_DEFAULT_PREFIX", "") + value
    return task, branch


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ("workspace", "selector", "context", "repo", "primary", "explicit"):
        parser.add_argument("--" + field, default="")
    parser.add_argument("--prefix")
    args = parser.parse_args()
    try:
        task, branch = resolve(**vars(args))
        print(task or "")
        print(branch)
        return 0
    except (OSError, ValueError) as exc:
        print("source identity: " + str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
