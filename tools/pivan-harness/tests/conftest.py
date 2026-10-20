"""Shared pytest isolation for portable Pivan harness tests."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

from fixture_git import fixture_git_path, repository_seed_cache
from fixtures.retention_git import workspace_seed, repository_seed  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "runtime" / "agent"))


PIVAN_ROOT_ENV_KEYS = (
    "PIVAN_WORKSPACE_ROOT",
    "PIVAN_WORKTREE_ROOT",
    "PIVAN_REPOSITORIES_ROOT",
)


def pytest_configure(config):
    # Keep actual hosted cost visible without changing commands/enrollment or
    # overriding an explicit diagnostic choice (including --durations=0).
    if config.option.durations is None:
        config.option.durations = 30


@pytest.fixture(scope="session", autouse=True)
def select_fixture_git(tmp_path_factory):
    """Keep real Git; amortize adapter selection and empty fixture Git setup."""
    with fixture_git_path(os.environ), repository_seed_cache(tmp_path_factory.mktemp("empty-git-seeds")):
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

