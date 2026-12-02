from __future__ import annotations

from collections import defaultdict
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
    if config.option.durations is None:
        config.option.durations = 30


def pytest_terminal_summary(terminalreporter):
    families = defaultdict(lambda: [0.0, 0])
    for reports in terminalreporter.stats.values():
        for report in reports:
            if type(report) is not pytest.TestReport:
                continue
            family = report.nodeid.split("::", 1)[0]
            families[family][0] += report.duration
            families[family][1] += report.when == "call"
    if families:
        terminalreporter.write_sep("=", "harness family phase sums (parallel, not elapsed)")
        for family, (seconds, calls) in sorted(families.items(), key=lambda item: -item[1][0])[:15]:
            terminalreporter.write_line(f"{seconds:8.2f}s {calls:4} calls {family}")


@pytest.fixture(scope="session", autouse=True)
def select_fixture_git(tmp_path_factory):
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

