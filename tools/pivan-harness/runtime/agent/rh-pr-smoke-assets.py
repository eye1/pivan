#!/usr/bin/env python3
"""Promote reviewed images in an explicitly selected source Git worktree.

Usage: pivan-harness pr-smoke-assets --source-worktree PATH [asset arguments...]
Relative screenshot paths are relative to PATH. --repo remains a GitHub slug.
"""
from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    implementation = Path(__file__).with_name("pr-smoke-assets.sh")
    if args in (["--help"], ["-h"]):
        print(__doc__, flush=True)
        return subprocess.run(["/bin/bash", str(implementation), "--help"], check=False).returncode
    if len(args) < 2 or args[0] != "--source-worktree":
        raise SystemExit("pr-smoke-assets: supply --source-worktree <absolute Git worktree root> before asset arguments")
    source = Path(args[1])
    if not source.is_absolute() or not source.is_dir():
        raise SystemExit("pr-smoke-assets: --source-worktree must be an existing absolute Git worktree root")
    source = source.resolve()
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    if source == workspace:
        raise SystemExit("pr-smoke-assets: select the source worktree, not the control workspace")
    probe = subprocess.run(
        ["git", "-C", str(source), "rev-parse", "--show-toplevel"],
        text=True, capture_output=True, check=False,
    )
    if probe.returncode or Path(probe.stdout.strip()).resolve() != source:
        raise SystemExit("pr-smoke-assets: --source-worktree must identify the Git root, not a nested directory or non-repository")
    return subprocess.run(["/bin/bash", str(implementation), *args[2:]], cwd=source, check=False).returncode


if __name__ == "__main__":
    raise SystemExit(main())
