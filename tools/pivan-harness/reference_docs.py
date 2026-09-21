"""Read-only, package-relative access to Pivan's offline reference documents."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

REFERENCE_ROOT = Path(__file__).resolve().parent / "references"
REFERENCE_NAMES = (
    "checklist-schema.md",
    "kanban-json-schema.md",
    "kanban.schema.json",
    "workspace-hygiene.md",
)


def reference_path(name: str) -> Path:
    if name not in REFERENCE_NAMES:
        raise ValueError(f"unknown reference: {name!r}; use 'pivan-harness docs list'")
    path = (REFERENCE_ROOT / name).resolve()
    if path.parent != REFERENCE_ROOT.resolve() or not path.is_file():
        raise ValueError(f"reference payload missing or unsafe: {name}; repair/reinstall Pivan")
    return path


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="pivan-harness docs",
        description="Read packaged Pivan references offline; no workspace required.",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("list", help="list all available reference filenames")
    for command, help_text in (("show", "print UTF-8 contents"), ("path", "print an absolute readable path")):
        commands.add_parser(command, help=help_text).add_argument("name")
    args = parser.parse_args(argv)
    try:
        names = REFERENCE_NAMES if args.command == "list" else (args.name,)
        # Read before emitting any result so missing/unreadable payload fails clearly.
        paths = [reference_path(name) for name in names]
        contents = [path.read_text(encoding="utf-8") for path in paths]
        if args.command == "list":
            print("\n".join(REFERENCE_NAMES))
        elif args.command == "path":
            print(paths[0])
        else:
            print(contents[0], end="")
    except (OSError, UnicodeError, ValueError) as error:
        print(f"pivan-harness docs: {error}", file=sys.stderr)
        return 1
    return 0
