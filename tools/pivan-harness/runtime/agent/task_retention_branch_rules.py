from __future__ import annotations

import math
import re
from urllib.parse import urlparse

AGE_SECONDS = 604800
CANDIDATE_LIMIT = 64
REPOSITORY_LIMIT = 64
REPOSITORY_DIAGNOSTICS = 64
EFFECT_LIMIT = 100000
SHA = re.compile(r"[a-f0-9]{40}(?:[a-f0-9]{24})?")
SHARED = {"main", "master", "trunk", "dev", "develop", "development", "staging", "stage",
          "production", "prod", "release", "releases", "shared", "integration", "stable", "qa", "uat"}


def provider_repository(url):
    if url.startswith("git@github.com:"):
        path = url[len("git@github.com:"):]
    else:
        try:
            parsed = urlparse(url)
            port = parsed.port
        except ValueError:
            raise ValueError("origin provider identity unavailable or unsupported") from None
        if (parsed.scheme not in ("https", "ssh") or parsed.hostname != "github.com"
                or parsed.password or port or parsed.query or parsed.fragment
                or (parsed.scheme == "https" and parsed.username)
                or (parsed.scheme == "ssh" and parsed.username != "git")):
            raise ValueError("origin provider identity unavailable or unsupported")
        path = parsed.path.lstrip("/")
    path = path.removesuffix(".git")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", path):
        raise ValueError("invalid origin repository identity")
    return path


def base_branch(value):
    return value.removeprefix("origin/") if isinstance(value, str) else value


def task_tokens(branch):
    return {"T" + value for value in re.findall(r"(?:^|[^A-Za-z0-9])[tT]([0-9]{4})(?=$|[^A-Za-z0-9])", branch)}


def qualified_task_pairs(branch):
    return {(epic.upper(), task.upper()) for epic, task in re.findall(
        r"(?:^|[^A-Za-z0-9])([eE][0-9]{4})[^A-Za-z0-9]+([tT][0-9]{4})(?=$|[^A-Za-z0-9])", branch)}


