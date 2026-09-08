#!/usr/bin/env python3
"""Plan/apply/recover reviewed, offline four-digit task-ID migrations."""

from __future__ import annotations

import argparse
import fcntl
import json
import sys
from pathlib import Path

from task_id_migration import MigrationError, apply, create_plan, git, recover, save_manifest


def execute(args) -> dict:
    root = args.workspace_root.resolve(strict=True)
    if args.manifest.resolve().is_relative_to(root):
        raise MigrationError("Manifest/backup must be outside the workspace being renamed")
    args.manifest.parent.mkdir(parents=True, exist_ok=True)
    # One repository lock also serializes callers using different manifests.
    # This is not a replacement for quiescing the GUI and all existing writers.
    git_common = (root / git(root, "rev-parse", "--git-common-dir").strip()).resolve()
    with (git_common / "pivan-task-id-migration.lock").open("a") as lock:
        try:
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise MigrationError("Another process owns this repository migration") from exc
        if args.apply or args.recover:
            manifest = json.loads(args.manifest.read_text())
            operation = recover if args.recover else apply
            operation(root, args.manifest, manifest, writers_paused=args.writers_paused)
        else:
            if args.manifest.exists():
                raise MigrationError("Manifest already exists; preserve the backup and choose a new path")
            classifications = json.loads(args.classifications.read_text()) if args.classifications else []
            if not isinstance(classifications, list) or any(not isinstance(rule, dict) for rule in classifications):
                raise MigrationError("Classifications must be an array of exact, fingerprinted rules")
            manifest = create_plan(root, reference_root=args.reference_root, classifications=classifications)
            save_manifest(args.manifest, manifest)
        return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace-root", required=True, type=Path)
    parser.add_argument("--manifest", required=True, type=Path, help="External backup/manifest path")
    parser.add_argument("--reference-root", type=Path, help="Selected live workspace root when preparing its reviewed feature worktree")
    parser.add_argument("--classifications", type=Path, help="Reviewed exact reference/opaque-artifact classifications with preimage SHA-256")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--apply", action="store_true")
    modes.add_argument("--recover", action="store_true")
    parser.add_argument("--writers-paused", action="store_true")
    args = parser.parse_args()
    try:
        manifest = execute(args)
        print(f"state={manifest['state']} tasks={len(manifest['tasks'])} "
              f"files={len(manifest['files'])} unresolved={len(manifest['unresolved'])}")
        print(f"manifest={args.manifest.resolve()}")
        return 1 if manifest["unresolved"] else 0
    except (OSError, ValueError, KeyError) as exc:
        print(f"migration refused: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
