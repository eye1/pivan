from __future__ import annotations

import os
import sys
from pathlib import Path


def _anchored(base: Path, relative: Path) -> Path:
    path = base
    for part in relative.parts:
        if part == "..":
            if path.is_symlink() or not path.is_dir():
                return base / relative
            path = path.parent
        else:
            path /= part
    return path


def _present(path: Path) -> bool:
    try:
        path.lstat()
    except (FileNotFoundError, NotADirectoryError, ValueError):
        return False
    except OSError:
        pass
    return True


def resolve_relative(value: str | os.PathLike, caller: Path, workspace: Path | None, *,
                     for_creation: bool = False) -> Path:
    path = Path(value).expanduser()
    if path.is_absolute():
        return path
    from_caller = _anchored(caller, path)
    if workspace is None or _present(from_caller):
        return from_caller
    from_workspace = _anchored(workspace, path)
    if _present(from_workspace):
        return from_workspace
    if for_creation:
        for caller_parent, workspace_parent in zip(from_caller.parents, from_workspace.parents):
            if _present(caller_parent):
                break
            if _present(workspace_parent):
                return from_workspace
    return from_caller


def resolve_arg(value: str | os.PathLike, *, for_creation: bool = False) -> Path:
    caller = Path(os.environ.get("PIVAN_INVOKER_CWD") or os.getcwd())
    root = os.environ.get("PIVAN_WORKSPACE_ROOT")
    return resolve_relative(value, caller, Path(root) if root else None, for_creation=for_creation)


if __name__ == "__main__":
    print(resolve_arg(sys.argv[1]))
