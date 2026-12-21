import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[3]


def executable(path, body):
    path.write_text("#!/bin/sh\n" + body, encoding="utf-8")
    path.chmod(0o755)
    return path


@pytest.fixture
def checkout(tmp_path):
    repo = tmp_path / "checkout with spaces"
    (repo / "scripts").mkdir(parents=True)
    shutil.copy2(ROOT / "scripts/prepare_dev_checkout.sh", repo / "scripts")
    shutil.copy2(ROOT / "scripts/python_runtime.sh", repo / "scripts")
    for name in ('cargo_worktree.py', 'cargo_worktree.sh'):
        shutil.copy2(ROOT / 'scripts' / name, repo / 'scripts')
    runtime = repo / "tools/pivan-harness/runtime"
    runtime.mkdir(parents=True)
    for name in ("repository_paths.py", "worktree_paths.py"):
        shutil.copy2(ROOT / "tools/pivan-harness/runtime" / name, runtime / name)
    env = {k: v for k, v in os.environ.items()
           if not k.startswith(("PIVAN_", "GIT_")) and k != "BASH_ENV"}
    env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
    subprocess.run(["git", "init", "-q", str(repo)], env=env, check=True)
    (repo / "package.json").write_text("{}")
    (repo / "package-lock.json").write_text("{}")
    (repo / "src-tauri").mkdir()
    (repo / "src-tauri/Cargo.toml").write_text("")
    for name in ("prettier", "vitest", "vite", "tsc", "tauri"):
        path = repo / "node_modules/.bin" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        executable(path, "exit 0\n")
    for name in ("launch-dev.sh", "scripts/dev_bridge.sh", "scripts/capture_app_window.sh"):
        executable(repo / name, "# wait-health\nexit 0\n")
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log = tmp_path / "commands.log"
    for name in ("node", "npm", "cargo"):
        executable(bin_dir / name, f'echo {name} "$@" >> "$COMMAND_LOG"\necho 22\n')
    executable(bin_dir / "rustup", 'test "$RUSTUP_AUTO_INSTALL" = 0 && test "$1" = which\n')
    selected = executable(tmp_path / "selected Python",
                          f'if [ "$2" = -c ]; then echo 3.12.99; else exec {shlex.quote(sys.executable)} "$@"; fi\n')
    executable(bin_dir / "python3", f'exec {shlex.quote(sys.executable)} "$@"\n')
    home = tmp_path / "home"
    home.mkdir()
    env.update(PATH=f"{bin_dir}:{env['PATH']}", HOME=str(home), COMMAND_LOG=str(log),
               PIVAN_REPOSITORIES_ROOT=str(tmp_path / "clones"))
    return repo, env, selected, bin_dir, log


def run_prepare(checkout, *, selected=True, primary=None, check=True, **overrides):
    repo, env, python, _, _ = checkout
    env = dict(env)
    if selected:
        env["PIVAN_HARNESS_PYTHON"] = str(python)
    if primary is not None:
        env["PIVAN_PRIMARY_REPO_PATH"] = str(primary)
    env.update(overrides)
    def files():
        return {str(p.relative_to(repo)): p.read_bytes() for p in repo.rglob("*")
                if p.is_file() and ".git" not in p.relative_to(repo).parts}

    before = files()
    result = subprocess.run(["/bin/bash", str(repo / "scripts/prepare_dev_checkout.sh")]
                            + (["--check"] if check else []),
                            env=env, text=True, capture_output=True, timeout=15)
    assert files() == before, "preflight unexpectedly wrote checkout files"
    return result


def assert_preflight_failure(result, log):
    assert result.returncode == 1, result.stdout + result.stderr
    assert "Traceback" not in result.stderr
    assert not log.exists(), log.read_text() if log.exists() else ""


def test_selected_python_beats_old_ambient_resolver(checkout):
    repo, _, _, bin_dir, _ = checkout
    called = repo.parent / "ambient-python-called"
    executable(bin_dir / "python3", f': > {shlex.quote(str(called))}\nexit 89\n')
    result = run_prepare(checkout)
    assert result.returncode == 0, result.stdout + result.stderr
    assert not called.exists()


