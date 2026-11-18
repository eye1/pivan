#!/usr/bin/env python3
"""Create or reuse the task's source worktree (via task-worktree), record its repository and
branch in Kanban, and add tmp/<epic>/<task>/source-worktree aliases. Prints the next git -C command."""
from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Sequence

from task_scratch import task_scratch_path, no_symlink_components
from task_source_identity import source_alias_segment
from worktree_paths import normalize_segment

CLI = "pivan-harness task-source-setup"
TASK_RE = re.compile(r"^T(?!0000)[0-9]{4}-")
EPIC_RE = re.compile(r"^E\d{4}-")
REPO_ROW_RE = re.compile(r"^ {0,3}\|\s*\*\*Repo\*\*\s*\|\s*`([^`]+)`\s*\|.*$")
SOURCE_ROW_RE = re.compile(r"^ {0,3}\|\s*Source\s*\|\s*`([^`]+)`\s*:\s*`[^`]+`\s*\|\s*$")
REPO_NAME_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
FENCE_RE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
OUTPUT_FIELD_RE = re.compile(r"^\s*(Branch|Base|Worktree|HEAD|Created):\s+(.+?)\s*$")


class SetupError(ValueError):
    """Raised for expected setup failures."""


def fail(message: str) -> None:
    raise SetupError(message)


def workspace_root() -> Path:
    raw = os.environ.get("PIVAN_WORKSPACE_ROOT")
    if raw:
        workspace = Path(raw).expanduser().resolve()
        if (workspace / "AGENTS.md").is_file() and (workspace / "README.md").is_file() and (workspace / "epics").is_dir():
            return workspace
    fail("selected Pivan workspace is unavailable; invoke through pivan-harness --workspace <path>")


def resolve_task_path(raw: str, workspace: Path) -> Path:
    requested = Path(raw).expanduser()
    if not requested.is_absolute():
        requested = workspace / requested
    try:
        task_path = requested.resolve(strict=True)
    except OSError as exc:
        fail(f"task path does not exist: {raw}")
    if not task_path.is_dir():
        fail(f"task path is not a directory: {raw}")
    if not TASK_RE.match(task_path.name):
        fail(f"task path must be a TNNNN task directory: {task_path}")
    if not EPIC_RE.match(task_path.parent.name):
        fail(f"task parent must be an E000N epic directory: {task_path.parent}")
    if not (task_path / "checklist.md").is_file():
        fail(f"task path is missing checklist.md: {task_path}")
    try:
        task_path.relative_to(workspace.resolve())
    except ValueError:
        fail(f"task path is outside the selected workspace: {task_path}")
    try:
        task_scratch_path(task_path, workspace)
    except ValueError as exc:
        fail(str(exc))
    return task_path


def repos_from_catalog(epic_path: Path) -> list[str]:
    catalog = epic_path / "repos.md"
    if not catalog.is_file():
        return []
    repos: list[str] = []
    fence: str | None = None
    for line in catalog.read_text(encoding="utf-8").splitlines():
        if fence is not None:
            if re.fullmatch(r" {0,3}" + re.escape(fence[0]) + "{" + str(len(fence)) + r",}\s*", line):
                fence = None
            continue
        opening = FENCE_RE.match(line)
        if opening:
            fence = opening.group(1)
            continue
        # Only declared logical identities count; the compact clone cell is inert.
        match = REPO_ROW_RE.fullmatch(line) or SOURCE_ROW_RE.fullmatch(line)
        if match:
            repo = match.group(1).strip().removesuffix(".git")
            if REPO_NAME_RE.fullmatch(repo) and ".." not in repo and repo not in repos:
                repos.append(repo)
    return repos


def resolve_repo(task_path: Path, explicit_repo: str | None) -> str:
    if explicit_repo:
        repo = explicit_repo.strip().removesuffix(".git")
        if not repo:
            fail("--repo must be nonempty")
        return repo
    repos = repos_from_catalog(task_path.parent)
    if len(repos) == 1:
        return repos[0]
    if not repos:
        fail(f"could not resolve a source repo from {task_path.parent / 'repos.md'}; pass --repo <name>")
    fail(
        "source repo is ambiguous in epic repos.md "
        f"({', '.join(repos)}); pass --repo <name>"
    )


def runtime_root() -> Path:
    raw = os.environ.get("PIVAN_HARNESS_RUNTIME_ROOT")
    if raw:
        return Path(raw).expanduser().resolve()
    return Path(__file__).resolve().parents[1]


def worktree_helper() -> Path:
    override = os.environ.get("PIVAN_TASK_WORKTREE_HELPER")
    if override:
        return Path(override).expanduser().resolve()
    return runtime_root() / "agent" / "rh-task-worktree.sh"


