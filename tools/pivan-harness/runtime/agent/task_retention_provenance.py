"""Bounded Git lifecycle provenance; commit timestamps are never retention clocks."""
from functools import lru_cache
import json
import os
import re
import subprocess


def git(root, *args, optional=False):
    from task_retention_progress import probe_timeout
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True,
                            text=True, timeout=probe_timeout("committedObject" if args[0] == "show" else "lifecycle"), check=False,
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
    if not keys:
        return {"histories": {}, "dirty": set(), "shallow": False}
    scope = sorted(paths)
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
    scope = sorted(keys)
    dirty = set()
    for item in git(root, "status", "--porcelain=v1", "--no-renames", "-z", "--untracked-files=all", "--", *scope).split("\0"):
        path = item if item.startswith("epics/") else item[3:]
        parts = path.split("/", 3)
        if len(parts) >= 3:
            dirty.add("/".join(parts[:3]))
    return {"histories": histories, "dirty": dirty,
            "head": git(root, "rev-parse", "HEAD").strip(),
            "shallow": git(root, "rev-parse", "--is-shallow-repository").strip() != "false"}


@lru_cache(maxsize=512)
def committed_file(root, revision, path):
    # Immutable object contents only: never cache current task state/admission.
    return git(root, "show", f"{revision}:{path}", optional=True)


def lifecycle(checklist, metadata):
    """Only lifecycle changes, not CI/session/Notes or same-lane bookkeeping."""
    statuses = re.findall(r"^(?:## Status:|\*\*Status:\*\*)\s*(.+)$", checklist, re.M)
    if metadata is not None and not isinstance(metadata, dict):
        raise ValueError("malformed actual lifecycle metadata")
    transitions, lane = [], None
    history = (metadata or {}).get("transitions", [])
    if not isinstance(history, list) or any(not isinstance(item, dict) for item in history):
        raise ValueError("malformed actual lifecycle history")
    for item in history:
        destination = item.get("toLane")
        if not isinstance(destination, str) or not destination:
            raise ValueError("missing actual lifecycle destination")
        if destination != lane:
            transitions.append({"toLane": destination, "at": item.get("at")})
            lane = destination
    projected = None if metadata is None else {
        "schemaVersion": metadata.get("schemaVersion"),
        "currentLane": metadata.get("currentLane"), "transitions": transitions,
    }
    return statuses, projected


def scheduled_lifecycle(root, task, checklist, metadata, provenance, *, scratch=False):
    """Bind to the actual committed status boundary, never resource admission.

    Pending lifecycle edits refuse; pending ordinary bookkeeping does not. A
    committed reopen/reclose changes the boundary even with identical final bytes.
    Unknown/truncated history remains generation-bound first-observed grace.
    """
    relative = str(task.relative_to(root))
    statuses, projected = lifecycle(checklist, metadata)
    head = provenance.get("head") or git(root, "rev-parse", "HEAD").strip()
    committed_checklist = committed_file(root, head, relative + "/checklist.md")
    committed_metadata = committed_file(root, head, relative + "/kanban.json")
    current = json.loads(committed_metadata) if committed_metadata else None
    if committed_checklist is None or lifecycle(committed_checklist, current) != (statuses, projected):
        raise ValueError("uncommitted lifecycle state; terminal generation is uncertain")
    boundary = None
    for commit in provenance["histories"].get(relative, []):
        text = committed_file(root, commit, relative + "/checklist.md")
        if text is None or lifecycle(text, None)[0] != statuses:
            break
        boundary = commit
    if boundary is None:
        raise ValueError("missing committed lifecycle provenance")
    # Only actual lane changes are provenance inputs; same-lane transitions do
    # not create a new closure or invalidate an existing unknown-history grace.
    revision = [boundary, [{"toLane": item.get("toLane"), "at": item.get("at")}
                           for item in (projected or {}).get("transitions", [])]]
    observed = projected
    if projected and projected["transitions"] and not terminal_transition(root, task, checklist, projected, provenance, scheduled=True):
        projected = {**projected, "transitions": [dict(item) for item in projected["transitions"]]}
        projected["transitions"][-1]["at"] = None
    if scratch and projected and projected["transitions"]:
        # A finalizer may close the checklist after a pre-close Done lane and
        # append Done -> Done. Only the record introduced at the actual status
        # boundary can supply this timestamp; later same-lane observations never
        # do. This recovery is scratch-specific and leaves worktree grace intact.
        raw = committed_file(root, boundary, relative + "/kanban.json")
        closed = json.loads(raw) if raw else None
        if (closed and lifecycle(checklist, closed)[1] == observed
                and terminal_transition(root, task, checklist, closed, provenance)
                and any((item.get("toLane"), item.get("at")) ==
                        (closed["transitions"][-1].get("toLane"), closed["transitions"][-1].get("at"))
                        for item in (metadata or {}).get("transitions", []))):
            from task_retention_policy import terminal_generation
            terminal_generation(checklist, closed, boundary)
            projected = {**projected, "transitions": [dict(item) for item in projected["transitions"]]}
            projected["transitions"][-1]["at"] = closed["transitions"][-1]["at"]
    return projected, revision


def terminal_transition(root, task, checklist, metadata, provenance, *, scheduled=False):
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

    closed = metadata_at(boundary)
    if scheduled and closed:
        closed = lifecycle(checklist, closed)[1]
    if not closed or (closed.get("transitions") or [None])[-1] != transitions[-1]:
        return False
    before = metadata_at(boundary + "^")
    if scheduled and before:
        before = lifecycle(checklist, before)[1]
    return not before or transitions[-1] not in (before.get("transitions") or [])
