from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import repository_paths
import worktree_paths
from friction_read_paths import ReadPathRoots
from friction_scan_rules import DEFAULT_FRICTION_GLOB

EPIC_REPOS_GLOB = "epics/E[0-9][0-9][0-9][0-9]-*/repos.json"


def encode_workspace_root(workspace_root: Path) -> str:
    abs_path = os.path.abspath(str(workspace_root))
    return "--" + abs_path.lstrip("/").replace("/", "-") + "--"


def discover_session_dir(workspace_root: Path, pi_root: Path) -> Path | None:
    if not pi_root.is_dir():
        return None
    encoded = encode_workspace_root(workspace_root)
    direct = pi_root / encoded
    if direct.is_dir():
        return direct
    abspath = os.path.abspath(str(workspace_root))
    decoded_target = abspath.lstrip("/")
    for entry in sorted(pi_root.iterdir()):
        if not entry.is_dir() or not entry.name.endswith("--"):
            continue
        inner = entry.name.strip("-")
        if inner == decoded_target.replace("/", "-"):
            return entry
    return None


def iter_session_files(session_dir: Path, limit: int) -> list[Path]:
    files = [p for p in session_dir.glob("*.jsonl") if p.is_file()]
    files.sort(key=lambda p: (p.stat().st_mtime, p.name), reverse=True)
    return files[:limit]


def load_rows(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8", errors="replace") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(obj, dict):
                rows.append(obj)
    return rows


def discover_friction_files(workspace_root: Path, glob_pattern: str = DEFAULT_FRICTION_GLOB) -> list[Path]:
    if not glob_pattern:
        return []
    files = [p for p in workspace_root.glob(glob_pattern) if p.is_file()]
    return sorted(files, key=lambda p: str(p.relative_to(workspace_root)))


def read_friction_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def _optional_root(resolve) -> Path | None:
    try:
        return resolve()
    except ValueError:
        return None


def epic_single_repos(workspace_root: Path) -> dict[str, str]:
    result: dict[str, str] = {}
    for path in sorted(workspace_root.glob(EPIC_REPOS_GLOB)):
        try:
            repositories = json.loads(path.read_text(encoding="utf-8")).get("repositories") or []
        except (OSError, ValueError, AttributeError):
            continue
        names = [r.get("name") for r in repositories if isinstance(r, dict) and isinstance(r.get("name"), str)]
        if len(names) == 1:
            result[path.parent.name[:5]] = names[0]
    return result


def read_path_roots(workspace_root: Path) -> ReadPathRoots:
    home = os.environ.get("HOME")
    return ReadPathRoots(
        workspace=workspace_root,
        repositories=_optional_root(repository_paths.canonical_root),
        worktrees=_optional_root(worktree_paths.canonical_root),
        home=Path(home) if home else None,
        epic_repos=epic_single_repos(workspace_root),
    )
