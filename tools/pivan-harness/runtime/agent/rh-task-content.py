#!/usr/bin/env python3
"""Retired task-content command: no copying, Git mutation or network effects."""
from __future__ import annotations

import argparse
import os
from pathlib import Path

from task_scratch import task_workspace


def main(argv=None):
    parser = argparse.ArgumentParser(prog="pivan-harness task-content", description=__doc__)
    parser.add_argument("action", choices=("status", "commit"))
    parser.add_argument("task", type=Path, help="absolute canonical task directory")
    args = parser.parse_args(argv)
    try:
        task = args.task
        if not task.is_absolute() or task.resolve() != task:
            raise ValueError("Use an absolute canonical task directory, without symlink/traversal aliases.")
        workspace = task_workspace(task, os.environ.get("PIVAN_WORKSPACE_ROOT"))
        destination = workspace / "artifacts" / task.parent.name[:5] / task.name[:5]
        print(f"RESULT: retired; task-content no longer inspects or commits attachments. Use {destination}/ for retained task inputs and outputs.")
        print("No files were copied or changed; no Git or network action occurred. Legacy content remains readable. "
              "Artifacts are local-only and are not protected by Git sync. "
              "Existing local-ahead content commits still require explicit reviewed reconciliation: "
              "docs/git-workflows.md#retained-content-publication-and-primary-reconciliation.")
        return 3
    except (OSError, ValueError, RuntimeError) as error:
        print("RESULT: refused; " + str(error))
        return 3


if __name__ == "__main__":
    raise SystemExit(main())
