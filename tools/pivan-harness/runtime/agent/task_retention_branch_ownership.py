"""Candidate-scoped immutable association evidence, separate from current permission.

The pickaxe inspects exact ref text (including equivalent JSON escapes), not all
historical task lifecycles. Both sides of each matching change protect prior
owners. Bounds or incomplete history refuse the candidate, never imply absence.
"""
from dataclasses import dataclass
import json
from pathlib import Path
import re

from task_scratch import EPIC_ID, TASK_ID

HISTORY_COMMITS = 64
HISTORY_RECORDS = 256
HISTORY_BYTES = 8 * 1024 * 1024
REPOSITORY_LIMIT = 64


@dataclass(frozen=True)
class Association:
    task: Path
    repository: dict
    blob: str


def json_pattern(value):
    """ERE matching literal JSON characters or their equivalent escaped spelling."""
    parts = []
    for char in value:
        escaped = json.dumps(char, ensure_ascii=True)[1:-1]
        options = [re.escape(char)]
        if escaped.startswith("\\u"):
            encoded = re.escape(escaped)
        else:
            encoded = re.escape("\\u%04x" % ord(char))
        # JSON hex escapes are case insensitive, without making literal refs so.
        encoded = re.sub(r"[a-f]", lambda match: "[" + match[0] + match[0].upper() + "]", encoded)
        options.append(encoded)
        if char == "/":
            options.append(re.escape("\\/"))
        parts.append("(" + "|".join(options) + ")")
    return "".join(parts)


def metadata_repositories(raw):
    """Minimal claim boundary; full lifecycle/schema validation is candidate-only."""
    value = json.loads(raw)
    if not isinstance(value, dict) or value.get("schemaVersion") != 1:
        raise ValueError("uncertain branch claim metadata")
    repositories = value.get("repositories", [])
    if not isinstance(repositories, list) or len(repositories) > 100000:
        raise ValueError("uncertain/bounded branch repository claims")
    for repo in repositories:
        if not isinstance(repo, dict) or any(
            repo.get(key) is not None and not isinstance(repo[key], str)
            for key in ("name", "baseBranch", "featureBranch")
        ):
            raise ValueError("uncertain branch repository claim")
    return repositories


def historical(root, branch, budget):
    from task_retention_branches import git, SHA
    head = git(budget, root, "rev-parse", "HEAD")
    cache = getattr(budget, "association_history", None)
    if cache is None:
        cache = budget.association_history = {}
    key = (head, branch)
    budget.association_revision = head
    if key in cache:
        return cache[key]
    if git(budget, root, "rev-parse", "--is-shallow-repository") != "false":
        raise ValueError("shallow branch ownership history; preserve")
    raw = git(budget, root, "log", "--full-history", "-m", "--no-renames", "--no-textconv", "--no-ext-diff", "--raw", "--no-abbrev",
              "-z", "--format=%x00%H", "--max-count=" + str(HISTORY_COMMITS + 1),
              "-G", json_pattern(branch), head, "--", ":(glob)epics/*/T*/kanban.json")
    parts, commits, entries = raw.split("\0"), 0, []
    index = 0
    while index < len(parts):
        part = parts[index].lstrip("\n")
        index += 1
        if not part:
            continue
        if SHA.fullmatch(part):
            commits += 1
            continue
        if not part.startswith(":") or index >= len(parts):
            raise ValueError("malformed branch ownership history")
        fields = part[1:].split()
        path = parts[index]
        index += 1
        components = path.split("/")
        if (len(fields) != 5 or len(components) != 4 or components[0] != "epics"
                or not EPIC_ID.fullmatch(components[1]) or not TASK_ID.fullmatch(components[2])
                or components[3] != "kanban.json"
                or any(mode not in ("000000", "100644", "100755") for mode in fields[:2])
                or any(not SHA.fullmatch(oid) for oid in fields[2:4])):
            raise ValueError("uncertain canonical branch ownership history")
        entries.extend((root / path, oid) for oid in fields[2:4] if set(oid) != {"0"})
        if len(entries) > HISTORY_RECORDS:
            raise ValueError("branch ownership record bound exhausted; preserve")
    if commits > HISTORY_COMMITS:
        raise ValueError("branch ownership history bound exhausted; preserve")
    objects = getattr(budget, "association_objects", None)
    if objects is None:
        objects = budget.association_objects = {}
    missing = list(dict.fromkeys(oid for _, oid in entries if oid not in objects))
    if missing:
        from task_retention_objects import read
        remaining = HISTORY_BYTES - getattr(budget, "association_bytes", 0)
        if remaining <= 0:
            raise ValueError("branch ownership object byte bound exhausted; preserve")
        values = read(root, missing, budget.timeout, max_bytes=remaining, max_object_bytes=2 * 1024 * 1024)
        for oid in missing:
            raw_object = values[oid]
            budget.association_bytes = getattr(budget, "association_bytes", 0) + len(raw_object.encode())
            objects[oid] = metadata_repositories(raw_object)
    records = []
    seen = set()
    for path, oid in entries:
        for repo in objects[oid]:
            base = repo.get("baseBranch")
            base = base.removeprefix("origin/") if isinstance(base, str) else base
            if branch not in (repo.get("featureBranch"), base):
                continue
            semantic = (str(path.parent), repo.get("name"), base, repo.get("featureBranch"))
            if semantic not in seen:
                records.append(Association(path.parent, repo, oid))
                seen.add(semantic)
    # Cached objects are immutable. Cached absence is only for this exact HEAD;
    # effects rediscover current/dirty claims and refresh history after commits.
    if git(budget, root, "rev-parse", "HEAD") != head:
        raise ValueError("branch ownership history changed during lookup")
    cache[key] = records
    return records


def claims(root, records, branch, budget):
    return list(records) + [(item.task, item.repository) for item in historical(root, branch, budget)]


def positive(root, task, repo, budget):
    """Return separate immutable ownership evidence, never rewrite current repos."""
    from task_retention_branches import base_branch
    expected = (repo.get("name"), base_branch(repo.get("baseBranch")), repo.get("featureBranch"))
    matches = [item for item in historical(root, repo["featureBranch"], budget)
               if item.task == task and (item.repository.get("name"),
                   base_branch(item.repository.get("baseBranch")), item.repository.get("featureBranch")) == expected]
    if not matches:
        raise ValueError("no committed exact branch ownership evidence; preserve")
    return matches[0]
