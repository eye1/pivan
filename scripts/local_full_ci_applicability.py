#!/usr/bin/env python3
"""Decide whether a change requires Pivan's local full CI profile."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Applicability:
    required: bool
    reason: str
    files: tuple[str, ...]


def normalize_path(path: str) -> str:
    normalized = path.strip()
    while normalized.startswith("./"):
        normalized = normalized[2:]
    return normalized


def is_exempt_path(path: str) -> bool:
    """Return true for docs/release-note/PR-asset-only local-full-CI exemptions."""
    normalized = normalize_path(path)
    return (
        normalized.endswith(".md")
        or normalized.startswith("docs/")
        or normalized.startswith("release-notes/")
        or normalized.startswith(".github/pr-assets/")
    )


def evaluate(paths: list[str]) -> Applicability:
    files = tuple(sorted(normalize_path(path) for path in paths if path.strip()))
    if not files:
        return Applicability(
            required=False,
            reason="no changed files supplied; local full profile is not applicable",
            files=files,
        )

    impacting = tuple(path for path in files if not is_exempt_path(path))
    if impacting:
        return Applicability(
            required=True,
            reason=(
                "local full profile is required because at least one changed path is "
                "source, dependency, workflow/build/config/script, asset, or mixed scope"
            ),
            files=files,
        )

    return Applicability(
        required=False,
        reason="all changed paths are docs, release-note fragments, or PR smoke assets",
        files=files,
    )


def changed_paths_from_git(base: str, head: str) -> tuple[list[str], str | None]:
    commands = [
        ["git", "diff", "--name-only", f"{base}...{head}"],
        ["git", "diff", "--name-only", "--cached"],
        ["git", "diff", "--name-only"],
        ["git", "ls-files", "--others", "--exclude-standard"],
    ]
    files: set[str] = set()
    for command in commands:
        result = subprocess.run(
            command,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        if result.returncode != 0:
            return [], result.stderr.strip() or f"{' '.join(command)} failed"
        files.update(line for line in result.stdout.splitlines() if line)
    return sorted(files), None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", nargs="*", help="Changed paths to evaluate; defaults to git diff --name-only BASE...HEAD")
    parser.add_argument("--base", default="origin/main", help="Base ref for diff mode (default: origin/main)")
    parser.add_argument("--head", default="HEAD", help="Head ref for diff mode (default: HEAD)")
    parser.add_argument("--json", action="store_true", help="Print JSON instead of shell-friendly text")
    args = parser.parse_args(argv)

    paths = list(args.paths)
    diff_error: str | None = None
    if not paths:
        paths, diff_error = changed_paths_from_git(args.base, args.head)

    if diff_error:
        result = Applicability(
            required=True,
            reason=f"could not determine changed paths ({diff_error}); fail closed to requiring the local full profile",
            files=tuple(),
        )
    else:
        result = evaluate(paths)

    payload = {"required": result.required, "reason": result.reason, "files": list(result.files)}
    if args.json:
        print(json.dumps(payload, sort_keys=True))
    else:
        print(f"required={'true' if result.required else 'false'}")
        print(f"reason={result.reason}")
        if result.files:
            print("files:")
            for path in result.files:
                print(f"- {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
