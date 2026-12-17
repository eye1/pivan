from __future__ import annotations

import posixpath
import re
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

SKILL_GENERATION_RE = re.compile(r"/harness-skills/[^/]+/\.agents/skills/(.+)$")
SCRATCH_SOURCE_RE = re.compile(r"scratch\.noindex/(E\d{4})/T\d{4}/(source-worktrees?)/(.+)$")


@dataclass(frozen=True)
class ReadPathRoots:
    workspace: Path
    repositories: Path | None = None
    worktrees: Path | None = None
    home: Path | None = None
    epic_repos: dict[str, str] = field(default_factory=dict)


def _relative_to(path: str, root: Path | None) -> str | None:
    if root is None:
        return None
    prefix = str(root).rstrip("/") + "/"
    return path[len(prefix):] if path.startswith(prefix) else None


def _source_key(repo: str, rest: str) -> str:
    return f"{repo}:{rest}" if repo and rest else ""


def _workspace_key(rest: str, epic_repos: dict[str, str]) -> str:
    match = SCRATCH_SOURCE_RE.match(rest)
    if not match:
        return rest
    epic, alias, tail = match.groups()
    if alias == "source-worktrees":
        repo, _, tail = tail.partition("/")
        return _source_key(repo, tail) or rest
    return _source_key(epic_repos.get(epic, ""), tail) or rest


def normalize_read_path(path_str: str, roots: ReadPathRoots) -> str:
    if not path_str:
        return "(unknown)"
    if not path_str.startswith("/"):
        return path_str
    path = posixpath.normpath(path_str)
    worktree_rest = _relative_to(path, roots.worktrees)
    if worktree_rest is not None:
        repo, _, rest = worktree_rest.partition("/")
        return _source_key(repo, rest.partition("/")[2]) or path
    repository_rest = _relative_to(path, roots.repositories)
    if repository_rest is not None:
        repo, _, rest = repository_rest.partition("/")
        return _source_key(repo, rest) or path
    skill = SKILL_GENERATION_RE.search(path)
    if skill:
        return f"skills/{skill.group(1)}"
    workspace_rest = _relative_to(path, roots.workspace)
    if workspace_rest is not None:
        return _workspace_key(workspace_rest, roots.epic_repos)
    home_rest = _relative_to(path, roots.home)
    if home_rest is not None:
        return f"~/{home_rest}"
    return path


def rank_read_hotspots(
    sessions: list[tuple[list[tuple[str, int]], Counter[str]]], roots: ReadPathRoots, limit: int,
) -> list[tuple[str, int]]:
    shortlist_tie_order = (
        normalize_read_path(path, roots) for shortlist, _ in sessions for path, _ in shortlist
    )
    totals = Counter(dict.fromkeys(shortlist_tie_order, 0))
    for _, counts in sessions:
        for path, count in counts.items():
            totals[normalize_read_path(path, roots)] += count
    return totals.most_common(limit)
