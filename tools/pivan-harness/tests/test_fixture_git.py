"""Isolation/negative contracts for the test-only once-selected Git boundary."""
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest
from fixtures.fixture_git_cli import once_selected_git

from fixture_git import fixture_git_path, policy, repository_seed_cache


def executable(path, body):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("#!/bin/sh\n" + body)
    path.chmod(0o755)
    return path


def adapter_environment(tmp_path, monkeypatch, version="2.55.0"):
    adapter = executable(tmp_path / "ambient tools" / "git",
                         "# Pivan Git/gh adapter\nexit 99\n")
    backing = executable(tmp_path / "selected tools" / "git", f'''
if [ "$1" = --version ]; then
  printf 'git version {version}\\n'
else
  printf '%s\\n' "$@"
fi
''')
    # Deterministic candidates, but real selector, adapter rejection and probe.
    monkeypatch.setattr(policy, "installed_candidates", lambda tool, path: [adapter, backing])
    env = dict(os.environ, PATH=str(adapter.parent),
               PIVAN_MANAGED_GIT_TOOLS_ROOT=str(tmp_path / "absent managed root"))
    return env, backing


def test_selects_once_preserves_tools_arguments_and_restores_after_failure(tmp_path, monkeypatch):
    env, backing = adapter_environment(tmp_path, monkeypatch)
    for tool in ("python3", "node", "gh"):
        executable(Path(env["PATH"]) / tool, "exit 0\n")
    original = dict(env)
    select = policy.select
    calls = []

    def record(*args, **kwargs):
        calls.append((args, kwargs))
        return select(*args, **kwargs)

    monkeypatch.setattr(policy, "select", record)
    with pytest.raises(RuntimeError, match="child failed"):
        with fixture_git_path(env) as selected:
            directory = Path(env["PATH"].split(os.pathsep)[0])
            assert selected["path"] == str(backing)
            assert selected["version"] == "2.55.0"
            assert sorted(p.name for p in directory.iterdir()) == ["git"]
            for tool in ("python3", "node", "gh"):
                assert shutil.which(tool, path=env["PATH"]) == str(Path(original["PATH"]) / tool)
            for _ in range(2):
                result = subprocess.run(["git", "space argument", "--flag", "$(literal)"],
                                        env=env, capture_output=True, text=True, check=True)
                assert result.stdout.splitlines() == ["space argument", "--flag", "$(literal)"]
            assert len(calls) == 1
            assert calls[0][1]["path"] == original["PATH"]
            assert calls[0][1]["root"] == Path(original["PIVAN_MANAGED_GIT_TOOLS_ROOT"])
            raise RuntimeError("child failed")
    assert env == original
    assert not directory.exists()


@pytest.mark.parametrize("version", ["2.54.0", "malformed"])
def test_incompatible_selection_fails_without_path_mutation(tmp_path, monkeypatch, version):
    env, _ = adapter_environment(tmp_path, monkeypatch, version)
    original = dict(env)
    with pytest.raises(policy.ToolUnavailable, match="No compatible git"):
        with fixture_git_path(env):
            pytest.fail("must not run tests after failed selection")
    assert env == original


@pytest.mark.parametrize("present", [False, True])
def test_non_adapter_or_missing_git_is_unchanged(tmp_path, monkeypatch, present):
    if present:
        executable(tmp_path / "git", "exit 0\n")
    env = {"PATH": str(tmp_path)}
    monkeypatch.setattr(policy, "select", lambda *a, **kw: pytest.fail("unexpected selection"))
    with fixture_git_path(env) as selected:
        assert selected is None
        assert env == {"PATH": str(tmp_path)}


