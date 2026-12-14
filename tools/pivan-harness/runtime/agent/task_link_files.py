from __future__ import annotations

import os
from pathlib import Path


def resolve_link(source: Path, relative: str, workspace: Path) -> Path:
    candidate = source.parent / relative if relative else source
    if not Path(os.path.abspath(candidate)).is_relative_to(workspace):
        raise ValueError("relative target is outside the workspace")
    try:
        resolved = candidate.resolve(strict=True)
    except FileNotFoundError as exc:
        raise ValueError("relative target does not exist") from exc
    except RuntimeError as exc:
        raise ValueError("relative target cannot be resolved") from exc
    if not resolved.is_relative_to(workspace):
        raise ValueError("relative target is outside the workspace")
    return resolved
