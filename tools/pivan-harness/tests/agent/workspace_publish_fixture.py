import subprocess
from pathlib import Path

import pytest

from fixture_git import copy_repository_layout
from harness_kit import build_workspace, cli, git as setup_git, init_repository, isolated_env, write_raw

PACKAGE = Path(__file__).resolve().parents[2]


def git(root, *args, check=True):
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, check=check,
                            env=isolated_env(drop_prefixes=("GIT_",)))
    return result.stdout.strip()


def initialize_repository(directory):
    root = init_repository(directory / "selected workspace", name="Fixture", email="fixture@example.invalid",
                           synchronous=True)
    remote = init_repository(directory / "origin.git", bare=True, synchronous=True)
    setup_git(remote, "symbolic-ref", "HEAD", "refs/heads/main")
    build_workspace(root, "E0005-example")
    for name, content in {".gitignore": ".pivan-state-log/\nartifacts/\n", REF: "original\n",
                          KEEP: "", "unrelated.md": "base\n"}.items():
        write_raw(root / name, content)
    setup_git(root, "add", ".")
    setup_git(root, "commit", "-m", "initial")
    setup_git(root, "remote", "add", "origin", str(remote))
    setup_git(root, "push", "-u", "origin", "main")
    return root, remote


@pytest.fixture
def repository(tmp_path):
    if not copy_repository_layout(tmp_path, key="workspace-operational-publish", build=initialize_repository):
        return initialize_repository(tmp_path)
    root, remote = tmp_path / "selected workspace", tmp_path / "origin.git"
    setup_git(root, "remote", "set-url", "origin", str(remote))
    return root, remote


@pytest.fixture(scope="module")
def publish_module():
    with pytest.MonkeyPatch.context() as patch:
        patch.syspath_prepend(str(PACKAGE))
        import workspace_publish

    return workspace_publish


def invoke(root, *args, package=PACKAGE, env=None):
    environment = isolated_env(env, workspace=root, drop_prefixes=("GIT_",))
    result = cli(package / "cli.py", "--workspace", root, "workspace-publish", *args, cwd=root, env=environment)
    assert result.stdout and result.json is not None, (result.returncode, result.stdout, result.stderr)
    return result, result.json


REF = "epics/E0005-example/content/reference.md"
KEEP = "epics/E0005-example/content/.gitkeep"
