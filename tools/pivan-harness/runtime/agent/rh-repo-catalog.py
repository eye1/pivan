#!/usr/bin/env python3
from __future__ import annotations

import argparse
import sys

sys.dont_write_bytecode = True

from repo_catalog import verify_file
from caller_paths import resolve_arg


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="pivan-harness repo-catalog")
    commands = parser.add_subparsers(dest="command", required=True)
    verify = commands.add_parser("verify", help="Read-only Repository Catalog Schema v1 verification")
    verify.add_argument("paths", type=resolve_arg, nargs="+")
    args = parser.parse_args(argv)
    failed = False
    for path in args.paths:
        diagnostics = verify_file(path)
        if diagnostics:
            failed = True
            print("\n".join(diagnostics), file=sys.stderr)
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
