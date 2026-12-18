from __future__ import annotations

import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

from repo_catalog import LIMIT as CATALOG_LIMIT, parse as parse_catalog
from source_setup_rules import REDIRECTED_METADATA, SetupError, trace_bullets, validate_task_shape
from task_pr_merge_io import origin
from task_scratch import no_symlink_components, task_scratch_path


def workspace_root() -> Path:
    raw = os.environ.get("PIVAN_WORKSPACE_ROOT")
    if raw:
        workspace = Path(raw).expanduser().resolve()
        if (workspace / "AGENTS.md").is_file() and (workspace / "README.md").is_file() and (workspace / "epics").is_dir():
            return workspace
    raise SetupError("selected Pivan workspace is unavailable; invoke through pivan-harness --workspace <path>")


def resolve_task_path(raw: str, workspace: Path) -> Path:
    requested = Path(raw).expanduser()
    if not requested.is_absolute():
        requested = workspace / requested
    try:
        task_path = requested.resolve(strict=True)
    except OSError:
        raise SetupError(f"task path does not exist: {raw}")
    if not task_path.is_dir():
        raise SetupError(f"task path is not a directory: {raw}")
    validate_task_shape(task_path)
    if not (task_path / "checklist.md").is_file():
        raise SetupError(f"task path is missing checklist.md: {task_path}")
    try:
        task_path.relative_to(workspace.resolve())
    except ValueError:
        raise SetupError(f"task path is outside the selected workspace: {task_path}")
    try:
        task_scratch_path(task_path, workspace)
    except ValueError as exc:
        raise SetupError(str(exc))
    return task_path


def repos_from_catalog(epic_path: Path) -> list[str]:
    catalog = epic_path / "repos.json"
    if not catalog.is_file():
        return []
    try:
        with catalog.open("rb") as stream:
            raw = stream.read(CATALOG_LIMIT + 1)
        return [repo["name"] for repo in parse_catalog(raw.decode("utf-8"))["repositories"]]
    except (OSError, UnicodeError, RuntimeError) as exc:
        raise SetupError(f"cannot read repository catalog: {exc}")


def source_repository(worktree: Path) -> str | None:
    try:
        return origin(worktree)
    except (OSError, RuntimeError, ValueError):
        return None


def runtime_root() -> Path:
    raw = os.environ.get("PIVAN_HARNESS_RUNTIME_ROOT")
    if raw:
        return Path(raw).expanduser().resolve()
    return Path(__file__).resolve().parents[1]


def worktree_helper() -> Path:
    override = os.environ.get("PIVAN_TASK_WORKTREE_HELPER")
    if override:
        return Path(override).expanduser().resolve()
    return runtime_root() / "agent" / "rh-task-worktree.sh"


def run_task_worktree(*, task_path: Path, workspace: Path, repo: str, branch: str | None,
                      base: str, repo_path: str | None, allow_dirty_primary: bool,
                      pin: tuple[str, str] | None = None) -> subprocess.CompletedProcess:
    helper = worktree_helper()
    if not helper.is_file():
        raise SetupError(f"task-worktree helper is unavailable: {helper}")
    command = ["/bin/bash", str(helper), "--repo", repo, "--harness-root", str(workspace), "--base", base]
    if repo_path is not None:
        command.extend(["--repo-path", repo_path])
    command.extend(["--task", str(task_path)])
    if branch:
        command.extend(["--branch", branch])
    if allow_dirty_primary:
        command.append("--allow-dirty-primary")
    env = {**os.environ, "PIVAN_TASK_PATH": str(task_path), "PIVAN_WORKSPACE_ROOT": str(workspace)}
    if pin is not None:
        command.extend(["--pinned-base", *pin])
        env.update(GIT_NO_REPLACE_OBJECTS="1", GIT_TERMINAL_PROMPT="0")
    return subprocess.run(
        command,
        cwd=str(workspace),
        env=env,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )


def selected_primary(repo: str, repo_path: str | None) -> Path:
    from repository_paths import repository_path
    return Path(repo_path).resolve() if repo_path else repository_path(repo)


def ensure_metadata_not_redirected(path: Path) -> None:
    if path.is_symlink():
        raise SetupError(REDIRECTED_METADATA)


def read_metadata(path: Path):
    return json.loads(path.read_text()) if path.is_file() else {}


def alias_is_link(alias: Path) -> bool:
    return alias.is_symlink()


def read_alias(alias: Path) -> Path | None:
    return Path(os.readlink(alias)) if alias_is_link(alias) else None


def probe_alias(alias: Path) -> tuple[Path | None, bool]:
    current = read_alias(alias)
    return current, current is None and alias.exists()


def create_alias(alias: Path, target: Path) -> None:
    alias.symlink_to(target, target_is_directory=True)


def prepare_target(task_path: Path, worktree_path: Path) -> tuple[Path, Path]:
    scratch = task_scratch_path(task_path, create=True)
    return scratch, worktree_path.resolve(strict=True)


def create_alias_directory(path: Path, scratch: Path, *, parents: bool = False) -> None:
    no_symlink_components(path, scratch)
    path.mkdir(parents=parents, exist_ok=True)


def kanban_exists(path: Path) -> bool:
    return path.is_file()


def read_kanban_snapshot(path: Path, read_regular) -> tuple[bytes, dict]:
    expected = read_regular(path)
    if expected is None:
        raise SetupError("Kanban metadata disappeared; inspect partial allocation effects before retry")
    return expected, json.loads(expected)


def write_kanban_snapshot(path: Path, expected: bytes, data: dict, replace) -> None:
    data["lastUpdated"] = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    replace(path, expected, json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def append_trace(task_path: Path, **facts) -> None:
    helper = runtime_root() / "agent" / "rh-trace.py"
    if not helper.is_file():
        raise SetupError(f"trace helper is unavailable: {helper}")
    command = [sys.executable, str(helper), "append", str(task_path / "trace.md"), "--note", "Task source setup"]
    for bullet in trace_bullets(**facts):
        command.extend(["--bullet", bullet])
    completed = subprocess.run(
        command,
        cwd=str(workspace_root()),
        env=os.environ.copy(),
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if completed.returncode != 0:
        raise SetupError(f"trace append failed: {(completed.stderr or completed.stdout).strip()}")
