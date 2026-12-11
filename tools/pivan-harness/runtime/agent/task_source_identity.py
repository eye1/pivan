"""Private source-allocation identity resolver; branch names are not owner proof."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from task_scratch import task_workspace, task_scratch_path, no_symlink_components
from task_worktree_owner import git, git_path, owner, registration_paths
from worktree_paths import normalize_segment, worktree_path, canonical_root
from source_setup_rules import (REDIRECTED_METADATA, agree_on_default, choose_branch, current_records,
                                established_verdict, matching_records, needs_branch_name, recorded_branches,
                                source_alias_segment as source_alias_segment)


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


def established_branch(task: Path, workspace: Path, repo: str, primary: Path,
                       explicit: str = "") -> str | None:
    if not (primary / ".git").exists():
        raise ValueError(f"primary repo is not a git checkout: {primary}")
    metadata_path = task / "kanban.json"
    if metadata_path.is_symlink():
        raise ValueError(REDIRECTED_METADATA)
    metadata = json.loads(metadata_path.read_text()) if metadata_path.is_file() else {}
    records = current_records(metadata, require_schema=isinstance(metadata, dict) and metadata_path.is_file())
    matching = matching_records(records, repo)
    branches = recorded_branches(matching)
    scratch = task_scratch_path(task, workspace)
    alias_segment = source_alias_segment(repo)
    aliases = [scratch / "source-worktrees" / alias_segment]
    default_alias = scratch / "source-worktree"
    aliases.append(default_alias)
    targets = {}
    default_branch = None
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
            default_branch = agree_on_default(default_branch, expected[target])
            continue
        if target in targets:
            default_branch = agree_on_default(default_branch, targets[target])
            continue
        if Path(git(target, "rev-parse", "--show-toplevel")) != target:
            raise ValueError("source alias is not a worktree root")
        _, common = registration_paths(target)
        if common != Path(git_path(primary, "rev-parse", "--path-format=absolute", "--git-common-dir")):
            if alias == default_alias:
                continue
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
        default_branch = agree_on_default(default_branch, branch)
    return established_verdict(matching, branches, targets, default_branch, explicit)


def resolve(workspace, selector, context, repo, primary, explicit, prefix):
    workspace = Path(workspace).resolve()
    task = canonical_task(workspace, selector, context)
    previous = established_branch(task, workspace, repo, Path(primary), explicit) if task else None
    name = default_prefix = ""
    if needs_branch_name(explicit, previous, prefix):
        name = normalize_segment(task.name if task else Path(selector).name)
        if prefix is None and not task:
            default_prefix = os.environ.get("PIVAN_TASK_WORKTREE_DEFAULT_PREFIX", "")
    return task, choose_branch(explicit, previous, prefix, name, task.parent.name if task else None, default_prefix)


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
