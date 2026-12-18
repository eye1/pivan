from __future__ import annotations

import hashlib
import re
import shlex
from pathlib import Path

TASK_RE = re.compile(r"^T(?!0000)[0-9]{4}-")
EPIC_RE = re.compile(r"^E\d{4}-")
OUTPUT_FIELD_RE = re.compile(r"^\s*(Branch|Base|Worktree|HEAD|Created):\s+(.+?)\s*$")
AMBIGUOUS_DEFAULT = "ambiguous source default; select an allocation with --branch <literal-branch>"
DUPLICATE_BRANCH = "duplicate repository allocation branch; reconcile exact name/branch rows"
REDIRECTED_METADATA = "redirected source repository metadata"
CURRENT_METADATA_ERROR = "malformed current source repository metadata"


class SetupError(ValueError):
    pass


def validate_task_shape(task: Path) -> None:
    if not TASK_RE.match(task.name):
        raise SetupError(f"task path must be a TNNNN task directory: {task}")
    if not EPIC_RE.match(task.parent.name):
        raise SetupError(f"task parent must be an E000N epic directory: {task.parent}")


def choose_repository(explicit: str | None, names: list[str], catalog: Path) -> str:
    if explicit:
        repo = explicit.strip().removesuffix(".git")
        if not repo:
            raise SetupError("--repo must be nonempty")
        return repo
    if len(names) == 1:
        return names[0]
    if not names:
        raise SetupError(f"could not resolve a source repo from {catalog}; pass --repo <name>")
    raise SetupError(f"source repo is ambiguous in epic repos.json ({', '.join(names)}); pass --repo <name>")


def current_records(metadata, *, require_schema=False) -> list[dict]:
    if not isinstance(metadata, dict) or (require_schema and metadata.get("schemaVersion") != 1):
        raise SetupError(CURRENT_METADATA_ERROR)
    records = metadata.get("repositories", [])
    if not isinstance(records, list) or any(not isinstance(record, dict) for record in records):
        raise SetupError(CURRENT_METADATA_ERROR)
    return records


def matching_records(records: list[dict], repo: str) -> list[dict]:
    return [record for record in records if record.get("name") == repo]


def needs_base_alias(matching: list[dict], branch: str | None) -> bool:
    return not branch and len(matching) > 1


def choose_base(matching: list[dict], branch: str | None, alias_target: Path | None, normalize) -> str:
    if branch:
        matching = [record for record in matching if record.get("featureBranch") == branch]
    elif needs_base_alias(matching, branch):
        if alias_target is not None:
            matching = [record for record in matching
                        if alias_target.name == normalize(record.get("featureBranch") or "")]
        if len(matching) != 1:
            raise SetupError(AMBIGUOUS_DEFAULT)
    bases = [record.get("baseBranch") for record in matching if record.get("baseBranch") is not None]
    if any(not isinstance(value, str) or not value for value in bases) or len(set(bases)) > 1:
        raise SetupError("contradictory/malformed established repository bases; reconcile before allocation")
    return bases[0] if bases else "origin/main"


def recorded_allocations(records: list[dict], repo: str) -> list[dict]:
    return [record for record in records if record.get("name") == repo and record.get("featureBranch")]


def secondary_allocation(matching: list[dict], branch: str, worktree: Path,
                         named_target: Path | None, root_target: Path | None) -> bool:
    if not matching:
        return False
    if named_target is not None:
        return named_target != worktree
    if root_target == worktree:
        return False
    return len(matching) > 1 or matching[0]["featureBranch"] != branch


def alias_outcome(alias: Path, target: Path, current: Path | None, exists: bool, *, root: bool) -> str:
    if current is not None:
        if current == target:
            return "reused existing alias"
        if root:
            return "left existing alias for another repo"
        raise SetupError(f"alias already points elsewhere: {alias} -> {current}; reconcile the exact allocation")
    if exists:
        raise SetupError(f"alias path already exists and is not a symlink: {alias}")
    return "created alias"


def update_repository(data, path: Path, *, repo: str, base: str, branch: str) -> None:
    if not isinstance(data, dict) or data.get("schemaVersion") != 1:
        raise SetupError(f"kanban.json is malformed or not schemaVersion 1: {path}")
    repositories = data.get("repositories")
    if not isinstance(repositories, list):
        raise SetupError("kanban.json repositories must be an array")
    if any(not isinstance(item, dict) for item in repositories):
        raise SetupError("kanban.json repository entries must be objects")
    matching = matching_records(repositories, repo)
    selected = [item for item in matching if item.get("featureBranch") == branch]
    if not selected and len(matching) == 1 and matching[0].get("featureBranch") is None:
        selected = matching
    if len(selected) > 1:
        raise SetupError(DUPLICATE_BRANCH)
    if selected:
        selected[0].update(baseBranch=base, featureBranch=branch)
        selected[0].setdefault("deployTarget", None)
        selected[0].setdefault("pullRequests", [])
    else:
        repositories.append({"name": repo, "baseBranch": base, "featureBranch": branch,
                             "deployTarget": None, "pullRequests": []})


