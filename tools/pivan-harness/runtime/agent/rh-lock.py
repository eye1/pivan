#!/usr/bin/env python3
"""
Usage: pivan-harness lock <path-to-lock-file> [--force] [--session-id <id>] [--session-label <label>]

Acquire or refresh a task lock (the rh-task skill's lock workflow) in one call.

Exit codes:
  0 — lock created or updated successfully (or force-claimed)
  1 — lock held by different owner (rejected)
  2 — usage error (bad arguments)
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path


def main() -> int:
    args = sys.argv[1:]
    if args in (["--help"], ["-h"]):
        print(__doc__.strip())
        return 0

    force = False
    session_id: str | None = None
    session_label: str | None = None
    lock_path: str | None = None

    i = 0
    while i < len(args):
        if args[i] == "--force":
            force = True
        elif args[i] == "--session-id" and i + 1 < len(args):
            i += 1
            session_id = args[i]
        elif args[i] == "--session-label" and i + 1 < len(args):
            i += 1
            session_label = args[i]
        elif not args[i].startswith("--") and lock_path is None:
            lock_path = args[i]
        else:
            print("Usage: pivan-harness lock <path-to-lock-file> [--force] [--session-id <id>] [--session-label <label>]", file=sys.stderr)
            return 2
        i += 1

    if not lock_path:
        print("Error: lock file path required", file=sys.stderr)
        return 2

    owner = _get_owner()
    started = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    if os.path.exists(lock_path):
        try:
            with open(lock_path, "r", encoding="utf-8") as f:
                existing = json.load(f)
            existing_owner = existing.get("owner", "")
            existing_started = existing.get("started", "")
        except (json.JSONDecodeError, OSError):
            # Corrupt lock — treat as absent and overwrite
            existing_owner = ""
            existing_started = ""

        if existing_owner == owner:
            # Same owner — update timestamp
            _write_lock(lock_path, owner, started)
            print(f"🔒 Lock updated: {os.path.basename(os.path.dirname(lock_path))}")
            return 0

        if existing_owner == "":
            # Corrupt or ownerless lock — overwrite
            _write_lock(lock_path, owner, started)
            task_slug = os.path.basename(os.path.dirname(lock_path))
            print(f"🔒 Locked {task_slug}")
            return 0

        if force:
            # Different owner, force claim
            _write_lock(lock_path, owner, started)
            print(f"⚡ Force-claimed from {existing_owner}")
            return 0

        # Different owner, no force — reject
        print(f"⚠️  Locked by {existing_owner} since {existing_started}", file=sys.stderr)
        return 1

    # No lock exists — create
    os.makedirs(os.path.dirname(lock_path), exist_ok=True)
    _write_lock(lock_path, owner, started)
    task_slug = os.path.basename(os.path.dirname(lock_path))
    print(f"🔒 Locked {task_slug}")
    return 0


def _get_owner() -> str:
    """Resolve owner from git config, fall back to $USER."""
    try:
        result = subprocess.run(
            ["git", "config", "user.name"],
            capture_output=True, text=True, timeout=2
        )
        name = result.stdout.strip()
        if name:
            return name
    except (OSError, subprocess.TimeoutExpired):
        pass
    return os.environ.get("USER", "unknown")


def _write_lock(lock_path: str, owner: str, started: str) -> None:
    """Record canonical admission before the atomic execution-lock write."""
    path = Path(lock_path).absolute()
    if len(path.parents) >= 4 and path.parents[2].name == "epics":
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from task_resource_fence import admission, invalidate
        with admission(path.parents[3]):
            if (path.parent / "checklist.md").is_file():
                invalidate(path.parents[3], path.parent)
            _atomic_write_lock(lock_path, owner, started)
    else:
        _atomic_write_lock(lock_path, owner, started)


def _atomic_write_lock(lock_path: str, owner: str, started: str) -> None:
    """Atomically write lock file via temp + os.replace."""
    payload = {"owner": owner, "started": started}
    dir_name = os.path.dirname(lock_path)
    fd, tmp_path = tempfile.mkstemp(dir=dir_name, prefix=".lock-tmp-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2)
            f.write("\n")
        os.replace(tmp_path, lock_path)
    except Exception:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise


def _find_workspace_root(start_path: str) -> str | None:
    """Walk up from start_path to find workspace root (contains AGENTS.md + epics/)."""
    current = os.path.dirname(os.path.abspath(start_path))
    while True:
        if os.path.exists(os.path.join(current, "AGENTS.md")) and os.path.exists(os.path.join(current, "epics")):
            return current
        parent = os.path.dirname(current)
        if parent == current:
            return None
        current = parent


def _derive_task_path(lock_path: str, workspace_root: str) -> str | None:
    """Derive task directory from a lock file path inside epics/<epic>/<task>/.lock."""
    try:
        rel = os.path.relpath(lock_path, workspace_root)
    except ValueError:
        return None
    parts = rel.split(os.sep)
    if len(parts) < 4 or parts[0] != "epics":
        return None
    return os.path.join(workspace_root, parts[0], parts[1], parts[2])


def _detect_session_id(workspace_root: str) -> str:
    """Best-effort session ID detection.

    - pi harness: checks for session file via pi extension directory
    - Fallback: local PID-based identifier
    """
    # pi harness detection
    pi_ext = os.path.join(workspace_root, ".pi", "extensions")
    if os.path.isdir(pi_ext):
        # Try to find pi session files in common locations
        pi_sessions = os.path.join(workspace_root, ".pi", "sessions")
        if os.path.isdir(pi_sessions):
            try:
                files = sorted(os.listdir(pi_sessions))
                if files:
                    return os.path.join(pi_sessions, files[-1])
            except OSError:
                pass
        return f"pi:pid:{os.getpid()}"

    return f"local:pid:{os.getpid()}"


if __name__ == "__main__":
    raise SystemExit(main())
