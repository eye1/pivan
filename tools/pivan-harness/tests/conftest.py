"""Shared pytest isolation for portable Pivan harness tests."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

from fixture_git import fixture_git_path

pytest_plugins = ("scripts.python_pytest_tier",)

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "runtime" / "agent"))


PIVAN_ROOT_ENV_KEYS = (
    "PIVAN_WORKSPACE_ROOT",
    "PIVAN_WORKTREE_ROOT",
    "PIVAN_REPOSITORIES_ROOT",
)


@pytest.fixture(scope="session", autouse=True)
def select_fixture_git():
    """Keep real Git but amortize ambient adapter selection across fixtures."""
    with fixture_git_path(os.environ):
        yield


@pytest.fixture(autouse=True)
def isolate_ambient_pivan_roots(monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep GUI-exported Pivan roots out of temporary workspace fixtures.

    Tests that deliberately exercise root overrides still set their own fixture
    values after this autouse boundary, either through monkeypatch or by passing
    an explicit subprocess environment.
    """

    for key in PIVAN_ROOT_ENV_KEYS:
        monkeypatch.delenv(key, raising=False)