def trace_helper() -> Path:
    return runtime_root() / "agent" / "rh-trace.py"


def run_task_worktree(
    *,
    task_path: Path,
    workspace: Path,
    repo: str,
    branch: str | None,
    base: str,
    repo_path: str | None = None,
    allow_dirty_primary: bool = False,
) -> dict[str, str]:
    helper = worktree_helper()
    if not helper.is_file():
        fail(f"task-worktree helper is unavailable: {helper}")
    command = ["/bin/bash", str(helper), "--repo", repo, "--harness-root", str(workspace), "--base", base]
    if repo_path is not None:
        command.extend(["--repo-path", repo_path])
    command.extend(["--task", str(task_path)])
    if branch:
        command.extend(["--branch", branch])
    if allow_dirty_primary:
        command.append("--allow-dirty-primary")
    completed = subprocess.run(
        command,
        cwd=str(workspace),
        env={**os.environ, "PIVAN_TASK_PATH": str(task_path), "PIVAN_WORKSPACE_ROOT": str(workspace)},
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if completed.returncode != 0:
        stderr = completed.stderr.strip()
        stdout = completed.stdout.strip()
        detail = stderr or stdout or f"exit {completed.returncode}"
        if stdout and stderr:
            detail += "\nResolved allocator facts (effects may be partial; inspect exact target before retry):\n" + stdout[-4000:]
        fail(f"task-worktree failed: {detail}")

    # Preserve canonical preflight diagnostics even on successful delegation.
    if completed.stderr.strip():
        print(completed.stderr.rstrip(), file=sys.stderr)
    fields: dict[str, str] = {}
    for line in completed.stdout.splitlines():
        match = OUTPUT_FIELD_RE.match(line)
        if not match:
            continue
        key = match.group(1).lower()
        value = match.group(2).strip()
        if key == "base":
            value = value.split(" ", 1)[0]
        fields[key] = value
    missing = [key for key in ("branch", "base", "worktree", "head") if key not in fields]
    if missing:
        fail(f"task-worktree output did not include required fields: {', '.join(missing)}")
    return fields


def ensure_symlink_alias(alias: Path, target: Path) -> str:
    if alias.is_symlink():
        current = Path(os.readlink(alias))
        if current == target:
            return "reused existing alias"
        fail(f"alias already points elsewhere: {alias} -> {current}; reconcile the exact allocation")
    if alias.exists():
        fail(f"alias path already exists and is not a symlink: {alias}")
    alias.symlink_to(target, target_is_directory=True)
    return "created alias"


def ensure_aliases(task_path: Path, repo: str, worktree_path: Path, *, branch: str,
                   secondary: bool = False) -> tuple[str, str, Path]:
    tmp_path = task_scratch_path(task_path, create=True)
    target = worktree_path.resolve(strict=True)

    named_dir = tmp_path / "source-worktrees"
    no_symlink_components(named_dir, tmp_path)
    named_dir.mkdir(exist_ok=True)
    named_alias = named_dir / source_alias_segment(repo)
    if secondary:
        allocation_dir = tmp_path / "source-allocations" / source_alias_segment(repo)
        no_symlink_components(allocation_dir, tmp_path)
        allocation_dir.mkdir(parents=True, exist_ok=True)
        selected_alias = allocation_dir / normalize_segment(branch)
        outcome = ensure_symlink_alias(selected_alias, target)
        return "left established default unchanged", outcome, selected_alias
    named_outcome = ensure_symlink_alias(named_alias, target)

    default_alias = tmp_path / "source-worktree"
    if default_alias.is_symlink():
        current = Path(os.readlink(default_alias))
        default_outcome = "reused existing alias" if current == target else "left existing alias for another repo"
    elif default_alias.exists():
        fail(f"alias path already exists and is not a symlink: {default_alias}")
    else:
        default_alias.symlink_to(target, target_is_directory=True)
        default_outcome = "created alias"

    return default_outcome, named_outcome, named_alias


def timestamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def upsert_kanban(task_path: Path, *, repo: str, base: str, branch: str) -> bool:
    path = task_path / "kanban.json"
    if not path.is_file():
        return False
    from task_completion import read_regular, replace
    expected = read_regular(path)
    if expected is None:
        fail("Kanban metadata disappeared; inspect partial allocation effects before retry")
    data = json.loads(expected)
    if not isinstance(data, dict) or data.get("schemaVersion") != 1:
        fail(f"kanban.json is malformed or not schemaVersion 1: {path}")
    repositories = data.get("repositories")
    if not isinstance(repositories, list):
        fail("kanban.json repositories must be an array")
    if any(not isinstance(item, dict) for item in repositories):
        fail("kanban.json repository entries must be objects")
    matching = [item for item in repositories if item.get("name") == repo]
    selected = [item for item in matching if item.get("featureBranch") == branch]
    if not selected and len(matching) == 1 and matching[0].get("featureBranch") is None:
        selected = matching
    if len(selected) > 1:
        fail("duplicate repository allocation branch; reconcile exact name/branch rows")
    if selected:
        selected[0].update(baseBranch=base, featureBranch=branch)
        selected[0].setdefault("deployTarget", None)
        selected[0].setdefault("pullRequests", [])
    else:
        repositories.append(
            {
                "name": repo,
                "baseBranch": base,
                "featureBranch": branch,
                "deployTarget": None,
                "pullRequests": [],
            }
        )
    if isinstance(data.get("scheduler"), dict):
        data["scheduler"].pop("deadline", None)
    data["lastUpdated"] = timestamp()
    replace(path, expected, json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    return True


def append_trace(
    task_path: Path,
    *,
    repo: str,
    base: str,
    branch: str,
    worktree_path: Path,
    default_alias_outcome: str,
    named_alias_outcome: str,
    named_alias: Path,
    kanban_updated: bool,
    repo_path: str | None = None,
) -> None:
    helper = trace_helper()
    if not helper.is_file():
        fail(f"trace helper is unavailable: {helper}")
    bullets = [
        f"Source setup resolved repo {repo}, branch {branch}, base {base}.",
        f"Source worktree is {worktree_path}; root scratch default alias {named_alias.parent.parent / 'source-worktree'} {default_alias_outcome}; named alias {named_alias} {named_alias_outcome}.",
        "Kanban repository metadata refreshed." if kanban_updated else "Kanban repository metadata skipped because kanban.json is absent.",
        f"Next: use git -C {shlex.quote(str(named_alias))} status --short --branch for this repo; one-repo tasks may also use $PIVAN_SOURCE_WORKTREE with the updated runtime.",
    ]
    if repo_path is not None:
        bullets.insert(1, f"Explicit primary checkout: {repo_path}.")
    command = [
        sys.executable,
        str(helper),
        "append",
        str(task_path / "trace.md"),
        "--note",
        "Task source setup",
    ]
    for bullet in bullets:
        command.extend(["--bullet", bullet])
    completed = subprocess.run(
        command,
        cwd=str(workspace_root()),
        env=os.environ.copy(),
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if completed.returncode != 0:
        fail(f"trace append failed: {(completed.stderr or completed.stdout).strip()}")


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog=CLI, description=__doc__)
    root.add_argument("task_path", help="canonical task directory containing checklist.md")
    root.add_argument("--repo", help="source repository name; required with --repo-path or when repos.md is missing/ambiguous")
    root.add_argument("--repo-path", help="explicit absolute primary checkout; requires --repo and retains task-worktree safeguards")
    root.add_argument("--branch", help="select/create an independent allocation by literal feature branch; existing defaults stay unchanged")
    root.add_argument("--base", help="base ref for the new branch (default: saved repository base or origin/main)")
    root.add_argument("--allow-dirty-primary", action="store_true",
                      help="accept classified unrelated task-state changes in the primary checkout; unexplained changes still stop")
    return root


def setup(argv: Sequence[str] | None = None) -> int:
    args = parser().parse_args(argv)
    try:
        workspace = workspace_root()
        task_path = resolve_task_path(args.task_path, workspace)
        if args.repo_path is not None:
            if not args.repo or not args.repo.strip():
                fail("--repo-path requires explicit --repo <name>")
            if not args.repo_path or not Path(args.repo_path).is_absolute():
                fail("--repo-path must be a nonempty absolute path")
        from task_resource_fence import invalidate
        invalidate(workspace, task_path)
        repo = resolve_repo(task_path, args.repo)
        base = args.base
        if (task_path / "kanban.json").is_symlink():
            fail("redirected source repository metadata")
        if base is None:
            metadata_path = task_path / "kanban.json"
            if metadata_path.is_symlink():
                fail("redirected source repository metadata")
            metadata = json.loads(metadata_path.read_text()) if metadata_path.is_file() else {}
            if not isinstance(metadata, dict):
                fail("malformed current source repository metadata")
            records = metadata.get("repositories", [])
            if not isinstance(records, list) or any(not isinstance(record, dict) for record in records):
                fail("malformed current source repository metadata")
            selected = [record for record in records if record.get("name") == repo]
            if args.branch:
                selected = [record for record in selected if record.get("featureBranch") == args.branch]
            elif len(selected) > 1:
                # Default setup will resolve the corroborated alias; its saved
                # base belongs to that allocation, not every row with this name.
                alias = task_scratch_path(task_path) / "source-worktrees" / source_alias_segment(repo)
                if not alias.is_symlink():
                    alias = task_scratch_path(task_path) / "source-worktree"
                if alias.is_symlink():
                    target = Path(os.readlink(alias))
                    selected = [record for record in selected
                                if target.name == normalize_segment(record.get("featureBranch") or "")]
                if len(selected) != 1:
                    fail("ambiguous source default; select an allocation with --branch <literal-branch>")
            saved_bases = [record.get("baseBranch") for record in selected
                           if record.get("baseBranch") is not None]
            if any(not isinstance(value, str) or not value for value in saved_bases) or len(set(saved_bases)) > 1:
                fail("contradictory/malformed established repository bases; reconcile before allocation")
            base = saved_bases[0] if saved_bases else "origin/main"
        fields = run_task_worktree(
            task_path=task_path,
            workspace=workspace,
            repo=repo,
            branch=args.branch,
            base=base,
            repo_path=args.repo_path,
            allow_dirty_primary=args.allow_dirty_primary,
        )
        branch = fields["branch"]
        base = fields["base"]
        worktree_path = Path(fields["worktree"])
        if fields.get("created") in ("yes", "no"):
            from task_worktree_owner import claim_new
            claim_new(worktree_path, task_path, created=fields["created"] == "yes")
            from task_worktree_owner import git
            from task_source_identity import established_branch
            from repository_paths import repository_path
            primary = Path(args.repo_path).resolve() if args.repo_path else repository_path(repo)
            if (git(worktree_path, "branch", "--show-current") != branch
                    or established_branch(task_path, workspace, repo, primary, branch) != branch):
                fail("selected allocation identity changed after Git; preserve partial effects and reconcile exact branch")
        metadata_path = task_path / "kanban.json"
        records = json.loads(metadata_path.read_text()).get("repositories", []) if metadata_path.is_file() else []
        matching = [record for record in records if record.get("name") == repo and record.get("featureBranch")]
        default_alias = task_scratch_path(task_path) / "source-worktrees" / source_alias_segment(repo)
        secondary = bool(matching and (len(matching) > 1 or matching[0]["featureBranch"] != branch))
        if matching and default_alias.is_symlink():
            secondary = Path(os.readlink(default_alias)) != worktree_path
        elif matching:
            root_alias = task_scratch_path(task_path) / "source-worktree"
            if root_alias.is_symlink() and Path(os.readlink(root_alias)) == worktree_path:
                secondary = False
        default_alias_outcome, named_alias_outcome, named_alias = ensure_aliases(
            task_path, repo, worktree_path, branch=branch, secondary=secondary)
        kanban_updated = upsert_kanban(task_path, repo=repo, base=base, branch=branch)
        append_trace(
            task_path,
            repo=repo,
            base=base,
            branch=branch,
            worktree_path=worktree_path,
            default_alias_outcome=default_alias_outcome,
            named_alias_outcome=named_alias_outcome,
            named_alias=named_alias,
            kanban_updated=kanban_updated,
            repo_path=args.repo_path,
        )
    except (ValueError, OSError) as exc:
        if "fields" in locals():
            print(f"{CLI}: allocation effect retained: repo={repo}, branch={fields['branch']}, "
                  f"worktree={fields['worktree']}, created={fields.get('created', 'unknown')}; "
                  "aliases/metadata/trace may be partial; inspect before retrying this exact selection", file=sys.stderr)
        print(f"{CLI}: {exc}", file=sys.stderr)
        return 1

    alias = task_scratch_path(task_path) / "source-worktree"
    print("Pivan task source setup ready.")
    print(f"  Repository: {repo}")
    if args.repo_path is not None:
        print(f"  Primary:    {args.repo_path}")
    print(f"  Worktree:   {worktree_path}")
    print(f"  Branch:     {branch}")
    print(f"  Base:       {base}")
    print(f"  Alias:      {alias}")
    print(f"  Named alias:{' ' * 2}{named_alias}")
    print("")
    print("Next command:")
    print(f'  git -C {shlex.quote(str(named_alias))} status --short --branch')
    print(f'  # Select again: {CLI} {shlex.quote(str(task_path))} --repo {shlex.quote(repo)} --branch {shlex.quote(branch)}')
    print('  # PIVAN_SOURCE_* exports retain the established repository default, not this selection.')
    if not os.environ.get("PIVAN_TASK_PATH"):
        print(f"  git -C {shlex.quote(str(named_alias))} status --short --branch")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser().parse_args(argv)  # Help/argument errors retain their read-only behavior.
    from task_resource_fence import admission
    try:
        workspace = workspace_root()
        task = resolve_task_path(parser().parse_args(argv).task_path, workspace)
        from task_scratch_categories import scratch_lease
        with admission(workspace), scratch_lease(task, workspace, operation="source setup"):
            return setup(argv)
    except (OSError, ValueError, RuntimeError) as exc:
        print(f"{CLI}: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
