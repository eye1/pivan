"""Isolation/negative contracts for the test-only once-selected Git boundary."""
import os
from pathlib import Path
import shutil
import subprocess

import pytest

from fixture_git import fixture_git_path, policy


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
