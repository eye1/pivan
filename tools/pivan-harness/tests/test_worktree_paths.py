from __future__ import annotations

import importlib.util
from pathlib import Path


MODULE_PATH = Path(__file__).resolve().parents[1] / "runtime" / "worktree_paths.py"
SPEC = importlib.util.spec_from_file_location("pivan_worktree_paths", MODULE_PATH)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def test_default_root_and_repository_layout(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("HOME", str(tmp_path / "home with spaces"))
    monkeypatch.delenv("PIVAN_WORKTREE_ROOT", raising=False)

    resolved = MODULE.worktree_path("km-payment", "T0560-generic")

    assert resolved == (
        tmp_path
        / "home with spaces/Library/Application Support/com.pivan.app/worktrees/km-payment/t0560-generic"
    ).resolve()


def test_explicit_root_wins_over_environment(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(tmp_path / "environment"))
    explicit = tmp_path / "explicit root"

    assert MODULE.worktree_path("repo", "task", explicit) == (explicit / "repo/task").resolve()


def test_normalization_is_deterministic_and_collision_safe():
    assert MODULE.normalize_segment("Feature/A") == MODULE.normalize_segment("Feature/A")
    assert MODULE.normalize_segment("Feature/A").startswith("feature-a-")
    assert MODULE.normalize_segment("Feature/A") != MODULE.normalize_segment("feature-a")
    assert MODULE.normalize_segment("Repo Name") != MODULE.normalize_segment("repo-name")
