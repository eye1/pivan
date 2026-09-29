"""Disposable subprocess contracts for development preparation input preflight."""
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
    runtime = repo / "tools/pivan-harness/runtime"
    runtime.mkdir(parents=True)
    for name in ("repository_paths.py", "worktree_paths.py"):
        shutil.copy2(ROOT / "tools/pivan-harness/runtime" / name, runtime / name)
    env = {k: v for k, v in os.environ.items()
           if not k.startswith(("PIVAN_", "GIT_")) and k != "BASH_ENV"}
    subprocess.run(["git", "init", "-q", str(repo)], env=env, check=True)
    (repo / "package.json").write_text("{}")
    (repo / "package-lock.json").write_text("{}")
    (repo / "src-tauri").mkdir()
    (repo / "src-tauri/Cargo.toml").write_text("")
    for name in ("prettier", "vitest", "vite", "tsc", "tauri"):
        path = repo / "node_modules/.bin" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        executable(path, "exit 0\n")
    for name in ("launch-dev.sh", "scripts/dev_bridge.sh", "scripts/smoke_pi_bridge.sh", "scripts/capture_app_window.sh"):
        executable(repo / name, "# wait-health\nexit 0\n")
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log = tmp_path / "commands.log"
    for name in ("node", "npm", "cargo"):
        executable(bin_dir / name, f'echo {name} "$@" >> "$COMMAND_LOG"\necho 22\n')
    selected = executable(tmp_path / "selected Python",
                          f'if [ "$2" = -c ]; then echo 3.12.99; else exec {shlex.quote(sys.executable)} "$@"; fi\n')
    executable(bin_dir / "python3", f'exec {shlex.quote(sys.executable)} "$@"\n')
    home = tmp_path / "home"
    home.mkdir()
    env.update(PATH=f"{bin_dir}:{env['PATH']}", HOME=str(home), COMMAND_LOG=str(log),
               PIVAN_REPOSITORIES_ROOT=str(tmp_path / "clones"))
    return repo, env, selected, bin_dir, log


def run_prepare(checkout, *, selected=True, primary=None, check=True, args=(), **overrides):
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
                            + (["--check"] if check else []) + list(args),
                            env=env, text=True, capture_output=True, timeout=15)
    assert files() == before, "preflight unexpectedly wrote checkout files"
    return result


def assert_preflight_failure(result, log, diagnostic):
    assert result.returncode == 1, result.stdout + result.stderr
    assert diagnostic in result.stderr
    assert "Traceback" not in result.stderr
    assert not log.exists(), log.read_text() if log.exists() else ""


def test_selected_python_beats_old_ambient_resolver(checkout):
    _, _, _, bin_dir, _ = checkout
    executable(bin_dir / "python3", 'echo "AttributeError: str has no attribute removesuffix (old ambient)" >&2\nexit 89\n')
    result = run_prepare(checkout)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "old ambient" not in result.stderr
    assert "Ready for validation" in result.stdout
    assert "cargo metadata --locked" in checkout[4].read_text()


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
    assert_preflight_failure(result, log, "PIVAN_HARNESS_PYTHON")


def test_supported_contributor_python_without_primary_clone(checkout):
    result = run_prepare(checkout, selected=False)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "Non-primary development checkout" in result.stdout


def test_old_contributor_python_fails_before_dependencies(checkout):
    _, _, _, bin_dir, log = checkout
    executable(bin_dir / "python3", f'exec {shlex.quote(sys.executable)} -c \'import sys; sys.version_info=(3, 8, 0); exec(sys.argv[1])\' "$3"\n')
    result = run_prepare(checkout, selected=False, check=False)
    assert_preflight_failure(result, log, "Python 3.9 or newer")


@pytest.mark.parametrize("kind", ["bare", "relative", "missing", "file", "directory", "subdirectory", "empty"])
def test_invalid_primary_root_rejected_before_dependencies(checkout, kind):
    repo, _, _, _, log = checkout
    plain = repo.parent / "not a repo"
    plain.mkdir()
    values = {"bare": "pivan", "relative": "./checkout with spaces", "missing": repo.parent / "missing",
              "file": repo / "package.json", "directory": plain, "subdirectory": repo / "scripts", "empty": ""}
    result = run_prepare(checkout, primary=values[kind], check=False)
    assert_preflight_failure(result, log, "PIVAN_PRIMARY_REPO_PATH")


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


def test_missing_contributor_python_is_actionable(checkout):
    _, _, _, bin_dir, log = checkout
    executable(bin_dir / "python3", "exit 127\n")
    result = run_prepare(checkout, selected=False, check=False)
    assert_preflight_failure(result, log, "Python 3.9 or newer")


def test_check_only_never_installs_missing_dependencies(checkout):
    repo, _, _, _, log = checkout
    shutil.rmtree(repo / "node_modules")
    result = run_prepare(checkout, primary=repo)
    assert result.returncode == 1
    assert "npm dependencies are missing" in result.stderr
    assert "npm ci" not in log.read_text()
    assert not (repo / "node_modules").exists()


@pytest.mark.parametrize("check", [False, True])
@pytest.mark.parametrize("status", [0, 1, 3])
def test_explicit_seed_opt_in_delegates_selected_python_and_preserves_exit_contract(checkout, check, status):
    repo, _, _, _, log = checkout
    seed_log = repo.parent / "seed invocation.json"
    helper = repo / "scripts/rust_worktree_cache.py"
    helper.write_text(
        "import json, sys\nfrom pathlib import Path\n"
        f"Path({str(seed_log)!r}).write_text(json.dumps(sys.argv[1:]))\n"
        f"sys.exit({status})\n"
    )
    cache_root = repo.parent / "cache with spaces ü"
    result = run_prepare(checkout, check=check, args=["--rust-seed-cache", str(cache_root)])
    import json
    assert json.loads(seed_log.read_text()) == [
        "check" if check else "seed", "--checkout", str(repo.resolve()), "--cache-root", str(cache_root)]
    assert result.returncode == (1 if status == 1 else 0), result.stdout + result.stderr
    assert not cache_root.exists()
    assert not (repo / "src-tauri/target").exists()
    if status == 1:
        assert not log.exists(), "unsafe seed request must stop before dependency actions"


def test_no_seed_option_never_invokes_seed_helper(checkout):
    repo, _, _, _, _ = checkout
    (repo / "scripts/rust_worktree_cache.py").write_text("raise RuntimeError('unexpected seed helper')\n")
    result = run_prepare(checkout)
    assert result.returncode == 0, result.stdout + result.stderr
