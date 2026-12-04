import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from fixture_git import copy_repository_layout

PACKAGE = Path(__file__).resolve().parents[2]


def git(root, *args, check=True):
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, check=check)
    return result.stdout.strip()


def initialize_repository(directory):
    root, remote = directory / "selected workspace", directory / "origin.git"
    root.mkdir()
    git(root, "init", "-b", "main")
    git(root, "init", "--bare", str(remote))
    git(remote, "symbolic-ref", "HEAD", "refs/heads/main")
    git(root, "config", "user.email", "fixture@example.invalid")
    git(root, "config", "user.name", "Fixture")
    (root / "epics/E0005-example/content").mkdir(parents=True)
    for name, content in {"AGENTS.md": "# Rules\n", "README.md": "# Index\n", ".gitignore": ".pivan-state-log/\nartifacts/\n",
                          "epics/E0005-example/content/reference.md": "original\n",
                          "epics/E0005-example/content/.gitkeep": "", "unrelated.md": "base\n"}.items():
        (root / name).write_text(content)
    git(root, "add", ".")
    git(root, "commit", "-m", "initial")
    git(root, "remote", "add", "origin", str(remote))
    git(root, "push", "-u", "origin", "main")
    return root, remote


@pytest.fixture
def repository(tmp_path):
    if not copy_repository_layout(tmp_path, key="workspace-operational-publish", build=initialize_repository):
        return initialize_repository(tmp_path)
    root, remote = tmp_path / "selected workspace", tmp_path / "origin.git"
    git(root, "remote", "set-url", "origin", str(remote))
    return root, remote


@pytest.fixture(scope="module")
def publish_module():
    spec = importlib.util.spec_from_file_location(
        "workspace_publish", PACKAGE / "runtime/agent/rh-workspace-publish.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def invoke(root, *args, package=PACKAGE, env=None):
    environment = {k: v for k, v in os.environ.items() if not k.startswith("GIT_") and not k.startswith("PIVAN_")}
    environment.update(env or {})
    result = subprocess.run([sys.executable, str(package / "cli.py"), "--workspace", str(root),
                             "workspace-publish", *args], env=environment, capture_output=True, text=True)
    assert result.stdout, (result.returncode, result.stderr)
    return result, json.loads(result.stdout)


REF = "epics/E0005-example/content/reference.md"
KEEP = "epics/E0005-example/content/.gitkeep"
