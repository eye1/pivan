"""Shared execution environment for the independent app and agent adapters."""
from __future__ import annotations

import os
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path

import managed_tools

PACKAGE_ROOT = Path(__file__).resolve().parent
RUNTIME_ROOT = PACKAGE_ROOT / "runtime"


@contextmanager
def execution_environment(workspace: Path, version: str):
    env = os.environ.copy()
    # A shell startup hook must not replace the adapter's explicit workspace or
    # interpreter after validation (Pi sessions may inherit a routing BASH_ENV).
    env.pop("BASH_ENV", None)
    env.pop("ENV", None)
    env.update({
        "PIVAN_WORKSPACE_ROOT": str(workspace),
        "PIVAN_HARNESS_RUNTIME_ROOT": str(RUNTIME_ROOT),
        "PIVAN_HARNESS_PACKAGE_ROOT": str(PACKAGE_ROOT),
        "PIVAN_HARNESS_VERSION": version,
        "PIVAN_HARNESS_PYTHON": sys.executable,
    })
    with tempfile.TemporaryDirectory(prefix="pivan-git-tools-") as temporary:
        managed_tools.write_adapters(Path(temporary), PACKAGE_ROOT / "managed_tools.py", sys.executable)
        env["PATH"] = temporary + os.pathsep + env.get("PATH", "")
        yield env
