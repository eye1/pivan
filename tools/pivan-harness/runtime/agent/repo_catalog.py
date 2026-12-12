from __future__ import annotations

from pathlib import Path

from repo_catalog_rules import LIMIT, parse as parse, require, unique as unique, verify


def verify_file(path: Path) -> list[str]:
    try:
        with path.open("rb") as stream:
            raw = stream.read(LIMIT + 1)
        require(len(raw) <= LIMIT, "catalog exceeds size bound")
        return verify(raw.decode("utf-8"), str(path))
    except (OSError, UnicodeError, RuntimeError) as exc:
        return [f"{path}:1: cannot read catalog: {exc}"]
