#!/usr/bin/env python3
"""Canonical Pivan worktree-root and collision-safe path resolution."""

from __future__ import annotations

import argparse
import hashlib
import os
import re
from pathlib import Path

DEFAULT_RELATIVE_ROOT = Path("Library/Application Support/com.pivan.app/worktrees")


def canonical_root(explicit: str | Path | None = None) -> Path:
    raw = explicit or os.environ.get("PIVAN_WORKTREE_ROOT")
    if raw:
        return Path(raw).expanduser().resolve()
    home = os.environ.get("HOME")
    if not home:
        raise ValueError("HOME is required unless an explicit worktree root is provided")
    return (Path(home).expanduser() / DEFAULT_RELATIVE_ROOT).resolve()


def normalize_segment(value: str) -> str:
    lowered = value.lower()
    normalized = re.sub(r"[^a-z0-9._-]+", "-", lowered)
    normalized = re.sub(r"-+", "-", normalized).strip("-")
    if not normalized:
        raise ValueError(f"path segment normalizes to empty: {value!r}")
    if normalized != lowered:
        digest = hashlib.sha256(value.encode("utf-8")).hexdigest()[:8]
        normalized = f"{normalized}-{digest}"
    return normalized


def repo_root(repo: str, explicit_root: str | Path | None = None) -> Path:
    return canonical_root(explicit_root) / normalize_segment(repo.removesuffix(".git"))


def worktree_path(repo: str, task_or_branch: str, explicit_root: str | Path | None = None) -> Path:
    return repo_root(repo, explicit_root) / normalize_segment(task_or_branch)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)
    subparsers.add_parser("root")
    segment_parser = subparsers.add_parser("segment")
    segment_parser.add_argument("value")
    resolve_parser = subparsers.add_parser("resolve")
    resolve_parser.add_argument("--repo", required=True)
    resolve_parser.add_argument("--task-or-branch", required=True)
    resolve_parser.add_argument("--root")
    args = parser.parse_args()
    try:
        if args.command == "root":
            print(canonical_root())
        elif args.command == "segment":
            print(normalize_segment(args.value))
        else:
            print(worktree_path(args.repo, args.task_or_branch, args.root))
    except ValueError as exc:
        parser.error(str(exc))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
