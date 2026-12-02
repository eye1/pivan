from contextlib import contextmanager
import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


_spec = importlib.util.spec_from_file_location(
    "fixture_managed_tools", Path(__file__).resolve().parents[1] / "managed_tools.py"
)
policy = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(policy)


_repository_seeds = None


@contextmanager
def repository_seed_cache(root):
    global _repository_seeds
    previous = _repository_seeds
    _repository_seeds = (root, {})
    try:
        yield
    finally:
        _repository_seeds = previous


@contextmanager
def _synchronous_seed_maintenance():
    count = int(os.environ.get("GIT_CONFIG_COUNT", "0"))
    updates = {"GIT_CONFIG_COUNT": str(count + 2)}
    for index, key in enumerate(("gc.autoDetach", "maintenance.autoDetach"), count):
        updates[f"GIT_CONFIG_KEY_{index}"] = key
        updates[f"GIT_CONFIG_VALUE_{index}"] = "false"
    previous = {key: os.environ.get(key) for key in updates}
    try:
        os.environ.update(updates)
        yield
    finally:
        for key, value in previous.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value


def copy_repository_seed(destination, *, name=None, email=None, bare=False, synchronous=False):
    if _repository_seeds is None:
        return False
    root, seeds = _repository_seeds
    key = (name, email, bare, synchronous)
    if key not in seeds:
        seed = Path(tempfile.mkdtemp(prefix="empty-", dir=root))
        def git(*args):
            subprocess.run(["git", "-C", str(seed), *args], check=True, capture_output=True)
        git("init", "--bare" if bare else "--initial-branch=main")
        if name is not None:
            git("config", "user.name", name)
            git("config", "user.email", email)
            git("config", "commit.gpgsign", "false")
        if synchronous:
            for config in (("receive.autogc",) if bare else ("gc.autoDetach", "maintenance.autoDetach")):
                git("config", config, "false")
        seeds[key] = seed
    source = seeds[key]
    shutil.copytree(source if bare else source / ".git",
                    destination if bare else destination / ".git")
    return True


def copy_repository_layout(destination, *, key, build):
    if _repository_seeds is None:
        return False
    root, seeds = _repository_seeds
    cache_key = ("layout", key)
    if cache_key not in seeds:
        seed = Path(tempfile.mkdtemp(prefix="layout-", dir=root))
        with _synchronous_seed_maintenance():
            build(seed)
        if any(not child.is_dir() or child.is_symlink() for child in seed.iterdir()):
            raise ValueError("repository layout seeds require ordinary child directories")
        seeds[cache_key] = seed
    children = list(seeds[cache_key].iterdir())
    for child in children:
        if os.path.lexists(Path(destination) / child.name):
            raise FileExistsError(Path(destination) / child.name)
    for child in children:
        shutil.copytree(child, Path(destination) / child.name)
    return True


@contextmanager
def fixture_git_path(environment):
    original = environment.get("PATH")
    current = shutil.which("git", path=original)
    if current is None or not policy.is_adapter(Path(current)):
        yield None
        return

    selected = policy.select(
        "git", path=original,
        root=Path(environment.get("PIVAN_MANAGED_GIT_TOOLS_ROOT", str(policy.MANAGED_ROOT))),
    )
    with tempfile.TemporaryDirectory(prefix="pivan-test-git-") as directory:
        (Path(directory) / "git").symlink_to(selected["path"])
        environment["PATH"] = directory + os.pathsep + (original or "")
        try:
            yield selected
        finally:
            if original is None:
                environment.pop("PATH", None)
            else:
                environment["PATH"] = original
