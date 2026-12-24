from __future__ import annotations

import importlib.util
import subprocess
import sys
from pathlib import Path


RUNTIME_ROOT = Path(__file__).resolve().parents[1] / "runtime"
MODULE_PATH = RUNTIME_ROOT / "repository_paths.py"
sys.path.insert(0, str(RUNTIME_ROOT))
SPEC = importlib.util.spec_from_file_location("pivan_repository_paths", MODULE_PATH)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def test_default_root_and_collision_safe_repository_layout(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("HOME", str(tmp_path / "home with spaces"))
    monkeypatch.delenv("PIVAN_REPOSITORIES_ROOT", raising=False)

    resolved = MODULE.repository_path("Repo Name.git")

    assert resolved.parent == (
        tmp_path / "home with spaces/Library/Application Support/com.pivan.app/repositories"
    ).resolve()
    assert resolved.name.startswith("repo-name-")
    assert resolved != MODULE.repository_path("repo-name")


def test_explicit_root_wins_over_environment(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("PIVAN_REPOSITORIES_ROOT", str(tmp_path / "environment"))
    explicit = tmp_path / "explicit repositories with spaces"

    assert MODULE.repository_path("km-payment", explicit) == (explicit / "km-payment").resolve()


def test_task_worktree_defaults_primary_clone_to_repositories_root(tmp_path: Path):
    from agent.harness_kit import isolated_env, seeded_remote_checkout, write_raw

    harness_root = tmp_path / "workspace"
    harness_root.mkdir()
    repositories_root = tmp_path / "Application Support/repositories"
    worktree_root = tmp_path / "worktrees outside the primary"
    primary, _ = seeded_remote_checkout(repositories_root, "km-payment",
                                        lambda repo: write_raw(repo / "source.txt", "committed source\n"))
    env = isolated_env({
        "HOME": str(tmp_path / "home"),
        "PIVAN_REPOSITORIES_ROOT": str(repositories_root),
        "PIVAN_WORKTREE_ROOT": str(worktree_root),
    })
    result = subprocess.run(
        ["/bin/bash", str(RUNTIME_ROOT / "agent/rh-task-worktree.sh"), "--harness-root",
         str(harness_root), "--repo", "km-payment", "--branch", "feature/test"],
        cwd=harness_root, check=False, capture_output=True, text=True, env=env, timeout=30,
    )

    assert result.returncode == 0, result.stdout + result.stderr
    assert f"Primary repo: {primary}" in result.stdout
    worktree, = (worktree_root / "km-payment").iterdir()
    assert (worktree / "source.txt").read_text() == "committed source\n"
