from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from shlex import quote
from typing import Callable

import source_setup_io as effects
import source_setup_rules as rules
from kanban_transition_rules import omit_legacy_scheduler_deadline
from repo_ci_expectations import Snapshot
from task_resource_fence import invalidate
from task_scratch import task_scratch_path
from task_source_identity import established_branch
from worktree_paths import normalize_segment, worktree_path as canonical_worktree


@dataclass(frozen=True)
class SetupResult:
    repo: str
    branch: str
    base: str
    worktree_path: Path
    alias: Path
    named_alias: Path


class SetupFailure(ValueError):
    def __init__(self, cause: ValueError | OSError, repo: str | None, fields: dict[str, str] | None):
        super().__init__(str(cause))
        self.repo = repo
        self.fields = fields


def resolve_base(task: Path, repo: str, branch: str | None, base: str | None) -> str:
    path = task / "kanban.json"
    effects.ensure_metadata_not_redirected(path)
    if base is not None:
        return base
    effects.ensure_metadata_not_redirected(path)
    matching = rules.matching_records(rules.current_records(effects.read_metadata(path)), repo)
    target = None
    if rules.needs_base_alias(matching, branch):
        alias = task_scratch_path(task) / "source-worktrees" / rules.source_alias_segment(repo)
        if not effects.alias_is_link(alias):
            alias = task_scratch_path(task) / "source-worktree"
        target = effects.read_alias(alias)
    return rules.choose_base(matching, branch, target, normalize_segment)


def verify_allocation(task: Path, workspace: Path, repo: str, repo_path: str | None,
                      branch: str, worktree: Path, created: str | None) -> None:
    if created not in ("yes", "no"):
        return
    from task_worktree_owner import claim_new
    claim_new(worktree, task, created=created == "yes")
    from task_worktree_owner import git
    primary = effects.selected_primary(repo, repo_path)
    if (git(worktree, "branch", "--show-current") != branch
            or established_branch(task, workspace, repo, primary, branch) != branch):
        raise rules.SetupError("selected allocation identity changed after Git; preserve partial effects and reconcile exact branch")


def is_secondary(task: Path, repo: str, branch: str, worktree: Path) -> bool:
    records = effects.read_metadata(task / "kanban.json").get("repositories", [])
    matching = rules.recorded_allocations(records, repo)
    named_alias = task_scratch_path(task) / "source-worktrees" / rules.source_alias_segment(repo)
    named_target = root_target = None
    if matching:
        named_target = effects.read_alias(named_alias)
        if named_target is None:
            root_target = effects.read_alias(task_scratch_path(task) / "source-worktree")
    return rules.secondary_allocation(matching, branch, worktree, named_target, root_target)


def ensure_alias(alias: Path, target: Path, *, root: bool = False) -> str:
    current, exists = effects.probe_alias(alias)
    outcome = rules.alias_outcome(alias, target, current, exists, root=root)
    if current is None:
        effects.create_alias(alias, target)
    return outcome


def ensure_aliases(task: Path, repo: str, worktree: Path, *, branch: str,
                   secondary: bool) -> tuple[str, str, Path]:
    scratch, target = effects.prepare_target(task, worktree)
    named_dir = scratch / "source-worktrees"
    effects.create_alias_directory(named_dir, scratch)
    named_alias = named_dir / rules.source_alias_segment(repo)
    if secondary:
        allocation_dir = scratch / "source-allocations" / rules.source_alias_segment(repo)
        effects.create_alias_directory(allocation_dir, scratch, parents=True)
        selected_alias = allocation_dir / normalize_segment(branch)
        return "left established default unchanged", ensure_alias(selected_alias, target), selected_alias
    named_outcome = ensure_alias(named_alias, target)
    default_outcome = ensure_alias(scratch / "source-worktree", target, root=True)
    return default_outcome, named_outcome, named_alias


