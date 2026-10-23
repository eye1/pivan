#!/usr/bin/env python3
"""Explicit task-local workspace content persistence; no network effects."""
from __future__ import annotations

import argparse
import os
from pathlib import Path

import task_completion
import task_content
from task_scratch import task_workspace


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("status", "commit"))
    parser.add_argument("task", type=Path, help="absolute canonical task directory")
    args = parser.parse_args(argv)
    try:
        task = args.task
        if not task.is_absolute() or task.resolve() != task:
            raise ValueError("Use an absolute canonical task directory, without symlink/traversal aliases.")
        workspace = task_workspace(task, os.environ.get("PIVAN_WORKSPACE_ROOT"))
        if args.action == "commit":
            head = task_content.commit(task, workspace)
            print("RESULT: committed " + head if head else "RESULT: no-op; task content is already committed locally")
        else:
            with task_completion.task_writer(task, workspace), task_content.index_lock(workspace, task=task, purpose="content-status") as (index, _, _):
                view = task_content.inspect(task, workspace, index)
                print("Uncommitted: " + (task_content.describe(view.dirty) or "none"))
                print("Ignored/untracked: " + (task_content.describe(view.excluded) or "none"))
                print("RESULT: dirty" if view.dirty or view.excluded else "RESULT: clean; local HEAD " + view.head.decode())
        print("Local retention only; remote publication was not checked (no network). "
              "Unpublished content commits are not eligible for automatic operational sync. "
              "Review and publish through an explicit feature-worktree/PR, then reconcile primary main: "
              "docs/git-workflows.md#retained-content-publication-and-primary-reconciliation. "
              "Do not push deliverables directly to main or reset/stash unrelated work.")
        return 0
    except (OSError, ValueError, RuntimeError) as error:
        print("RESULT: refused; " + str(error))
        return 3


if __name__ == "__main__":
    raise SystemExit(main())