@pytest.mark.parametrize("kind", ["missing", "nonexecutable", "broken", "relative", "empty", "unsupported"])
def test_invalid_selected_python_precedes_primary_override_and_side_effects(checkout, kind):
    repo, _, selected, _, log = checkout
    if kind == "missing":
        selected.unlink()
    elif kind == "nonexecutable":
        selected.chmod(0o644)
    elif kind == "broken":
        executable(selected, "exit 37\n")
    elif kind == "relative":
        selected = "python3"
    elif kind == "empty":
        selected = ""
    elif kind == "unsupported":
        executable(selected, "echo 3.11.0\n")
    result = run_prepare(checkout, primary=repo, check=False, PIVAN_HARNESS_PYTHON=str(selected))
    assert_preflight_failure(result, log)


def test_supported_contributor_python_without_primary_clone(checkout):
    result = run_prepare(checkout, selected=False)
    assert result.returncode == 0, result.stdout + result.stderr


def test_old_contributor_python_fails_before_dependencies(checkout):
    _, _, _, bin_dir, log = checkout
    executable(bin_dir / "python3", f'exec {shlex.quote(sys.executable)} -c \'import sys; sys.version_info=(3, 8, 0); exec(sys.argv[1])\' "$3"\n')
    result = run_prepare(checkout, selected=False, check=False)
    assert_preflight_failure(result, log)


@pytest.mark.parametrize("kind", ["bare", "relative", "missing", "file", "directory", "subdirectory", "empty"])
def test_invalid_primary_root_rejected_before_dependencies(checkout, kind):
    repo, _, _, _, log = checkout
    plain = repo.parent / "not a repo"
    plain.mkdir()
    values = {"bare": "pivan", "relative": "./checkout with spaces", "missing": repo.parent / "missing",
              "file": repo / "package.json", "directory": plain, "subdirectory": repo / "scripts", "empty": ""}
    result = run_prepare(checkout, primary=values[kind], check=False)
    assert_preflight_failure(result, log)


@pytest.mark.parametrize("kind,action", [
    ("managed-python", "PIVAN_HARNESS_PYTHON"),
    ("contributor-python", "Python 3.9 or newer"),
    ("primary", "PIVAN_PRIMARY_REPO_PATH"),
    ("rust-toolchain", "rustup toolchain install"),
])
def test_operator_wording(checkout, kind, action):
    repo, _, _, bin_dir, _ = checkout
    if kind == "managed-python":
        result = run_prepare(checkout, PIVAN_HARNESS_PYTHON=str(repo.parent / "missing Python"))
    elif kind == "contributor-python":
        executable(bin_dir / "python3", "exit 127\n")
        result = run_prepare(checkout, selected=False, check=False)
    elif kind == "primary":
        result = run_prepare(checkout, primary=str(repo.parent / "missing checkout"))
    else:
        executable(bin_dir / "rustup", "exit 1\n")
        result = run_prepare(checkout)
    assert result.returncode == 1
    assert action in result.stderr


@pytest.mark.parametrize("alias", [False, True])
def test_primary_root_canonicalization_preserves_warning(checkout, alias):
    repo, _, _, _, _ = checkout
    primary = repo
    if alias:
        primary = repo.parent / "primary alias"
        primary.symlink_to(repo, target_is_directory=True)
    result = run_prepare(checkout, primary=primary)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "running in the primary checkout" in result.stderr
    assert "Non-primary" not in result.stdout


def test_distinct_repository_root_keeps_nonprimary_info(checkout):
    repo, env, _, _, _ = checkout
    primary = repo.parent / "other primary"
    subprocess.run(["git", "init", "-q", str(primary)], env=env, check=True)
    result = run_prepare(checkout, primary=primary)
    assert result.returncode == 0, result.stdout + result.stderr
    assert f"Non-primary development checkout detected (primary: {primary})" in result.stdout


