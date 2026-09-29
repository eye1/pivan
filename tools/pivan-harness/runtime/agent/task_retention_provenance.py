"""Bounded Git lifecycle provenance; commit timestamps are never retention clocks."""
from functools import lru_cache
import json
import os
import re
import subprocess

from task_retention_policy import semantic_transition


def git(root, *args, optional=False):
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True,
                            text=True, timeout=30, check=False,
                            env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"})
    if result.returncode or result.stderr.strip():
        if optional:
            return None
        raise ValueError("Git lifecycle provenance unavailable: " + result.stderr.strip()[:300])
    if len(result.stdout) > 64 * 1024 * 1024:
        raise ValueError("Git lifecycle history exceeds retention safety bound")
    return result.stdout


def snapshot(root, tasks):
    """One history/status walk for planning, fresh task-scoped walks for apply."""
    keys = {str(task.relative_to(root)) for task in tasks}
    paths = {key + "/checklist.md": key for key in keys}
    scope = list(paths) if len(paths) == 1 else [":(glob)epics/*/T*/checklist.md"]
    limit = "512" if len(paths) == 1 else "50000"
    raw = git(root, "log", "--full-history", "-m", "--topo-order", "--no-renames", "-z", "--name-only",
              "--format=%x00%H", "--max-count=" + limit, "--", *scope)
    histories, commit = {key: [] for key in keys}, None
    for part in raw.split("\0"):
        part = part.lstrip("\n")
        if re.fullmatch(r"[a-f0-9]{40,64}", part):
            commit = part
        elif part in paths and commit:
            history = histories[paths[part]]
            if len(history) < 128 and commit not in history:
                history.append(commit)
    scope = list(keys) if len(keys) == 1 else ["epics"]
    dirty = set()
    for item in git(root, "status", "--porcelain=v1", "--no-renames", "-z", "--untracked-files=all", "--", *scope).split("\0"):
        path = item if item.startswith("epics/") else item[3:]
        parts = path.split("/", 3)
        if len(parts) >= 3:
            dirty.add("/".join(parts[:3]))
    return {"histories": histories, "dirty": dirty,
            "shallow": git(root, "rev-parse", "--is-shallow-repository").strip() != "false"}


@lru_cache(maxsize=512)
def committed_file(root, revision, path):
    # Immutable object contents only: never cache current task state/admission.
    return git(root, "show", f"{revision}:{path}", optional=True)


def terminal_transition(root, task, checklist, metadata, provenance):
    """Require the latest terminal boundary to introduce its transition record.

    A reopen/reclose before first observation must not reuse a stale close date.
    Missing, truncated or shallow history therefore receives first-seen grace.
    """
    transitions = (metadata or {}).get("transitions") or []
    if not transitions or not transitions[-1].get("at") or provenance["shallow"]:
        return False
    relative = str(task.relative_to(root))
    status_pattern = r"^(?:## Status:|\*\*Status:\*\*)\s*(.+)$"
    current_status = re.findall(status_pattern, checklist, re.M)
    boundary = None
    for commit in provenance["histories"][relative]:
        text = committed_file(root, commit, relative + "/checklist.md")
        if text is None:
            return False
        if re.findall(status_pattern, text, re.M) != current_status:
            break
        boundary = commit
    else:
        return False
    if boundary is None:
        return False

    def metadata_at(revision):
        text = committed_file(root, revision, relative + "/kanban.json")
        try:
            value = json.loads(text) if text else None
            return value if isinstance(value, dict) else None
        except ValueError:
            return None

    def history_at(revision):
        value = metadata_at(revision)
        if value is None:
            return None
        history = value.get("transitions", [])
        if not isinstance(history, list) or any(not isinstance(item, dict) for item in history):
            return None
        return [semantic_transition(item) for item in history]

    target = semantic_transition(transitions[-1])
    closed = history_at(boundary)
    if not closed or closed[-1] != target:
        return False
    before = history_at(boundary + "^")
    # Missing/malformed prior metadata cannot prove introduction.
    return before is not None and target not in before