def hourly_rotation(values, now):
    count = max(1, len(values))
    stride = CANDIDATE_LIMIT
    while math.gcd(stride, count) != 1:
        stride -= 1
    start = (int(now.timestamp()) // 3600 * stride) % count
    return values[start:] + values[:start]


def repository_names(associations, pending_names):
    names = sorted({repo.get("name") for _, repo in associations if isinstance(repo.get("name"), str) and repo["name"]}
                   | pending_names)
    if len(names) > REPOSITORY_LIMIT:
        raise ValueError("configured branch repository bound exhausted")
    return names


def group_associations(associations, contexts):
    groups, unresolved_claims = {}, {}
    for task, repo in associations:
        name = repo.get("name")
        if name in contexts:
            provider = contexts[name]["provider"].lower()
            group = groups.setdefault(provider, {"features": {}, "tasks": {}, "hints": {}, "pairs": {}, "bases": set()})
            feature, base = repo.get("featureBranch"), base_branch(repo.get("baseBranch"))
            if isinstance(base, str) and base:
                group["bases"].add(base)
            if isinstance(feature, str) and feature:
                group["features"].setdefault(feature, set()).add(task)
            group["tasks"].setdefault(task, []).append(repo)
            group["hints"].setdefault(task.name[:5].upper(), set()).add(task)
            pair = (task.parent.name[:5].upper(), task.name[:5].upper())
            group["pairs"].setdefault(pair, set()).add(task)
        else:
            for value in (repo.get("featureBranch"), base_branch(repo.get("baseBranch"))):
                if isinstance(value, str) and value:
                    unresolved_claims.setdefault(value, set()).add(name)
    return groups, unresolved_claims


def select_candidates(inventories, contexts, groups):
    candidates = []
    for name, heads in inventories.items():
        group = groups.get(contexts[name]["provider"].lower(), {})
        for ref in sorted(heads):
            branch = ref.removeprefix("refs/heads/")
            if branch in group.get("features", {}) or task_tokens(branch):
                candidates.append((name, ref))
    return candidates


def candidate_repository(name, ref, default, group, unresolved_claims):
    branch = ref.removeprefix("refs/heads/")
    if branch in unresolved_claims:
        raise ValueError("incomplete essential repository/competing identity; preserve")
    if branch == default or branch.lower().split("/", 1)[0] in SHARED:
        raise ValueError("default/base/shared branch excluded")
    if branch in group["bases"]:
        raise ValueError("origin branch is a current shared base")
    exact = group["features"].get(branch, set())
    if len(exact) > 1:
        raise ValueError("ambiguous/shared current branch association (explicit full owners); preserve")
    owners = exact
    if not owners:
        tokens = task_tokens(branch)
        pairs = qualified_task_pairs(branch)
        raw_tokens = re.findall(r"[tT][0-9]+", branch)
        bounded_tokens = re.findall(r"(?:^|[^A-Za-z0-9])[tT][0-9]{4}(?=$|[^A-Za-z0-9])", branch)
        if len(tokens) != 1 or len(pairs) > 1 or len(raw_tokens) != len(bounded_tokens):
            raise ValueError("conflicting/missing task-name tokens; preserve")
        if re.search(r"[eE][0-9]{4}", branch):
            epics = re.findall(r"[eE][0-9]{4}", branch)
            if len(pairs) != 1 or len(epics) != 1:
                raise ValueError("malformed/conflicting epic-qualified association; preserve")
            owners = group["pairs"].get(next(iter(pairs)), set())
        else:
            owners = group["hints"].get(next(iter(tokens)), set())
        if len(owners) > 1:
            raise ValueError("ambiguous repository-backed task-name association; preserve")
    if len(owners) != 1:
        raise ValueError("missing current repository/task association; preserve")
    task = next(iter(owners))
    matches = [repo for repo in group["tasks"][task] if (repo.get("featureBranch") == branch if exact else True)]
    if any(not isinstance(base_branch(repo.get("baseBranch")), str)
           or not base_branch(repo.get("baseBranch"))
           or (repo.get("featureBranch") is not None and not isinstance(repo["featureBranch"], str))
           for repo in matches):
        raise ValueError("malformed essential current repository association; preserve")
    bases = {base_branch(repo["baseBranch"]) for repo in matches}
    if len(bases) != 1:
        raise ValueError("malformed essential current repository association; preserve")
    repo = {**matches[0], "name": name, "featureBranch": branch}
    return task, repo


def candidate_window(candidates, pending_refs, now):
    rotated = hourly_rotation(sorted(candidate for candidate in candidates if candidate not in pending_refs), now)
    return rotated[:CANDIDATE_LIMIT], len(rotated) > CANDIDATE_LIMIT


def public(proven):
    return {key: proven[key] for key in ("repository", "remote", "ref", "head", "closedAt", "eligibleAt", "generation", "state", "reason") if key in proven}


def validate_effects(records):
    if not isinstance(records, dict) or len(records) > EFFECT_LIMIT:
        raise ValueError("invalid/bounded origin branch effect journal")
    for key, entry in records.items():
        if (not isinstance(key, str) or not re.fullmatch(r"[a-f0-9]{64}", key) or not isinstance(entry, dict)
                or entry.get("state") not in ("started", "uncertain")
                or not SHA.fullmatch(str(entry.get("head", "")))
                or any(not isinstance(entry.get(field), str) or not entry[field] for field in ("task", "repository", "ref", "at"))):
            raise ValueError("corrupt origin branch effect journal; reconcile without resetting")


def needs_reconciliation(ledger, row):
    return row.get("resource") == "origin-branch" and any(
        all(entry.get(field) == row.get(field) for field in ("task", "repository", "ref"))
        for entry in ledger.get("originBranchEffects", {}).values())