def test_linked_worktree_root_is_accepted(checkout):
    repo, env, _, _, _ = checkout
    subprocess.run(["git", "-C", str(repo), "-c", "user.name=Fixture", "-c",
                    "user.email=fixture@example.invalid", "commit", "--allow-empty", "-qm", "fixture"],
                   env=env, check=True)
    linked = repo.parent / "linked worktree"
    subprocess.run(["git", "-C", str(repo), "worktree", "add", "--detach", str(linked)],
                   env=env, check=True, capture_output=True)
    assert (linked / ".git").is_file()
    result = run_prepare(checkout, primary=linked)
    assert result.returncode == 0, result.stdout + result.stderr
    assert f"primary: {linked}" in result.stdout


def test_resolved_primary_alias_is_canonicalized(checkout):
    repo, env, _, _, _ = checkout
    clones = Path(env["PIVAN_REPOSITORIES_ROOT"])
    clones.mkdir()
    (clones / "pivan").symlink_to(repo, target_is_directory=True)
    result = run_prepare(checkout)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "running in the primary checkout" in result.stderr


def test_missing_contributor_python_stops_before_dependencies(checkout):
    _, _, _, bin_dir, log = checkout
    executable(bin_dir / "python3", "exit 127\n")
    result = run_prepare(checkout, selected=False, check=False)
    assert_preflight_failure(result, log)


@pytest.mark.parametrize("importable", [True, False])
def test_vulture_availability_only_warns(checkout, importable):
    _, _, _, bin_dir, _ = checkout
    executable(bin_dir / "python3", f'case "$*" in *"import vulture"*) exit {0 if importable else 1} ;; esac\n'
                                    f'exec {shlex.quote(sys.executable)} "$@"\n')
    result = run_prepare(checkout, selected=False)
    assert result.returncode == 0, result.stdout + result.stderr
    warned = "WARN: Vulture is not importable" in result.stderr
    assert warned is not importable
    if warned:
        assert "docs/contributor-setup.md#prepare-a-checkout" in result.stderr


def hook_config(checkout, *args, check=True):
    repo, env, _, _, _ = checkout
    return subprocess.run(["git", "-C", str(repo), "config", "--local", *args], env=env,
                          check=check, capture_output=True, text=True, timeout=15)


def test_prepare_enables_hook_once(checkout):
    repo, _, _, _, _ = checkout
    result = run_prepare(checkout, check=False)
    assert result.returncode == 0, result.stdout + result.stderr
    assert hook_config(checkout, "--get-all", "core.hooksPath").stdout == ".githooks\n"

    config = repo / ".git/config"
    before = config.stat()
    result = run_prepare(checkout, check=False)
    assert result.returncode == 0, result.stdout + result.stderr
    assert hook_config(checkout, "--get-all", "core.hooksPath").stdout == ".githooks\n"
    after = config.stat()
    assert (after.st_ino, after.st_mtime_ns) == (before.st_ino, before.st_mtime_ns)


def test_custom_hook_path_is_preserved_and_warned_about(checkout):
    hook_config(checkout, "core.hooksPath", "custom hooks")
    result = run_prepare(checkout, check=False)
    assert result.returncode == 0, result.stdout + result.stderr
    assert hook_config(checkout, "--get-all", "core.hooksPath").stdout == "custom hooks\n"


def test_check_only_reports_unset_hook_without_enabling_it(checkout):
    result = run_prepare(checkout)
    assert result.returncode == 0, result.stdout + result.stderr
    assert hook_config(checkout, "--get", "core.hooksPath", check=False).returncode == 1


def test_check_only_reports_missing_pinned_rust_without_installing(checkout):
    _, _, _, bin_dir, log = checkout
    executable(bin_dir / "rustup", 'echo rustup "$@" >> "$COMMAND_LOG"\nexit 1\n')
    result = run_prepare(checkout)
    assert result.returncode == 1, result.stdout + result.stderr
    calls = log.read_text()
    assert "rustup which cargo" in calls
    assert "rustup toolchain install" not in calls
    assert "cargo --version" not in calls


def test_check_only_never_installs_missing_dependencies(checkout):
    repo, _, _, _, log = checkout
    shutil.rmtree(repo / "node_modules")
    result = run_prepare(checkout, primary=repo)
    assert result.returncode == 1
    assert "npm ci" not in log.read_text()
    assert not (repo / "node_modules").exists()
