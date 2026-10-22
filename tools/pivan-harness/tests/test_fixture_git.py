"""Isolation/negative contracts for the test-only once-selected Git boundary."""
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest
from fixtures.fixture_git_cli import once_selected_git

from fixture_git import (
    copy_repository_layout, copy_repository_seed, fixture_git_path, policy,
    repository_seed_cache,
)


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


def test_layout_waits_for_maintenance_writer_before_copy_and_reuses_seed(tmp_path, monkeypatch):
    """Controlled child lifetime + real Git policy; no timing/stress assumption."""
    cache = tmp_path / "seed cache"
    cache.mkdir()
    children = []
    builds = []
    copytree = shutil.copytree
    writer = """
from pathlib import Path
import sys
lock = Path(sys.argv[1])
lock.write_text('maintenance in progress')
print('ready', flush=True)
sys.stdin.readline()
lock.unlink()
"""

    def finish(child):
        child.communicate("finish\n", timeout=10)
        assert child.returncode == 0

    def build(seed):
        builds.append(seed)
        repo = seed / "repo with spaces"
        repo.mkdir()
        subprocess.run(["git", "init", "-b", "main", str(repo)],
                       check=True, capture_output=True)
        # Model the maintenance child's lifetime from the effective real-Git
        # configuration, rather than relying on a machine's auto-GC threshold.
        synchronous = subprocess.run(
            ["git", "-C", str(repo), "config", "--type=bool", "--get",
             "maintenance.autoDetach"], check=True, capture_output=True, text=True,
        ).stdout.strip() == "false"
        child = subprocess.Popen(
            [sys.executable, "-c", writer, str(repo / ".git/objects/maintenance.lock")],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        children.append(child)
        assert child.stdout.readline().strip() == "ready"
        if synchronous:
            finish(child)

    def copy_file(src, dst):
        if Path(src).name == "maintenance.lock":
            # Deterministically remove an enumerated lock via its owner.
            # Real copy2/copytree must propagate the missing-file error.
            finish(children[-1])
        return shutil.copy2(src, dst)

    def copy_after_enumeration(source, destination, *args, **kwargs):
        if not args:  # Recursive copytree calls already carry copy_file.
            kwargs["copy_function"] = copy_file
        return copytree(source, destination, *args, **kwargs)

    # Force the unsafe ambient policy so the unfixed helper fails consistently.
    monkeypatch.setenv("GIT_CONFIG_COUNT", "1")
    monkeypatch.setenv("GIT_CONFIG_KEY_0", "maintenance.autoDetach")
    monkeypatch.setenv("GIT_CONFIG_VALUE_0", "true")
    monkeypatch.setattr("fixture_git.shutil.copytree", copy_after_enumeration)
    try:
        with repository_seed_cache(cache):
            for name in ("first copy", "reused copy"):
                target = tmp_path / name
                target.mkdir()
                assert copy_repository_layout(target, key="delayed writer", build=build)
                assert not (target / "repo with spaces/.git/objects/maintenance.lock").exists()
                assert all(child.poll() == 0 for child in children)
        assert len(builds) == len(children) == 1
    finally:
        for child in children:
            if child.poll() is None:
                finish(child)


def test_layout_construction_config_restores_nested_failure_and_explicit_overrides(tmp_path, monkeypatch):
    monkeypatch.setenv("GIT_CONFIG_COUNT", "1")
    monkeypatch.setenv("GIT_CONFIG_KEY_0", "user.name")
    monkeypatch.setenv("GIT_CONFIG_VALUE_0", "Inherited identity")
    # Even dormant entries that construction temporarily uses must be restored.
    monkeypatch.setenv("GIT_CONFIG_KEY_1", "unused.key")
    monkeypatch.setenv("GIT_CONFIG_VALUE_1", "dormant")
    original = dict(os.environ)
    outer, inner = tmp_path / "outer", tmp_path / "inner"
    outer.mkdir()
    inner.mkdir()

    def config(*args):
        return subprocess.run(["git", "config", *args], check=True,
                              capture_output=True, text=True).stdout.strip()

    def fail(seed):
        assert config("--get", "user.name") == "Inherited identity"
        for option in ("gc.autoDetach", "maintenance.autoDetach"):
            assert config("--type=bool", "--get", option) == "false"
            # Tests deliberately overriding automatic behavior remain meaningful.
            assert subprocess.run(
                ["git", "-c", f"{option}=true", "config", "--get", option],
                check=True, capture_output=True, text=True,
            ).stdout.strip() == "true"
        (seed / "partial").mkdir()
        raise RuntimeError("build failed")

    def build(seed):
        inherited = dict(os.environ)
        with repository_seed_cache(inner), pytest.raises(RuntimeError, match="build failed"):
            copy_repository_layout(tmp_path / "unused", key="failure", build=fail)
        assert dict(os.environ) == inherited
        fail(seed)

    with repository_seed_cache(outer), pytest.raises(RuntimeError, match="build failed"):
        copy_repository_layout(tmp_path / "unused", key="failure", build=build)
    assert dict(os.environ) == original


@pytest.mark.parametrize("invalid", [False, True])
def test_failed_layout_build_is_not_cached_and_copy_errors_propagate(tmp_path, invalid):
    cache = tmp_path / "cache"
    cache.mkdir()
    target = tmp_path / "copy"
    target.mkdir()
    builds = []

    def build(seed):
        builds.append(seed)
        if len(builds) == 1:
            if invalid:
                (seed / "not a directory").write_text("invalid layout")
                return
            (seed / "partial").mkdir()
            raise RuntimeError("original build failure")
        (seed / "repo").mkdir()
        (seed / "repo/complete").write_text("complete")

    with repository_seed_cache(cache):
        with pytest.raises(ValueError if invalid else RuntimeError):
            copy_repository_layout(target, key="recover", build=build)
        assert list(target.iterdir()) == []
        assert copy_repository_layout(target, key="recover", build=build)
        assert (target / "repo/complete").read_text() == "complete"
        assert not (target / "partial").exists()
        # A real dangling source is still an error, not silently ignored.
        (builds[-1] / "repo/missing").symlink_to("absent")
        with pytest.raises(shutil.Error):
            copy_repository_layout(tmp_path / "broken copy", key="recover", build=build)
        assert len(builds) == 2


@pytest.mark.parametrize("bare", [False, True])
@pytest.mark.parametrize("synchronous", [False, True])
def test_empty_seed_failure_recovers_without_changing_caller_config(tmp_path, monkeypatch, bare, synchronous):
    cache = tmp_path / "cache"
    cache.mkdir()
    target = tmp_path / "empty copy"
    target.mkdir()
    run = subprocess.run
    calls = []

    def fail_once(*args, **kwargs):
        calls.append(args[0])
        if len(calls) == 1:
            raise subprocess.CalledProcessError(23, args[0])
        return run(*args, **kwargs)

    monkeypatch.setattr("fixture_git.subprocess.run", fail_once)
    with repository_seed_cache(cache):
        with pytest.raises(subprocess.CalledProcessError) as failure:
            copy_repository_seed(target, bare=bare, synchronous=synchronous)
        assert failure.value.returncode == 23
        assert copy_repository_seed(target / "bare.git" if bare else target,
                                    bare=bare, synchronous=synchronous)
        repo = target / "bare.git" if bare else target
        option = "receive.autogc" if bare else "maintenance.autoDetach"
        configured = run(["git", "-C", str(repo), "config", "--local", "--get", option],
                         capture_output=True, text=True)
        assert (configured.returncode, configured.stdout.strip()) == (
            (0, "false") if synchronous else (1, ""))
        with pytest.raises(FileExistsError):
            copy_repository_seed(repo, bare=bare, synchronous=synchronous)


def test_no_cache_helpers_leave_native_setup_and_environment_untouched(tmp_path):
    original = dict(os.environ)
    import fixture_git
    saved = fixture_git._repository_seeds
    fixture_git._repository_seeds = None
    try:
        assert not copy_repository_seed(tmp_path / "native")
        assert not copy_repository_layout(tmp_path / "native", key="native",
                                          build=lambda _: pytest.fail("native fallback"))
        assert not (tmp_path / "native").exists()
        assert dict(os.environ) == original
    finally:
        fixture_git._repository_seeds = saved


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
