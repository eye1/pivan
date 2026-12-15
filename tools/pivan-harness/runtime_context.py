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
    env.pop("BASH_ENV", None)
    env.pop("ENV", None)
    env.pop("PIVAN_WORKSPACE_ROOT", None)
    env.pop("PIVAN_INVOKER_CWD", None)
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
        managed_tools._write_executable(directory / "python3", "#!/bin/sh\nexec " + shlex.quote(sys.executable) + ' "$@"\n')
        env["PATH"] = temporary + os.pathsep + env.get("PATH", "")
        yield env