def upsert_kanban(task: Path, *, repo: str, base: str, branch: str) -> bool:
    path = task / "kanban.json"
    if not effects.kanban_exists(path):
        return False
    from task_completion import read_regular, replace
    expected, data = effects.read_kanban_snapshot(path, read_regular)
    rules.update_repository(data, path, repo=repo, base=base, branch=branch)
    omit_legacy_scheduler_deadline(data)
    effects.write_kanban_snapshot(path, expected, data, replace)
    return True


def warn_if_ci_setup_missing(task: Path, workspace: Path, repo: str, worktree: Path, base: str,
                             warn: Callable[[str], None]) -> None:
    ci_base = base.removeprefix("origin/")
    catalog = task.parent / "repos.json"
    repository = effects.source_repository(worktree)
    if repository is None:
        reason = (f"Could not check saved CI setup for {repo}@{ci_base} in {catalog}: "
                  "identify the GitHub owner/name from the selected checkout's origin first, "
                  "then replace OWNER/REPO below.")
    else:
        try:
            Snapshot(workspace, task, repository, ci_base)
            return
        except (OSError, RuntimeError, ValueError):
            reason = f"No usable saved CI setup for {repository}@{ci_base} in {catalog}."
    warn(f"Warning: {reason}\n"
         f"  pivan-harness task-ci-wait --discover-setup --repository {repository or 'OWNER/REPO'} "
         f"--base {quote(ci_base)}\n"
         "Save the setup in that epic catalog through a reviewed change.")


def setup(task: Path, workspace: Path, *, explicit_repo: str | None, repo_path: str | None,
          branch: str | None, base: str | None, allow_dirty_primary: bool,
          warn: Callable[[str], None], pin: tuple[str, str] | None = None) -> SetupResult:
    repo = fields = None
    try:
        invalidate(workspace, task)
        names = [] if explicit_repo else effects.repos_from_catalog(task.parent)
        repo = rules.choose_repository(explicit_repo, names, task.parent / "repos.json")
        base = resolve_base(task, repo, branch, base)
        pinned_request = (branch, base) if pin is not None else None
        pinned_options = {"pin": pin} if pin is not None else {}
        worktree = effects.run_task_worktree(task_path=task, workspace=workspace, repo=repo,
                                             branch=branch, base=base, repo_path=repo_path,
                                             allow_dirty_primary=allow_dirty_primary, **pinned_options)
        if worktree.returncode != 0:
            raise rules.worktree_failure(worktree.returncode, worktree.stderr, worktree.stdout)
        if worktree.stderr.strip():
            warn(worktree.stderr.rstrip())
        fields = rules.parse_worktree_output(worktree.stdout)
        branch, base = fields["branch"], fields["base"]
        worktree_path = Path(fields["worktree"])
        if pin is not None and (pinned_request != (branch, base) or fields.get("created") != "yes"
                                or fields["head"] != pin[0] or worktree_path != canonical_worktree(repo, branch)):
            raise rules.SetupError("allocator did not confirm the requested fresh pinned allocation; inspect retained effects")
        verify_allocation(task, workspace, repo, repo_path, branch, worktree_path, fields.get("created"))
        secondary = is_secondary(task, repo, branch, worktree_path)
        if pin is not None and not secondary:
            raise rules.SetupError("pinned allocation cannot become the default; inspect retained effects")
        default_outcome, named_outcome, alias = ensure_aliases(task, repo, worktree_path, branch=branch,
                                                              secondary=secondary)
        kanban_updated = upsert_kanban(task, repo=repo, base=base, branch=branch)
        effects.append_trace(task, repo=repo, base=base, branch=branch, worktree_path=worktree_path,
                             default_alias_outcome=default_outcome, named_alias_outcome=named_outcome,
                             named_alias=alias, kanban_updated=kanban_updated, repo_path=repo_path)
    except (ValueError, OSError) as exc:
        raise SetupFailure(exc, repo, fields) from exc
    warn_if_ci_setup_missing(task, workspace, repo, worktree_path, base, warn)
    return SetupResult(repo, branch, base, worktree_path, task_scratch_path(task) / "source-worktree", alias)
