#!/usr/bin/env python3
"""Create or reuse the task's source worktree (via task-worktree), record its repository and
branch in Kanban, and add {scratch}/<epic>/<task>/source-worktree aliases. Prints the next git -C command."""
from __future__ import annotations

import argparse
import os
import shlex
import sys
from pathlib import Path
from typing import Sequence

from caller_paths import resolve_arg
from source_setup import SetupFailure, setup
from source_setup_io import resolve_task_path, workspace_root
from task_scratch import WORKSPACE_SCRATCH_DIR

CLI = "pivan-harness task-source-setup"


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog=CLI, description=__doc__.format(scratch=WORKSPACE_SCRATCH_DIR))
    root.add_argument("task_path", type=lambda value: str(resolve_arg(value)), help="canonical task directory containing checklist.md")
    root.add_argument("--repo", help="source repository name; required with --repo-path or when repos.json is missing/ambiguous")
    root.add_argument("--repo-path", help="explicit absolute primary checkout; requires --repo and retains task-worktree safeguards")
    root.add_argument("--branch", help="select/create an independent allocation by literal feature branch; existing defaults stay unchanged")
    root.add_argument("--base", help="base ref for the new branch (default: saved repository base or origin/main)")
    root.add_argument("--allow-dirty-primary", action="store_true",
                      help="accept classified unrelated task-state changes in the primary checkout; unexplained changes still stop")
    return root


def run(argv: Sequence[str] | None) -> int:
    args = parser().parse_args(argv)
    try:
        workspace = workspace_root()
        task_path = resolve_task_path(args.task_path, workspace)
        if args.repo_path is not None:
            if not args.repo or not args.repo.strip():
                raise ValueError("--repo-path requires explicit --repo <name>")
            if not args.repo_path or not Path(args.repo_path).is_absolute():
                raise ValueError("--repo-path must be a nonempty absolute path")
    except (ValueError, OSError) as exc:
        print(f"{CLI}: {exc}", file=sys.stderr)
        return 1
    result = setup(task_path, workspace, explicit_repo=args.repo, repo_path=args.repo_path, branch=args.branch,
                   base=args.base, allow_dirty_primary=args.allow_dirty_primary,
                   warn=lambda message: print(message, file=sys.stderr))
    print("Pivan task source setup ready.")
    print(f"  Repository: {result.repo}")
    if args.repo_path is not None:
        print(f"  Primary:    {args.repo_path}")
    print(f"  Worktree:   {result.worktree_path}")
    print(f"  Branch:     {result.branch}")
    print(f"  Base:       {result.base}")
    print(f"  Alias:      {result.alias}")
    print(f"  Named alias:{' ' * 2}{result.named_alias}")
    print("")
    print("Next command:")
    status = f"  git -C {shlex.quote(str(result.named_alias))} status --short --branch"
    print(status)
    print(f'  # Select again: {CLI} {shlex.quote(str(task_path))} --repo {shlex.quote(result.repo)} --branch {shlex.quote(result.branch)}')
    print('  # PIVAN_SOURCE_* exports retain the established repository default, not this selection.')
    if not os.environ.get("PIVAN_TASK_PATH"):
        print(status)
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser().parse_args(argv)
    from task_resource_fence import admission
    try:
        workspace = workspace_root()
        task = resolve_task_path(parser().parse_args(argv).task_path, workspace)
        from task_scratch_categories import scratch_lease
        with admission(workspace), scratch_lease(task, workspace, operation="source setup"):
            try:
                return run(argv)
            except SetupFailure as exc:
                if exc.fields is not None:
                    fields = exc.fields
                    print(f"{CLI}: allocation effect retained: repo={exc.repo}, branch={fields['branch']}, "
                          f"worktree={fields['worktree']}, created={fields.get('created', 'unknown')}; "
                          "aliases/metadata/trace may be partial; inspect before retrying this exact selection", file=sys.stderr)
                print(f"{CLI}: {exc}", file=sys.stderr)
                return 1
    except (OSError, ValueError, RuntimeError) as exc:
        print(f"{CLI}: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
