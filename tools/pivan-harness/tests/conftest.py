from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

from fixture_git import fixture_git_path, repository_seed_cache
from fixtures.diagnostics_hooks import (
    pytest_configure as pytest_configure,
    pytest_terminal_summary as pytest_terminal_summary,
)
from fixtures.retention_git import repository_seed as repository_seed, workspace_seed as workspace_seed

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "runtime" / "agent"))


PIVAN_ROOT_ENV_KEYS = (
    "PIVAN_WORKSPACE_ROOT",
    "PIVAN_WORKTREE_ROOT",
    "PIVAN_REPOSITORIES_ROOT",
    "PIVAN_STATE_LOG_DIR",
)


@pytest.fixture(scope="session", autouse=True)
def isolate_session_git_operation_store(tmp_path_factory):
    inherited = {key: os.environ.pop(key) for key in PIVAN_ROOT_ENV_KEYS if key in os.environ}
    os.environ["PIVAN_STATE_LOG_DIR"] = str(tmp_path_factory.mktemp("session-state-log"))
    try:
        yield
    finally:
        os.environ.pop("PIVAN_STATE_LOG_DIR", None)
        os.environ.update(inherited)


@pytest.fixture(scope="session", autouse=True)
def select_fixture_git(isolate_session_git_operation_store, tmp_path_factory):
    with fixture_git_path(os.environ), repository_seed_cache(tmp_path_factory.mktemp("empty-git-seeds")):
        yield


@pytest.fixture(autouse=True)
def isolate_ambient_pivan_roots(monkeypatch: pytest.MonkeyPatch) -> None:

    for key in PIVAN_ROOT_ENV_KEYS:
        monkeypatch.delenv(key, raising=False)


@pytest.fixture(autouse=True)
def isolate_app_workspace_selection(monkeypatch: pytest.MonkeyPatch, tmp_path_factory) -> None:
    home = Path(tmp_path_factory.mktemp("home-without-app-selection"))
    real = os.environ.get("HOME")
    if real and (Path(real) / ".gitconfig").is_file():
        (home / ".gitconfig").write_bytes((Path(real) / ".gitconfig").read_bytes())
    monkeypatch.setenv("HOME", str(home))

