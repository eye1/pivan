"""Test-only Git selection; production adapters deliberately remain per-call.

Disposable repository fixtures need real compatible Git, not repeated managed
selection on every Git invocation. Explicit adapter tests install their own PATH
or call the production CLI and still exercise the real runtime boundary.
"""
from contextlib import contextmanager
import importlib.util
import os
from pathlib import Path
import shutil
import tempfile


_spec = importlib.util.spec_from_file_location(
    "fixture_managed_tools", Path(__file__).resolve().parents[1] / "managed_tools.py"
)
policy = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(policy)


@contextmanager
def fixture_git_path(environment):
    """Replace only an inherited Pivan Git adapter, for this test invocation.

    Reuse the authoritative read-only selector (including version/trust checks).
    Selection failure is fatal, never a reason to skip tests or accept old Git.
    Ordinary contributor/hosted Git and fixture-owned tools are left alone.
    """
    original = environment.get("PATH")
    current = shutil.which("git", path=original)
    if current is None or not policy.is_adapter(Path(current)):
        yield None
        return

    selected = policy.select(
        "git", path=original,
        root=Path(environment.get("PIVAN_MANAGED_GIT_TOOLS_ROOT", str(policy.MANAGED_ROOT))),
    )
    # A Git-only directory must not promote Homebrew Python/Node/gh on PATH.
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
