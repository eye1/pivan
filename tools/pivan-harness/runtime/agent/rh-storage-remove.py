#!/usr/bin/env python3
"""Remove exact named storage-report candidates from the selected workspace.

  pivan-harness storage-remove <exact-path>... [--dry-run] [--json]

Each path must be an exact absolute path inside the workspace scratch, artifacts,
repositories or worktree roots, and must still be a removal candidate under a
fresh check (the same rules as storage-report). Roots, task files, Git metadata,
tracked files, checkouts in Main repos, shared artifacts and anything in use or
inside its retention window are kept with a reason. Globs, categories and
recursive substitutes are not accepted.

Removal holds the workspace maintenance admission and the native storage-change
lease (the measured root is stamped so the Storage footer re-measures). Worktrees
use a non-forced git worktree remove that keeps branches and refs.
--dry-run performs every check without any lease, stamp or effect.

Exit 0 when every path was removed or absent (or would be removed), 1 when any
path was kept or only partly removed, 2 on usage errors.
"""
import argparse
import json
import os
from pathlib import Path
import sys

import storage_remove


def main():
    parser = argparse.ArgumentParser(prog="pivan-harness storage-remove",
                                     formatter_class=argparse.RawDescriptionHelpFormatter,
                                     description=__doc__)
    parser.add_argument("paths", nargs="+", metavar="exact-path", help="exact absolute path to remove")
    parser.add_argument("--dry-run", action="store_true", help="check every path without removing or stamping")
    parser.add_argument("--json", action="store_true", help="print the machine-readable result")
    args = parser.parse_args()
    try:
        result = storage_remove.execute(Path(os.environ["PIVAN_WORKSPACE_ROOT"]), args.paths, dry_run=args.dry_run)
    except (OSError, ValueError, KeyError) as exc:
        print(json.dumps({"schemaVersion": storage_remove.SCHEMA_VERSION, "state": "failed",
                          "error": str(exc)[:1000]}) if args.json else f"storage-remove failed: {exc}",
              file=sys.stdout if args.json else sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True) if args.json else storage_remove.render(result))
    return result["exitCode"]


if __name__ == "__main__":
    sys.exit(main())
