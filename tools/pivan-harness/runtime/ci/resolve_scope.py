#!/usr/bin/env python3
"""Resolve validate-harness --scope values to epics/ relative epic or epic/task paths.

Accepts E000N, E000N-slug, epics/... and absolute epic/task paths. Prints one
resolved value per line; exits 2 with a message for unknown or ambiguous values.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path


def resolve(root: Path, raw: str) -> str:
    epics = root / "epics"
    value = raw.strip()
    if re.fullmatch(r"E[0-9]{4}", value):
        matches = sorted(path for path in epics.glob(value + "-*") if path.is_dir())
        if len(matches) != 1:
            raise ValueError(f"--scope {raw!r} matches {len(matches)} epic folders")
        path = matches[0]
    else:
        path = Path(value)
        if not path.is_absolute():
            relative = value[len("epics/"):] if value.startswith("epics/") else value
            path = epics / relative if re.match(r"^E[0-9]{4}-", relative) else root / value
    try:
        rel = path.resolve().relative_to(epics.resolve())
    except ValueError:
        raise ValueError(f"--scope {raw!r} is not an epic or task under epics/") from None
    if not rel.parts or not re.match(r"^E[0-9]{4}-", rel.parts[0]) or not (epics / rel.parts[0]).is_dir():
        raise ValueError(f"--scope {raw!r} does not name an existing epic")
    parts = rel.parts[:1]
    if len(rel.parts) > 1 and re.match(r"^T[0-9]{4}-", rel.parts[1]):
        if not (epics / rel.parts[0] / rel.parts[1]).is_dir():
            raise ValueError(f"--scope {raw!r} does not name an existing task")
        parts = rel.parts[:2]
    return "/".join(parts)


def main(argv: list[str]) -> int:
    root = Path(argv[0]).resolve()
    try:
        resolved = [resolve(root, value) for value in argv[1:]]
    except ValueError as error:
        print(f"pivan-harness validate-harness: {error}", file=sys.stderr)
        return 2
    print("\n".join(dict.fromkeys(resolved)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
