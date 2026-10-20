"""Immutable Git seed construction; each test copies independent files/objects.

Only repeated initial history is amortized. Checkout registrations, owner receipts,
resource effects and test mutations remain real and test-local. No hardlinks,
alternates, shared writable repositories or cached test results.
"""
import os
import subprocess

import pytest


def git(root, *args):
    subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True,
                   env={**os.environ, "GIT_CONFIG_NOSYSTEM": "1"})


def synchronous_maintenance(root):
    # A returned seed must be immutable before copytree enumerates its objects.
    # Keep real automatic maintenance, but never let it outlive a seed command.
    for option in ("gc.autoDetach", "maintenance.autoDetach"):
        git(root, "config", option, "false")


@pytest.fixture(scope="session")
def workspace_seed(tmp_path_factory):
    root = tmp_path_factory.mktemp("retention-workspace-seed")
    git(root, "init", "-b", "main")
    synchronous_maintenance(root)
    git(root, "config", "user.name", "Retention test")
    git(root, "config", "user.email", "retention@example.invalid")
    (root / ".gitignore").write_text("tmp/\n.lock\n")
    task = root / "epics/E0005-demo/T0001-example"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text("## Status: ✅ Done\n")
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
