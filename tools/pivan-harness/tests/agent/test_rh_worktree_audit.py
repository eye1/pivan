from __future__ import annotations

import runpy
import sys
from pathlib import Path

import pytest

from harness_kit import cli, git, init_repository, isolated_env, workspace_markers, write_raw

HARNESS = Path(__file__).resolve().parents[2]
SCRIPT = HARNESS / "runtime/rh-worktree-audit.py"


def init_workspace(root: Path) -> None:
    workspace_markers(root)
    init_repository(root, name="Pivan Test", email="test@example.invalid")
    git(root, "add", "AGENTS.md", "README.md")
    git(root, "commit", "-m", "fixture")


def test_unregistered_empty_directory_never_inherits_parent_git_state(tmp_path: Path):
    workspace = tmp_path / "workspace"
    init_workspace(workspace)
    legacy_repo = workspace / "repos/_worktrees/pivan-workspace"
    registered = legacy_repo / "t0123-active"
    residual = legacy_repo / "task"
    legacy_repo.mkdir(parents=True)
    git(workspace, "worktree", "add", "-b", "task/t0123-active", str(registered), "main")
    task_dir = workspace / "epics/E0001-test/T0123-active/v1"
    write_raw(task_dir / "checklist.md", "## Status: 🟡 In progress\n")
    (task_dir.parent / ".lock").write_text('{"owner":"Pivan Test"}\n')
    residual.mkdir()
    residual_file = legacy_repo / "orphan.log"
    residual_file.write_text("preserve for explicit resolution\n")
    (workspace / "untracked-parent-file").write_text("must not leak into residual status\n")
    env = isolated_env({"PIVAN_WORKTREE_ROOT": str(tmp_path / "canonical")})
    result = cli("-E", "-S", SCRIPT, "--json", cwd=workspace, env=env, workspace=workspace)

    assert result.returncode == 0, result.stderr
    items = {Path(item["path"]).name: item for item in result.json}
    assert items["t0123-active"]["registered"] is True
    assert items["t0123-active"]["branch"] == "task/t0123-active"
    assert items["t0123-active"]["bucket"] == "keep-active-task"
    assert items["task"]["registered"] is False
    assert items["task"]["branch"] is None
    assert items["task"]["untracked"] == []
    assert items["task"]["bucket"] == "review-unregistered"
    assert "parent discovery is forbidden" in items["task"]["reasons"][0]
    assert items["orphan.log"]["registered"] is False
    assert items["orphan.log"]["bucket"] == "review-unregistered"


def test_external_canonical_repository_is_registered_and_cleanup_is_qualified(tmp_path: Path):
    workspace = tmp_path / "workspace"
    init_workspace(workspace)
    repositories_root = tmp_path / "Application Support/repositories override"
    primary = repositories_root / "staffera"
    init_repository(primary, name="Pivan Test", email="test@example.invalid")
    (primary / "README.md").write_text("# Staffera fixture\n")
    git(primary, "add", "README.md")
    git(primary, "commit", "-m", "fixture")

    canonical_root = tmp_path / "Application Support/worktrees override"
    linked = canonical_root / "staffera/t0570-external-audit"
    linked.parent.mkdir(parents=True)
    git(primary, "worktree", "add", "-b", "task/T0570-external-audit", str(linked), "main")
    task_dir = workspace / "epics/E0012-test/T0570-external-audit/v1"
    write_raw(task_dir / "checklist.md", "## Status: ✅ Done\n")

    env = isolated_env({"PIVAN_REPOSITORIES_ROOT": str(repositories_root), "PIVAN_WORKTREE_ROOT": str(canonical_root)})
    result = cli(HARNESS / "cli.py", "worktree-audit", "--json", cwd=workspace, env=env, workspace=workspace)

    assert result.returncode == 0, result.stderr
    [item] = result.json
    assert item["path"] == str(linked)
    assert item["base_repo"] == str(primary)
    assert item["registered"] is True
    assert item["branch"] == "task/T0570-external-audit"
    assert item["clean"] is True
    assert item["bucket"] == "safe-to-remove"
    assert item["commands"][0] == (
        f"git -C '{primary}' worktree remove '{linked}'"
    )


@pytest.mark.parametrize("option", ["--apply", "--commands", "--safe-only", "--migration-plan", "--legacy-only"])
def test_retired_removal_options_are_rejected(monkeypatch, capsys, option):
    monkeypatch.syspath_prepend(str(SCRIPT.parent))
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), option])
    main = runpy.run_path(str(SCRIPT))["main"]
    with pytest.raises(SystemExit) as exc:
        main()
    assert exc.value.code == 2
    assert f"unrecognized arguments: {option}" in capsys.readouterr().err