def worktree_failure(returncode: int, stderr: str, stdout: str) -> SetupError:
    stderr, stdout = stderr.strip(), stdout.strip()
    detail = stderr or stdout or f"exit {returncode}"
    if stdout and stderr:
        detail += "\nResolved allocator facts (effects may be partial; inspect exact target before retry):\n" + stdout[-4000:]
    return SetupError(f"task-worktree failed: {detail}")


def parse_worktree_output(stdout: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    for line in stdout.splitlines():
        match = OUTPUT_FIELD_RE.match(line)
        if not match:
            continue
        key = match.group(1).lower()
        value = match.group(2).strip()
        fields[key] = value.split(" ", 1)[0] if key == "base" else value
    missing = [key for key in ("branch", "base", "worktree", "head") if key not in fields]
    if missing:
        raise SetupError(f"task-worktree output did not include required fields: {', '.join(missing)}")
    return fields


def trace_bullets(*, repo: str, base: str, branch: str, worktree_path: Path,
                  root_alias: Path, default_alias_outcome: str, named_alias_outcome: str, named_alias: Path,
                  secondary: bool, kanban_updated: bool, repo_path: str | None) -> list[str]:
    aliases = (f"selected allocation alias {named_alias} {named_alias_outcome}. The default is unchanged."
               if secondary else
               f"root scratch default alias {root_alias} {default_alias_outcome}; named alias {named_alias} {named_alias_outcome}.")
    bullets = [
        f"Source setup resolved repo {repo}, branch {branch}, base {base}.",
        f"Source worktree is {worktree_path}; {aliases}",
        "Kanban repository metadata refreshed." if kanban_updated else "Kanban repository metadata skipped because kanban.json is absent.",
        f"Next: use git -C {shlex.quote(str(named_alias))} status --short --branch for the selected checkout.",
    ]
    if repo_path is not None:
        bullets.insert(1, f"Explicit primary checkout: {repo_path}.")
    return bullets


def source_alias_segment(repo: str) -> str:
    name = repo.strip().removesuffix(".git")
    lower = name.lower()
    slug = re.sub(r"[^a-z0-9._-]+", "-", lower).strip(".-_") or "source"
    if slug == lower:
        return slug
    return f"{slug}-{hashlib.sha1(name.encode('utf-8')).hexdigest()[:8]}"


def recorded_branches(matching: list[dict]) -> set[str]:
    branches = set()
    for record in matching:
        branch = record.get("featureBranch")
        if branch is not None and (not isinstance(branch, str) or not branch.strip()):
            raise ValueError("malformed established source branch")
        if branch:
            if branch in branches:
                raise ValueError(DUPLICATE_BRANCH)
            branches.add(branch)
        elif record.get("pullRequests"):
            raise ValueError("existing PR association has no source branch; reconcile the exact task/repository")
    return branches


def agree_on_default(previous: str | None, branch: str) -> str:
    if previous and previous != branch:
        raise ValueError("source default aliases disagree for this repository")
    return branch


def established_verdict(matching: list[dict], branches: set[str], targets: dict[Path, str],
                        default: str | None, explicit: str) -> str | None:
    if len(targets.values()) != len(set(targets.values())):
        raise ValueError("multiple source worktrees check out the same branch; reconcile the exact allocation")
    if matching and default and default not in {record.get("featureBranch") for record in matching}:
        raise ValueError("source alias branch contradicts current repository metadata")
    if explicit:
        if branches and not matching and not default and explicit not in branches:
            raise ValueError("source default is not recorded; run setup without --branch to establish the existing allocation before adding another")
        return explicit if explicit in branches else None
    if default:
        return default
    if len(branches) > 1:
        raise ValueError(AMBIGUOUS_DEFAULT)
    return next(iter(branches), None)


def needs_branch_name(explicit: str, previous: str | None, prefix: str | None) -> bool:
    return not explicit and (not previous or prefix is not None)


def choose_branch(explicit: str, previous: str | None, prefix: str | None,
                  normalized_name: str, epic_name: str | None, default_prefix: str) -> str:
    if not needs_branch_name(explicit, previous, prefix):
        return explicit or previous
    if prefix is not None:
        requested = normalized_name if normalized_name.startswith(prefix) else prefix + normalized_name
        if previous and previous != requested:
            raise ValueError("explicit prefix contradicts established source identity; reconcile before allocation")
        return requested
    if epic_name is not None:
        return epic_name[:5].lower() + "-" + normalized_name
    return default_prefix + normalized_name
