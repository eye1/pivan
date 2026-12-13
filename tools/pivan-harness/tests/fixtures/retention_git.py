import os
import subprocess

import pytest


def git(root, *args):
    subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True,
                   env={**os.environ, "GIT_CONFIG_NOSYSTEM": "1"})


def synchronous_maintenance(root):
    for option in ("gc.autoDetach", "maintenance.autoDetach"):
        git(root, "config", option, "false")


@pytest.fixture(scope="session")
def workspace_seed(tmp_path_factory):
    from agent.harness_test_world import build_workspace, write_raw

    root = tmp_path_factory.mktemp("retention-workspace-seed")
    git(root, "init", "-b", "main")
    synchronous_maintenance(root)
    git(root, "config", "user.name", "Retention test")
    git(root, "config", "user.email", "retention@example.invalid")
    epic = build_workspace(root, "E0005-demo")
    write_raw(root / ".gitignore", "scratch.noindex/\n.lock\n")
    legacy_task = epic / "T0001-example"
    write_raw(legacy_task / "checklist.md", "## Status: ✅ Done\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "terminal fixture")
    return root


@pytest.fixture(scope="session")
def repository_seed(tmp_path_factory):
    root = tmp_path_factory.mktemp("retention-repository-seed")
    remote = root / "remote.git"
    primary = root / "demo"
    git(root, "init", "--bare", str(remote))
    synchronous_maintenance(remote)
    git(root, "clone", str(remote), str(primary))
    synchronous_maintenance(primary)
    git(primary, "config", "user.name", "Retention test")
    git(primary, "config", "user.email", "retention@example.invalid")
    git(primary, "switch", "-c", "main")
    (primary / "source.txt").write_text("base\n")
    git(primary, "add", ".")
    git(primary, "commit", "-m", "base")
    git(primary, "push", "origin", "main")
    git(primary, "switch", "-c", "t0001-feature")
    (primary / "source.txt").write_text("delivered feature\n")
    git(primary, "commit", "-am", "feature")
    git(primary, "switch", "main")
    git(primary, "merge", "--no-ff", "t0001-feature", "-m", "merged")
    git(primary, "push", "origin", "main", "t0001-feature")
    return primary, remote
