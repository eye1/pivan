#!/usr/bin/env python3
"""Retain inspected local smoke evidence; never commit or upload image assets.

The historical pr-smoke-assets command name is retained for compatibility.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import uuid

from local_smoke_evidence import PREFIX
from task_scratch import no_symlink_components, task_scratch_path


def raster(data, extension):
    return {
        ".png": data.startswith(b"\x89PNG\r\n\x1a\n"),
        ".jpg": data.startswith(b"\xff\xd8\xff"),
        ".jpeg": data.startswith(b"\xff\xd8\xff"),
        ".gif": data.startswith((b"GIF87a", b"GIF89a")),
        ".webp": data.startswith(b"RIFF") and data[8:12] == b"WEBP",
    }.get(extension, False)


def git(source, *args):
    result = subprocess.run(["git", "-C", str(source), *args], text=True, capture_output=True, check=False)
    if result.returncode:
        raise ValueError("source Git probe failed: " + result.stderr.strip())
    return result.stdout.strip()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-worktree", required=True)
    parser.add_argument("--task", required=True)
    parser.add_argument("--task-path", default=os.environ.get("PIVAN_TASK_PATH"))
    parser.add_argument("--label", required=True)
    parser.add_argument("--analysis", required=True, help="Actual visual inspection result; inspect the image first")
    parser.add_argument("--screenshot", action="append", required=True)
    parser.add_argument("--dry-run", action="store_true")
    for old in ("repo", "head", "durable-ref"):
        parser.add_argument("--" + old, help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    try:
        source = Path(args.source_worktree)
        if not source.is_absolute() or not source.is_dir():
            raise ValueError("--source-worktree must be an existing absolute Git worktree root")
        source = source.resolve()
        workspace = Path(os.path.abspath(os.environ["PIVAN_WORKSPACE_ROOT"]))
        if source == workspace.resolve() or Path(git(source, "rev-parse", "--show-toplevel")).resolve() != source:
            raise ValueError("select the source Git root, not control workspace or nested directory")
        if not args.task_path:
            raise ValueError("supply full --task-path or PIVAN_TASK_PATH; task-ID-only lookup is forbidden")
        task = Path(os.path.abspath(args.task_path))
        scratch = task_scratch_path(task, workspace, create=False)
        if args.task != task.name[:5] or not args.label.strip() or not args.analysis.strip():
            raise ValueError("task ID/context mismatch or missing scenario/visual analysis")
        revision = git(source, "rev-parse", "HEAD")
        dirty = bool(git(source, "status", "--porcelain"))
        folder = scratch / "screenshots"
        no_symlink_components(folder, workspace)
        prepared = []
        # Validate every input before creating/copying anything; bounded and no-follow.
        for value in args.screenshot:
            path = Path(value)
            if not path.is_absolute():
                path = source / path
            if path.is_relative_to(Path(args.source_worktree)):
                path = source / path.relative_to(Path(args.source_worktree))
            boundary = scratch if path.is_relative_to(scratch) else source
            if not path.is_relative_to(boundary):
                raise ValueError("screenshot must be inside task scratch or selected source worktree")
            no_symlink_components(path, boundary)
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(fd, "rb") as stream:
                import stat
                if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
                    raise ValueError("screenshot is not a regular file")
                data = stream.read(16 * 1024 * 1024 + 1)
            if not data or len(data) > 16 * 1024 * 1024 or not raster(data, path.suffix.lower()):
                raise ValueError("invalid/oversized screenshot; expected PNG/JPEG/WebP/GIF")
            prepared.append((path, data))
        print("## Local smoke screenshots\n\nImages are local-only, temporary, not remotely viewable, and expire with task scratch cleanup.")
        if args.repo or args.head or args.durable_ref:
            print("Deprecated remote-ref options ignored: no Git assets or links are generated.", file=sys.stderr)
        if not args.dry_run:
            folder.mkdir(parents=True, exist_ok=True)
            no_symlink_components(folder, workspace)
        for path, data in prepared:
            local = path if path.parent == folder else folder / (datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S.%fZ") + "-" + uuid.uuid4().hex + path.suffix.lower())
            if not args.dry_run and local != path:
                with tempfile.NamedTemporaryFile(dir=folder, prefix=".capture-", delete=False) as output:
                    temporary = Path(output.name)
                    try:
                        output.write(data)
                        output.flush()
                        os.fsync(output.fileno())
                        os.replace(temporary, local)
                    finally:
                        temporary.unlink(missing_ok=True)
            record = {"task": str(task.relative_to(workspace)), "scenario": args.label,
                      "screenshot": str(local.relative_to(workspace)), "capture": "passed", "inspection": "passed",
                      "analysis": args.analysis, "sourceRevision": revision, "sourceDirty": dirty,
                      "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data),
                      "inspectedAt": datetime.now(timezone.utc).isoformat(), "temporary": True}
            if args.dry_run:
                print("Dry run: inputs validated; no capture/inspection evidence emitted or files written.")
            else:
                print(PREFIX + json.dumps(record, ensure_ascii=False))
        return 0
    except (OSError, ValueError, KeyError) as error:
        print("pr-smoke-assets: " + str(error), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