def test_cli_fixture_selects_real_git_once_and_keeps_gh_policy(tmp_path, monkeypatch):
    _, backing = adapter_environment(tmp_path, monkeypatch)
    directory = tmp_path / "private adapters"
    directory.mkdir()
    original = policy.write_adapters
    select = policy.select
    calls = []
    def selection(*args, **kwargs):
        calls.append(args)
        return select(*args, **kwargs)
    monkeypatch.setattr(policy, "select", selection)
    with once_selected_git(policy):
        policy.write_adapters(directory, Path(policy.__file__), sys.executable, root=tmp_path / "absent")
        assert (directory / "git").resolve() == backing
        assert policy.MARKER.decode() in (directory / "gh").read_text()
        for _ in range(2):
            result = subprocess.run([str(directory / "git"), "literal space", "$(literal)"],
                                    capture_output=True, text=True, check=True)
            assert result.stdout.splitlines() == ["literal space", "$(literal)"]
        assert calls == [("git",)]
    assert policy.write_adapters is original


def test_cli_fixture_rejects_old_git_before_publishing_adapters(tmp_path, monkeypatch):
    adapter_environment(tmp_path, monkeypatch, version="2.54.0")
    directory = tmp_path / "private adapters"
    directory.mkdir()
    original = policy.write_adapters
    with pytest.raises(policy.ToolUnavailable), once_selected_git(policy):
        policy.write_adapters(directory, Path(policy.__file__), sys.executable, root=tmp_path / "absent")
    assert list(directory.iterdir()) == []
    assert policy.write_adapters is original


def test_nested_invocations_and_fixture_overrides_remain_isolated(tmp_path, monkeypatch):
    env, _ = adapter_environment(tmp_path, monkeypatch)
    original = dict(env)
    with fixture_git_path(env):
        outer = env["PATH"]
        with fixture_git_path(env) as selected:
            assert selected is None  # Already direct Git; no second selection.
            assert env["PATH"] == outer
        independent = dict(original)
        with fixture_git_path(independent):
            inner = Path(independent["PATH"].split(os.pathsep)[0])
            assert independent["PATH"] != outer
        assert not inner.exists()
        assert Path(outer.split(os.pathsep)[0]).is_dir()
        # Dedicated runtime/adapter tests can override PATH inside the session.
        override = executable(tmp_path / "fixture override" / "git", "exit 37\n")
        child_env = dict(env, PATH=str(override.parent))
        assert subprocess.run(["git"], env=child_env).returncode == 37
        assert env["PATH"] == outer
    assert env == original


def test_complete_publication_seed_has_independent_objects_refs_and_origins(tmp_path):
    from agent.test_rh_create_task_stub import init_repo_with_remote, git
    cache = tmp_path / "seeds"
    cache.mkdir()
    first, second = tmp_path / "first fixture", tmp_path / "second fixture"
    first.mkdir()
    second.mkdir()
    with repository_seed_cache(cache):
        ws1, remote1 = init_repo_with_remote(first)
        ws2, remote2 = init_repo_with_remote(second)
        seeds = [p for p in cache.iterdir() if p.name.startswith("layout-")]
        assert len(seeds) == 1
        seed = seeds[0]
        head = git(ws1, "rev-parse", "HEAD").stdout.strip()
        assert git(ws2, "rev-parse", "HEAD").stdout.strip() == head
        for ws, remote in ((ws1, remote1), (ws2, remote2)):
            assert git(ws, "remote", "get-url", "origin").stdout.strip() == str(remote)
            assert not (ws / ".git/objects/info/alternates").exists()
        relative = Path("objects") / head[:2] / head[2:]
        assert len({(root / relative).stat().st_ino for root in
                    (ws1 / ".git", ws2 / ".git", seed / "ws/.git")}) == 3
        (ws1 / "only-first.txt").write_text("independent mutation\n")
        git(ws1, "add", ".")
        git(ws1, "commit", "-m", "only first")
        git(ws1, "push", "origin", "main")
        assert git(remote1, "rev-parse", "main").stdout.strip() != head
        assert git(remote2, "rev-parse", "main").stdout.strip() == head
        assert git(seed / "remote.git", "rev-parse", "main").stdout.strip() == head
        assert not (ws2 / "only-first.txt").exists()
        # Never merge a cached layout into an existing caller-owned target.
        with pytest.raises(FileExistsError):
            init_repo_with_remote(second)
        assert git(ws2, "rev-parse", "HEAD").stdout.strip() == head
