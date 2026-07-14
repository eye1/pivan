#!/usr/bin/env python3
"""Canonical Pivan primary-repository root and path resolution."""

from __future__ import annotations

import argparse
import os
from pathlib import Path

from worktree_paths import normalize_segment

DEFAULT_RELATIVE_ROOT = Path("Library/Application Support/com.pivan.app/repositories")


def canonical_root(explicit: str | Path | None = None) -> Path:
    raw = explicit or os.environ.get("PIVAN_REPOSITORIES_ROOT")
    if raw:
        return Path(raw).expanduser().resolve()
    home = os.environ.get("HOME")
    if not home:
        raise ValueError("HOME is required unless an explicit repositories root is provided")
    return (Path(home).expanduser() / DEFAULT_RELATIVE_ROOT).resolve()


def repository_path(repo: str, explicit_root: str | Path | None = None) -> Path:
    return canonical_root(explicit_root) / normalize_segment(repo.removesuffix(".git"))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)
    root_parser = subparsers.add_parser("root")
    root_parser.add_argument("--root")
    resolve_parser = subparsers.add_parser("resolve")
    resolve_parser.add_argument("--repo", required=True)
    resolve_parser.add_argument("--root")
    args = parser.parse_args()
    try:
        if args.command == "root":
            print(canonical_root(args.root))
        else:
            print(repository_path(args.repo, args.root))
    except ValueError as exc:
        parser.error(str(exc))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
