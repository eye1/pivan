#!/usr/bin/env python3
"""List or remove tracked PR smoke screenshot assets past the retention window."""

from __future__ import annotations

import argparse
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path, PurePosixPath

ASSET_ROOT = PurePosixPath(".github/pr-assets")
UTC = timezone.utc


@dataclass(frozen=True)
class Asset:
    path: str
    last_commit: datetime


def run_git(repo: Path, args: list[str]) -> str:
    try:
        result = subprocess.run(
            ["git", "-C", str(repo), *args],
            check=True,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
    except subprocess.CalledProcessError as exc:
        message = exc.stderr.strip() or exc.stdout.strip() or str(exc)
        raise RuntimeError(message) from exc
    return result.stdout


def git_root(start: Path) -> Path:
    try:
        root = run_git(start, ["rev-parse", "--show-toplevel"]).strip()
    except RuntimeError as exc:
        raise ValueError(f"not a Git repository: {start}") from exc
    if not root:
        raise ValueError(f"could not resolve Git root from {start}")
    return Path(root)


def parse_timestamp(raw: str, label: str) -> datetime:
    value = raw.strip()
    if not value:
        raise ValueError(f"{label} must not be empty")
    if len(value) == 10 and value[4] == "-" and value[7] == "-":
        value = f"{value}T00:00:00+00:00"
    elif value.endswith("Z"):
        value = value[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError as exc:
        raise ValueError(f"invalid {label}: {raw}") from exc
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def cutoff_from_args(args: argparse.Namespace) -> datetime:
    if args.days <= 0:
        raise ValueError("--days must be greater than zero")
    if args.cutoff_date and args.as_of:
        raise ValueError("pass only one of --cutoff-date or --as-of")
    if args.cutoff_date:
        return parse_timestamp(args.cutoff_date, "--cutoff-date")
    if args.as_of:
        as_of = parse_timestamp(args.as_of, "--as-of")
    else:
        as_of = datetime.now(UTC)
    return as_of - timedelta(days=args.days)


def validate_asset_path(path: str) -> None:
    posix = PurePosixPath(path)
    if posix.is_absolute() or ".." in posix.parts:
        raise ValueError(f"unsafe asset path from Git: {path}")
    if len(posix.parts) < len(ASSET_ROOT.parts) + 1:
        raise ValueError(f"unexpected asset path outside task folders: {path}")
    if posix.parts[: len(ASSET_ROOT.parts)] != ASSET_ROOT.parts:
        raise ValueError(f"asset path escaped {ASSET_ROOT}: {path}")


def tracked_assets(repo: Path) -> list[Asset]:
    paths = [path for path in run_git(repo, ["ls-files", "--", str(ASSET_ROOT)]).splitlines() if path]
    assets: list[Asset] = []
    for path in paths:
        validate_asset_path(path)
        raw_timestamp = run_git(repo, ["log", "-1", "--format=%cI", "--", path]).strip()
        assets.append(Asset(path=path, last_commit=parse_timestamp(raw_timestamp, f"last commit for {path}")))
    return assets


def prune_empty_asset_dirs(repo: Path, removed_paths: list[str]) -> int:
    task_dirs = sorted(
        {repo / Path(*PurePosixPath(path).parts[: len(ASSET_ROOT.parts) + 1]) for path in removed_paths},
        key=lambda path: len(path.parts),
        reverse=True,
    )
    pruned = 0
    for task_dir in task_dirs:
        current = task_dir
        while current != repo / Path(*ASSET_ROOT.parts) and current.is_relative_to(repo / Path(*ASSET_ROOT.parts)):
            try:
                current.rmdir()
            except OSError:
                break
            pruned += 1
            current = current.parent
    return pruned


def remove_assets(repo: Path, expired: list[Asset]) -> tuple[int, int]:
    removed_paths: list[str] = []
    for asset in expired:
        target = repo / asset.path
        resolved = target.resolve(strict=False)
        asset_root = (repo / Path(*ASSET_ROOT.parts)).resolve(strict=False)
        if asset_root != resolved and asset_root not in resolved.parents:
            raise ValueError(f"refusing to delete outside {ASSET_ROOT}: {asset.path}")
        run_git(repo, ["rm", "-q", "--ignore-unmatch", "--", asset.path])
        removed_paths.append(asset.path)
    return len(removed_paths), prune_empty_asset_dirs(repo, removed_paths)


def format_timestamp(value: datetime) -> str:
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def print_summary(repo: Path, days: int, cutoff: datetime, total: int, expired: list[Asset], execute: bool) -> None:
    print("PR asset retention cleanup")
    print(f"Repo: {repo}")
    print(f"Asset root: {ASSET_ROOT}")
    print(f"Retention days: {days}")
    print(f"Cutoff: {format_timestamp(cutoff)}")
    print(f"Tracked assets considered: {total}")
    print(f"Expired assets: {len(expired)}")
    print(f"Mode: {'execute' if execute else 'dry-run'}")
    if expired:
        print("Expired paths:")
        for asset in expired:
            print(f"- {asset.path} ({format_timestamp(asset.last_commit)})")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--days", type=int, default=30, help="retention window in days (default: 30)")
    parser.add_argument("--as-of", help="ISO timestamp/date used with --days for deterministic cutoff")
    parser.add_argument("--cutoff-date", help="explicit ISO timestamp/date cutoff; files older than this expire")
    parser.add_argument("--execute", action="store_true", help="delete expired tracked assets")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        repo = git_root(Path.cwd())
        cutoff = cutoff_from_args(args)
        assets = tracked_assets(repo)
        expired = [asset for asset in assets if asset.last_commit < cutoff]
        print_summary(repo, args.days, cutoff, len(assets), expired, args.execute)
        if args.execute:
            removed, pruned = remove_assets(repo, expired)
            print(f"Removed assets: {removed}")
            print(f"Pruned empty directories: {pruned}")
        else:
            print("Dry run only; no files removed. Pass --execute to delete expired tracked assets.")
    except (RuntimeError, ValueError, OSError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
