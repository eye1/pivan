from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

from agent.task_ids import canonical_evidence_ids
from audit_probes import lsof_output, read_status, run
from repository_paths import repository_path
from audit_rules import WorktreeTaskReference, parse_worktree_cwds, relative_path, task_ids_for_needles


def worktree_roots(app_root: Path, legacy_root: Path) -> list[Path]:
    roots: list[Path] = []
    for root in (app_root, legacy_root):
        resolved = root.resolve() if root.exists() else root
        if not any((candidate.resolve() if candidate.exists() else candidate) == resolved for candidate in roots):
            roots.append(root)
    return roots


def discover_worktrees(root: Path, legacy_root: Path) -> list[tuple[str, Path]]:
    if not root.exists():
        return []
    found: list[tuple[str, Path]] = []
    is_legacy = root.resolve() == legacy_root.resolve()
    for repo_dir in sorted(p for p in root.iterdir() if p.is_dir()):
        for candidate in sorted(repo_dir.iterdir()):
            if candidate.is_dir():
                found.append((repo_dir.name, candidate))
            elif is_legacy and candidate.name != ".metadata_never_index":
                found.append((repo_dir.name, candidate))
    return found


def primary_repo_for(workspace: Path, repo_name: str) -> Path | None:
    if repo_name == workspace.name or repo_name == "pivan-workspace":
        return workspace
    candidate = repository_path(repo_name)
    if candidate.exists():
        return candidate
    return None


def has_git_marker(path: Path) -> bool:
    return (path / ".git").exists()


def resolves_to_checkout(path: Path) -> bool:
    top_level = run(["git", "rev-parse", "--show-toplevel"], cwd=path)
    return top_level.code == 0 and Path(top_level.stdout).resolve() == path.resolve()


def git_branch(path: Path) -> str | None:
    res = run(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=path)
    if res.code != 0:
        return None
    return res.stdout or None


def git_status(path: Path) -> tuple[bool, list[str], list[str], list[str]]:
    res = run(
        ["git", "status", "--porcelain=v1", "--untracked-files=all", "--ignored=matching"],
        cwd=path,
    )
    if res.code != 0:
        return False, [f"git status failed: {res.stderr or res.stdout}"], [], []
    tracked: list[str] = []
    untracked: list[str] = []
    ignored: list[str] = []
    for line in res.stdout.splitlines():
        if line.startswith("??"):
            untracked.append(line[3:])
        elif line.startswith("!!"):
            ignored.append(line[3:])
        elif line:
            tracked.append(line)
    return not tracked and not untracked, tracked, untracked, ignored


def git_upstream(path: Path) -> str | None:
    res = run(["git", "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], cwd=path)
    if res.code != 0:
        return None
    return res.stdout or None


def git_head(path: Path) -> str | None:
    res = run(["git", "rev-parse", "HEAD"], cwd=path)
    if res.code != 0:
        return None
    return res.stdout or None


def git_ahead_behind(path: Path) -> tuple[int | None, int | None]:
    res = run(["git", "rev-list", "--left-right", "--count", "@{u}...HEAD"], cwd=path)
    if res.code != 0:
        return None, None
    try:
        behind_raw, ahead_raw = res.stdout.split()
        return int(behind_raw), int(ahead_raw)
    except (TypeError, ValueError):
        return None, None


def registered_worktree(base_repo: Path | None, path: Path) -> bool:
    if base_repo is None:
        return False
    res = run(["git", "worktree", "list", "--porcelain"], cwd=base_repo)
    if res.code != 0:
        return False
    target = path.resolve()
    for line in res.stdout.splitlines():
        if not line.startswith("worktree "):
            continue
        candidate = Path(line[9:])
        try:
            candidate = candidate.resolve()
        except OSError:
            pass
        if candidate == target:
            return True
    return False


def directory_size_kib(path: Path) -> int | None:
    res = run(["du", "-sk", str(path)], timeout=30)
    if res.code != 0:
        return None
    try:
        return int(res.stdout.split()[0])
    except (IndexError, ValueError):
        return None


def local_remote_branch_state(path: Path, branch: str | None) -> str:
    if not branch or branch == "HEAD":
        return "unknown"
    res = run(["git", "show-ref", "--verify", "--quiet", f"refs/remotes/origin/{branch}"], cwd=path)
    if res.code == 0:
        return "present-local-ref"
    if res.code == 1:
        return "absent-local-ref"
    return "unknown"


def pr_state(path: Path, branch: str | None) -> tuple[str, str | None]:
    if not branch or branch == "HEAD" or not shutil.which("gh"):
        return "unknown", None
    res = run(
        [
            "gh",
            "pr",
            "list",
            "--head",
            branch,
            "--state",
            "all",
            "--limit",
            "5",
            "--json",
            "number,state,url",
        ],
        cwd=path,
        timeout=20,
    )
    if res.code != 0:
        return "unknown", None
    try:
        items = json.loads(res.stdout or "[]")
    except json.JSONDecodeError:
        return "unknown", None
    if not items:
        return "none", None
    priority = {"OPEN": 0, "MERGED": 1, "CLOSED": 2}
    item = sorted(items, key=lambda row: priority.get(row.get("state", ""), 9))[0]
    return str(item.get("state") or "unknown"), item.get("url")


def process_cwds() -> tuple[dict[str, list[str]], str | None]:
    output, error = lsof_output(["-Fn", "-d", "cwd"], "lsof process scan failed")
    return parse_worktree_cwds(output), error


def pids_under(path: Path, cwd_map: dict[str, list[str]]) -> list[str]:
    prefix = str(path.resolve())
    pids: set[str] = set()
    for cwd, cwd_pids in cwd_map.items():
        try:
            resolved = str(Path(cwd).resolve())
        except OSError:
            resolved = cwd
        if resolved == prefix or resolved.startswith(prefix + os.sep):
            pids.update(cwd_pids)
    return sorted(pids, key=lambda value: int(value) if value.isdigit() else value)


def process_commands(pids: list[str]) -> dict[str, str]:
    commands: dict[str, str] = {}
    for pid in pids:
        res = run(["ps", "-p", pid, "-o", "command="], timeout=5)
        commands[pid] = res.stdout if res.code == 0 and res.stdout else "(command unavailable)"
    return commands


def task_references(workspace: Path, needles: set[str]) -> list[WorktreeTaskReference]:
    ids = task_ids_for_needles(needles)
    refs: list[WorktreeTaskReference] = []
    epic_root = workspace / "epics"
    if not epic_root.exists():
        return refs
    for task_id in sorted(canonical_evidence_ids(workspace, ids)):
        for task_dir in epic_root.glob(f"E*-*/{task_id}-*/"):
            checklists = sorted(task_dir.glob("v*/checklist.md"))
            checklist = checklists[-1] if checklists else None
            status = read_status(checklist) if checklist else "unknown"
            locked = (task_dir / ".lock").exists()
            mentions = False
            for state_file in task_dir.glob("v*/*.md"):
                try:
                    text = state_file.read_text(errors="ignore")
                except OSError:
                    continue
                if any(needle and needle in text for needle in needles):
                    mentions = True
                    break
            refs.append(WorktreeTaskReference(task_id, relative_path(task_dir, workspace), status, locked, mentions))
    return refs


def resolved_target(path: Path) -> str:
    return str(path.resolve())


def local_branch_exists(base_repo: Path, branch: str) -> bool:
    res = run(["git", "show-ref", "--verify", "--quiet", f"refs/heads/{branch}"], cwd=base_repo)
    return res.code == 0
