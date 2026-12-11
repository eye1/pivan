from __future__ import annotations

import json
import os
import stat
from pathlib import Path
from time import monotonic, sleep

from agent.task_ids import canonical_evidence_ids
from audit_probes import lsof_output, read_status, run
from audit_rules import DEFAULT_DEV_COMMAND_PATTERNS, DevTaskReference, ProcessInfo, parse_dev_cwds, parse_lsof_listeners, parse_ps


CONFIG_NAMES = (
    ".pivan-dev-process-audit.json",
    ".rh-dev-process-audit.json",
    ".repohub-dev-process-audit.json",
)


def worktree_root() -> Path:
    return Path(os.environ.get(
        "PIVAN_WORKTREE_ROOT",
        str(Path.home() / "Library/Application Support/com.pivan.app/worktrees"),
    )).expanduser()


def relative_path(path: Path, workspace: Path) -> str:
    try:
        return str(Path(os.path.abspath(path)).relative_to(workspace))
    except (ValueError, OSError):
        return str(path)


def is_under(path: str | Path | None, root: Path) -> bool:
    if not path:
        return False
    candidate = Path(os.path.abspath(path))
    boundary = Path(os.path.abspath(root))
    try:
        relative = candidate.relative_to(boundary)
    except ValueError:
        return False
    current = boundary
    try:
        for part in (None, *relative.parts):
            if part is not None:
                current = current / part
            if not stat.S_ISDIR(current.lstat().st_mode):
                return False
    except OSError:
        return False
    return True


def ps_processes() -> tuple[list[ProcessInfo], str | None]:
    res = run(["ps", "-axo", "pid=,ppid=,pgid=,stat=,etime=,pcpu=,rss=,command="], timeout=15)
    if res.code != 0:
        return [], res.stderr or res.stdout or "ps failed"
    return parse_ps(res.stdout), None


def process_cwds() -> tuple[dict[int, str], str | None]:
    output, error = lsof_output(["-Fn", "-d", "cwd"], "lsof cwd scan failed")
    return parse_dev_cwds(output), error


def process_listeners() -> tuple[dict[int, list[str]], str | None]:
    output, error = lsof_output(["-iTCP", "-sTCP:LISTEN", "-Fpn"], "lsof listener scan failed")
    return parse_lsof_listeners(output), error


def load_repo_patterns(repo_root: Path | None) -> tuple[list[str], list[str], list[str]]:
    dev = list(DEFAULT_DEV_COMMAND_PATTERNS)
    keep: list[str] = []
    review: list[str] = []
    if not repo_root:
        return dev, keep, review
    for name in CONFIG_NAMES:
        path = repo_root / name
        if path.is_symlink() or not path.exists():
            continue
        try:
            data = json.loads(path.read_text())
        except (OSError, json.JSONDecodeError):
            continue
        dev.extend(str(item) for item in data.get("dev_command_patterns", []) if item)
        keep.extend(str(item) for item in data.get("keep_command_patterns", []) if item)
        review.extend(str(item) for item in data.get("always_review_command_patterns", []) if item)
    return dev, keep, review


def git_root_for(path: str | None, roots: tuple[Path, ...]) -> Path | None:
    if not path:
        return None
    boundary = next((root for root in roots if is_under(path, root)), None)
    if boundary is None:
        return None
    git_env = dict(os.environ)
    for name in ("GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"):
        git_env.pop(name, None)
    git_env["GIT_CEILING_DIRECTORIES"] = os.pathsep + str(boundary.parent)
    res = run(["git", "-C", path, "rev-parse", "--show-toplevel"], timeout=5, env=git_env)
    if res.code != 0 or not res.stdout or not is_under(res.stdout, boundary):
        return None
    return Path(res.stdout)


def git_dirty(root: Path) -> bool:
    res = run(["git", "status", "--porcelain=v1", "--untracked-files=all"], cwd=root, timeout=8)
    if res.code != 0:
        return True
    return bool(res.stdout.strip())


def task_references(workspace: Path, task_ids: set[str]) -> list[DevTaskReference]:
    refs: list[DevTaskReference] = []
    epic_root = workspace / "epics"
    if not epic_root.exists():
        return refs
    for task_id in sorted(canonical_evidence_ids(workspace, task_ids)):
        for task_dir in sorted(epic_root.glob(f"E*-*/{task_id}-*/")):
            checklist = task_dir / "checklist.md"
            status = read_status(checklist) if checklist.is_file() else "unknown"
            refs.append(DevTaskReference(task_id, relative_path(task_dir, workspace), status, (task_dir / ".lock").exists()))
    return refs


def process_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def current_process_group() -> int:
    return os.getpgrp()


def signal_group(target: int, sig: int) -> None:
    os.kill(target, sig)


def now() -> float:
    return monotonic()


def pause(seconds: float) -> None:
    sleep(seconds)
