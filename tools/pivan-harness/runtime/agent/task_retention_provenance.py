"""Bounded Git lifecycle provenance; commit timestamps are never retention clocks."""
from collections import OrderedDict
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


_HISTORIES = OrderedDict()
_HISTORY_BYTES = 0


def history_walk(root, head, scope, limit, *, reusable):
    """Immutable exact-revision walk only; never cache status or permission."""
    global _HISTORY_BYTES
    from task_retention_progress import probe_timeout
    probe_timeout("lifecycle")  # Cache hits still consume the caller's deadline.
    key = (str(root), head, tuple(scope), limit)
    if reusable and key in _HISTORIES:
        _HISTORIES.move_to_end(key)
        return _HISTORIES[key]
    raw = git(root, "log", "--full-history", "-m", "--topo-order", "--no-renames", "-z", "--name-only",
              "--format=%x00%H", "--max-count=" + limit, head, "--", *scope)
    size = len(raw.encode())
    if reusable and size <= 8 * 1024 * 1024:
        _HISTORIES[key] = raw
        _HISTORY_BYTES += size
        while len(_HISTORIES) > 128 or _HISTORY_BYTES > 8 * 1024 * 1024:
            _, previous = _HISTORIES.popitem(last=False)
            _HISTORY_BYTES -= len(previous.encode())
    return raw


def snapshot(root, tasks, *, scratch=False):
    """One history/status walk for planning, fresh task-scoped walks for apply."""
    keys = {str(task.relative_to(root)) for task in tasks}
    paths = {key + "/" + name: key for key in keys
             for name in (("checklist.md", "kanban.json") if scratch else ("checklist.md",))}
    if not keys:
        return {"histories": {}, "dirty": set(), "shallow": False}
    scope = sorted(paths)
    limit = "512" if len(keys) == 1 else "50000"
    # Replacement refs/grafts can change a walk without changing HEAD. Observe
    # replacement refs in the existing probe (including packed/custom refs), and
    # never reuse a walk while either mutable history mechanism is present.
    replace = os.environ.get("GIT_REPLACE_REF_BASE", "refs/replace/").rstrip("/")
    observation = ("rev-parse", "HEAD", "--is-shallow-repository", "--git-path", "info/grafts", "--glob=" + replace + "/*")
    starting = git(root, *observation).splitlines()
    if len(starting) < 3 or starting[1] not in ("true", "false"):
        raise ValueError("Git lifecycle starting HEAD/shallow proof unavailable")
    from pathlib import Path
    grafts = Path(starting[2])
    grafts = grafts if grafts.is_absolute() else root / grafts
    grafted = os.path.lexists(grafts)
    reusable = starting[1] == "false" and len(starting) == 3 and not grafted
    head = starting[0]
    raw = history_walk(root, head, scope, limit, reusable=reusable)
    histories, commit, truncated = {key: [] for key in keys}, None, set()
    for part in raw.split("\0"):
        part = part.lstrip("\n")
        if re.fullmatch(r"[a-f0-9]{40,64}", part):
            commit = part
        elif part in paths and commit:
            history = histories[paths[part]]
            if commit not in history:
                if len(history) < 128:
                    history.append(commit)
                else:
                    truncated.add(paths[part])
    scope = sorted(keys)
    dirty = set()
    for item in git(root, "status", "--porcelain=v1", "--no-renames", "-z", "--untracked-files=all", "--", *scope).split("\0"):
        path = item if item.startswith("epics/") else item[3:]
        parts = path.split("/", 3)
        if len(parts) >= 3:
            dirty.add("/".join(parts[:3]))
    # Candidate-only immutable reads. Current bytes/status/HEAD are still read
    # afresh at every proof boundary; this cache can never authorize an effect.
    requests = [(revision, key + "/" + name) for key in sorted(keys)
                for revision in dict.fromkeys([head, *histories[key]])
                for name in ("checklist.md", "kanban.json")]
    prefetch(root, requests)
    observed = git(root, *observation).splitlines()
    if observed != starting or os.path.lexists(grafts) != grafted:
        raise ValueError("Git lifecycle history changed during snapshot; preserve resources")
    return {"histories": histories, "dirty": dirty, "truncated": truncated,
            "head": head, "shallow": observed[1] != "false"}


_FILES = OrderedDict()
_FILE_BYTES = 0


def remember(key, value):
    global _FILE_BYTES
    if key in _FILES:
        previous = _FILES.pop(key)
        _FILE_BYTES -= len(previous.encode()) if previous is not None else 0
    size = len(value.encode()) if value is not None else 0
    if size > 64 * 1024 * 1024:
        raise ValueError("immutable retention file exceeds safety bound")
    _FILES[key] = value
    _FILE_BYTES += size
    while len(_FILES) > 512 or _FILE_BYTES > 64 * 1024 * 1024:
        _, previous = _FILES.popitem(last=False)
        _FILE_BYTES -= len(previous.encode()) if previous is not None else 0


def prefetch(root, requests):
    from task_retention_objects import read
    from task_retention_progress import probe_timeout
    missing = {(revision, path): f"{revision}:{path}" for revision, path in requests
               if (str(root), revision, path) not in _FILES}
    # Preserve multi-task snapshot callers without unbounded argument/output
    # batches. Each chunk uses the same cumulative caller planning deadline.
    items = list(missing.items())
    for start in range(0, len(items), 512):
        chunk = items[start:start + 512]
        values = read(root, [spec for _, spec in chunk], lambda: probe_timeout("committedObject"))
        for (revision, path), spec in chunk:
            remember((str(root), revision, path), values[spec])


def committed_file(root, revision, path):
    key = (str(root), revision, path)
    if key not in _FILES:
        remember(key, git(root, "show", f"{revision}:{path}", optional=True))
    value = _FILES[key]
    _FILES.move_to_end(key)
    return value


def clear_files():
    global _FILE_BYTES, _HISTORY_BYTES
    _FILES.clear()
    _FILE_BYTES = 0
    _HISTORIES.clear()
    _HISTORY_BYTES = 0


committed_file.cache_clear = clear_files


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
    if scratch:
        from task_scratch_closure import resolve
        return resolve(root, task, checklist, metadata, provenance)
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
    if projected and projected["transitions"] and not terminal_transition(root, task, checklist, projected, provenance, scheduled=True):
        projected = {**projected, "transitions": [dict(item) for item in projected["transitions"]]}
        projected["transitions"][-1]["at"] = None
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
