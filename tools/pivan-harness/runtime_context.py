"""Shared execution environment for the independent app and agent adapters."""
from __future__ import annotations

import os
import shlex
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path

import managed_tools

PACKAGE_ROOT = Path(__file__).resolve().parent
RUNTIME_ROOT = PACKAGE_ROOT / "runtime"


@contextmanager
def execution_environment(workspace: Path | None, version: str):
    env = os.environ.copy()
    # A shell startup hook must not replace the adapter's explicit workspace or
    # interpreter after validation (Pi sessions may inherit a routing BASH_ENV).
    env.pop("BASH_ENV", None)
    env.pop("ENV", None)
    # Workspace-free commands never see a stale or unvalidated ambient root.
    env.pop("PIVAN_WORKSPACE_ROOT", None)
    if workspace is not None:
        env["PIVAN_WORKSPACE_ROOT"] = str(workspace)
    env.update({
        "PIVAN_HARNESS_RUNTIME_ROOT": str(RUNTIME_ROOT),
        "PIVAN_HARNESS_PACKAGE_ROOT": str(PACKAGE_ROOT),
        "PIVAN_HARNESS_VERSION": version,
        "PIVAN_HARNESS_PYTHON": sys.executable,
    })
    with tempfile.TemporaryDirectory(prefix="pivan-git-tools-") as temporary:
        directory = Path(temporary)
        managed_tools.write_adapters(directory, PACKAGE_ROOT / "managed_tools.py", sys.executable)
        # Owned shell helpers use bare python3 too. Pin only that name to the
        # selected parent, without exposing its bin directory or project aliases.
        python = directory / "python3"
        python.write_text("#!/bin/sh\nexec " + shlex.quote(sys.executable) + ' "$@"\n')
        python.chmod(0o755)
        env["PATH"] = temporary + os.pathsep + env.get("PATH", "")
        yield env
