from __future__ import annotations

import os
import signal
import subprocess
import sys
from pathlib import Path

import pytest

from fixture_git import fixture_git_path, repository_seed_cache
from fixtures.diagnostics_hooks import (
    pytest_configure as configure_diagnostics,
    pytest_terminal_summary as pytest_terminal_summary,
)
from fixtures.retention_git import repository_seed as repository_seed, workspace_seed as workspace_seed

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "runtime" / "agent"))


SHELL_STARTUP_ENV_KEYS = frozenset({"BASH_ENV", "ENV"})


def ambient_session_env_keys(environment) -> list[str]:
    return [key for key in environment if key.startswith("PIVAN_") or key in SHELL_STARTUP_ENV_KEYS]


RESERVATION_LOCK_BASELINE = pytest.StashKey[set[str]]()
SOURCE_CHECKOUT = Path(__file__).resolve().parents[3]


def untracked_reservation_locks() -> set[str]:
    paths = subprocess.check_output(
        ["git", "ls-files", "--others", "--exclude-standard", "-z", "--",
         "scratch.noindex/task-id-reservation-locks/"],
        cwd=SOURCE_CHECKOUT,
    )
    return {os.fsdecode(path) for path in paths.split(b"\0") if path}


def pytest_configure(config: pytest.Config) -> None:
    if signal.getsignal(signal.SIGINT) == signal.SIG_IGN:
        signal.signal(signal.SIGINT, signal.default_int_handler)
    if signal.getsignal(signal.SIGQUIT) == signal.SIG_IGN:
        signal.signal(signal.SIGQUIT, signal.SIG_DFL)
    configure_diagnostics(config)


@pytest.hookimpl(tryfirst=True)
def pytest_sessionstart(session: pytest.Session) -> None:
    if not hasattr(session.config, "workerinput"):
        session.config.stash[RESERVATION_LOCK_BASELINE] = untracked_reservation_locks()


@pytest.hookimpl(trylast=True)
def pytest_sessionfinish(session: pytest.Session) -> None:
    baseline = session.config.stash.get(RESERVATION_LOCK_BASELINE, None)
    if baseline is None:
        return
    leaked = untracked_reservation_locks() - baseline
    if leaked:
        print("\nReservation locks leaked into the source checkout:", file=sys.stderr)
        for path in sorted(leaked):
            print(f"  {path}", file=sys.stderr)
        if session.exitstatus == pytest.ExitCode.OK:
            session.exitstatus = pytest.ExitCode.TESTS_FAILED


@pytest.fixture(scope="session", autouse=True)
def isolate_session_git_operation_store(tmp_path_factory):
    inherited = {key: os.environ.pop(key) for key in ambient_session_env_keys(os.environ)}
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
    for key in ambient_session_env_keys(os.environ):
        monkeypatch.delenv(key)


@pytest.fixture(autouse=True)
def isolate_app_workspace_selection(monkeypatch: pytest.MonkeyPatch, tmp_path_factory) -> None:
    home = Path(tmp_path_factory.mktemp("home-without-app-selection"))
    real = os.environ.get("HOME")
    if real and (Path(real) / ".gitconfig").is_file():
        (home / ".gitconfig").write_bytes((Path(real) / ".gitconfig").read_bytes())
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv("TMPDIR", raising=False)

