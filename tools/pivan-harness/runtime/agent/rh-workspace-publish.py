#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from workspace_publish import Publisher
from workspace_publish_rules import MARKER


HELP = """Commit and push operator-approved exact files in the primary workspace to main,
without a task, worktree or PR. Use only after the operator approved both the edit
and its publication; this command enforces safety boundaries, not that approval.

Examples:
  pivan-harness workspace-publish --message "Fix epic reference" \\
      --path epics/E0005-example/content/reference.md
  pivan-harness workspace-publish --observe <full-sha>    # check an earlier publish
  pivan-harness workspace-publish --resume <full-sha> --path <same paths>   # retry its push

Each --path is one literal file (whole working file); give both ends of a rename.
Refuses if main has unpublished commits, paths are unsafe or another writer is active.

Result JSON "state": published | no-op (exit 0); refused | local | pending | unknown
(exit 3; only published means it reached origin/main). Invalid arguments exit 2.
JSON is indented on a terminal, one line when piped."""


def main(argv=None):
    parser = argparse.ArgumentParser(prog="pivan-harness workspace-publish", description=HELP,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--message", help="Nonempty message; explicitly publish approved whole working files")
    action.add_argument("--observe", metavar="SHA", help="Observe the original marked commit, without commit/push")
    action.add_argument("--resume", metavar="SHA", help="Explicitly retry only the original marked commit, never recommit")
    parser.add_argument("--path", action="append", default=[], help="Literal workspace-relative FILE; repeat for each endpoint")
    args = parser.parse_args(argv)
    if args.message is not None and (not args.message.strip() or "\x00" in args.message or MARKER in args.message):
        parser.error("require a nonempty message without a reserved publication marker")
    if (args.observe and args.path) or (not args.observe and not args.path):
        parser.error("commit/resume require exact --path selections; observe accepts no paths")
    publisher = Publisher(os.environ.get("PIVAN_WORKSPACE_ROOT", ""))
    try:
        result = publisher.publish(args.path, args.message, args.resume, args.observe)
    except (ValueError, OSError) as error:
        result = publisher.failed_result(error)
    result["paths"] = args.path
    print(json.dumps(result, ensure_ascii=True, sort_keys=True, indent=2 if sys.stdout.isatty() else None))
    return 0 if result["state"] in {"published", "no-op"} else 3


if __name__ == "__main__":
    raise SystemExit(main())
