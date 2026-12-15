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


SELECTED_GIT_INJECTION = """\
import importlib.machinery, os, subprocess, sys, types
from pathlib import Path
class _Finder:
    def find_spec(self, name, path, target=None):
        if name != "workspace_publish_git":
            return None
        sys.meta_path.remove(self)
        spec = importlib.machinery.PathFinder.find_spec(name, path)
        load = spec.loader.exec_module
        def exec_module(module):
            load(module)
            helper = [sys.executable, str(Path(module.managed_tools.__file__)), "helper-run", "git"]
            managed = set(os.environ.get("PUBLISH_MANAGED_GIT", "").split())
            selected = []
            def subcommand(argv):
                index = 5
                while argv[index] in ("-C", "-c"):
                    index += 2
                return argv[index]
            def popen(argv, *args, **kwargs):
                if argv[:4] == helper and subcommand(argv) not in managed:
                    if not selected:
                        selected.append(module.managed_tools.select("git")["path"])
                    argv = [selected[0], *argv[5:]]
                return subprocess.Popen(argv, *args, **kwargs)
            module.subprocess = types.SimpleNamespace(**{**vars(subprocess), "Popen": popen})
        spec.loader.exec_module = exec_module
        return spec
sys.meta_path.insert(0, _Finder())
"""


def selected_git_env(root):
    injection = Path(root).parent / "publish-selected-git"
    if not injection.exists():
        write_raw(injection / "sitecustomize.py", SELECTED_GIT_INJECTION)
    return {"PYTHONPATH": str(injection)}


def invoke(root, *args, package=PACKAGE, env=None, managed_helper=()):
    if managed_helper is not True:
        env = {**selected_git_env(root), "PUBLISH_MANAGED_GIT": " ".join(managed_helper), **(env or {})}
    environment = isolated_env(env, workspace=root, drop_prefixes=("GIT_",))
    result = cli(package / "cli.py", "--workspace", root, "workspace-publish", *args, cwd=root, env=environment)
    assert result.stdout and result.json is not None, (result.returncode, result.stdout, result.stderr)
    return result, result.json


REF = "epics/E0005-example/content/reference.md"
KEEP = "epics/E0005-example/content/.gitkeep"
