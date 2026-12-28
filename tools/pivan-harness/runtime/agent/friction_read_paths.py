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


READ_COVERAGE = (
    "Per-path characters and sessions are from successful read results only. "
    "Command output is not attributed to files; context loaded at session start is not measured."
)


def _read_group(path: str) -> str:
    path = path.split(":", 1)[-1].lower()
    parts = path.split("/")
    if set(parts) & {"skills", "harness-skills", "prompts", "harness-prompts"}:
        return "skills/prompts"
    if path.startswith("epics/") and any(re.fullmatch(r"t\d{4}-.+", part) for part in parts[2:-1]):
        return "task files"
    suffix = posixpath.splitext(path)[1]
    if "docs" in parts[:-1] or suffix in {".md", ".mdx", ".rst", ".adoc"}:
        return "docs"
    if suffix in {".py", ".rs", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".sh", ".css", ".html", ".sql"}:
        return "code"
    return "other read files"


@dataclass
class ReadMetrics:
    roots: ReadPathRoots | None
    calls: Counter[str] = field(default_factory=Counter)
    returned_chars: Counter[str] = field(default_factory=Counter)
    output_chars: Counter[str] = field(default_factory=Counter)
    pending: dict[str, str] = field(default_factory=dict)

    def record_read(self, call_id: str | None, raw_path: str) -> None:
        path = normalize_read_path(raw_path, self.roots) if self.roots else raw_path
        self.calls[path] += 1
        if isinstance(call_id, str) and call_id:
            self.pending[call_id] = path

    def record_result(self, tool: str | None, call_id: str | None, is_error: bool | None, chars: int) -> None:
        group = "command output" if tool == "bash" else "other tool output"
        if tool == "read" and isinstance(call_id, str):
            path = self.pending.pop(call_id, None)
            if path is not None and not is_error:
                self.returned_chars[path] += chars
                group = _read_group(path)
        self.output_chars[group] += chars


@dataclass(frozen=True)
class ReadHotspot:
    path: str
    reads: int
    returned_chars: int
    sessions: int


def rank_read_hotspots(sessions: list[ReadMetrics], roots: ReadPathRoots, limit: int) -> list[ReadHotspot]:
    calls: Counter[str] = Counter()
    chars: Counter[str] = Counter()
    session_counts: Counter[str] = Counter()
    for session in sessions:
        for path, count in session.calls.items():
            calls[normalize_read_path(path, roots)] += count
        seen = set()
        for path, count in session.returned_chars.items():
            key = normalize_read_path(path, roots)
            chars[key] += count
            seen.add(key)
        session_counts.update(seen)
    ordered = sorted(calls, key=lambda p: (-chars[p], -calls[p], p))
    return [ReadHotspot(p, calls[p], chars[p], session_counts[p]) for p in ordered[:max(0, limit)]]


def tool_output_shares(sessions: list[ReadMetrics]) -> dict[str, dict[str, int | float]]:
    counts: Counter[str] = Counter()
    for session in sessions:
        counts.update(session.output_chars)
    total = sum(counts.values())
    if not total:
        return {}
    return {group: {"chars": count, "percent": round(100 * count / total, 1)}
            for group, count in counts.most_common() if count}


def format_tool_activity(calls: dict[str, int], hotspots: list[ReadHotspot],
                         shares: dict[str, dict[str, int | float]], *, markdown: bool = False) -> list[str]:
    call_rows = sorted(calls.items(), key=lambda kv: (-kv[1], kv[0]))
    if markdown:
        return [
            "## Calls by tool", "", "| Tool | Count |", "|---|---|",
            *(f"| {tool or '(unknown)'} | {count} |" for tool, count in call_rows), "",
            "## Top read hotspots", "", READ_COVERAGE, "",
            "| Path | Reads | Returned chars | Sessions |", "|---|---:|---:|---:|",
            *(f"| `{row.path}` | {row.reads} | {row.returned_chars} | {row.sessions} |" for row in hotspots), "",
            *(f"- {group}: {data['chars']} chars ({data['percent']}% of tool text)" for group, data in shares.items()),
        ]
    return [
        "Calls by tool:", *(f"  {count:>5}  {tool or '(unknown)'}" for tool, count in call_rows), "",
        "Top read hotspots:", READ_COVERAGE,
        "     Reads  Returned chars   Sessions  Path" if hotspots else "  (none)",
        *(f"  {row.reads:>8}  {row.returned_chars:>14}  {row.sessions:>9}  {row.path}" for row in hotspots), "",
        *(f"  {group}: {data['chars']} chars ({data['percent']}% of tool text)" for group, data in shares.items()),
    ]
