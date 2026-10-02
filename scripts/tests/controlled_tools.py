"""Install fresh stdlib-only project-tool stubs, never tools under test.

Callers own disposable roots, environments, mutable state and cleanup. Each call
materializes the supplied current driver; no template/result cache or hardlinks.
The selected Python remains real, but -S avoids unrelated site initialization in
these recording stubs. Do not use this boundary for real interpreter/site probes.
"""
from pathlib import Path
import shlex
import sys


def install_python_tool(path, source, *, driver=None, python_env=None, shell="/bin/sh"):
    """Write an executable plus an inspectable driver; return the executable path.

    A driver may be shared only inside one caller-owned case. python_env preserves
    an explicit fixture interpreter override; absence selects this exact Python.
    Files are ordinary independent writable files; errors propagate to the caller.
    """
    path = Path(path)
    driver = Path(driver) if driver is not None else path.with_name(path.name + ".py")
    if python_env is not None and not python_env.isidentifier():
        raise ValueError("python_env must name an environment variable")
    python = f'"${python_env}"' if python_env else shlex.quote(sys.executable)
    driver.write_text(source)
    path.write_text(
        f"#!{shell}\nexec {python} -S {shlex.quote(str(driver))} "
        f'{shlex.quote(path.name)} "$@"\n'
    )
    path.chmod(0o755)
    return path
