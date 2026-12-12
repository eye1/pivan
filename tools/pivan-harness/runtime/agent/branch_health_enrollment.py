from __future__ import annotations

import copy
import hashlib
import json
import re

from branch_health_store_rules import require


def repository_name(value):
    require(isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", value),
            "invalid GitHub enrollment repository")
    require(all(part not in {".", ".."} for part in value.split("/")), "invalid GitHub enrollment repository")
    return value.lower()

def association_key(repository, association):
    identity = {key: association.get(key) for key in ("taskPath", "pr", "prUrl", "base", "kind")}
    identity["repository"] = repository_name(repository)
    return hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()

def context_key(value, name, association):
    fields = ("taskPath", "pr", "base", "kind") if association.get("pr") else ("taskPath", "pr", "prUrl", "base", "kind")
    return next((key for key, task in value["tasks"].items() if task["repository"] == name
                 and all(task.get(field) == association.get(field) for field in fields)),
                association_key(name, association))

def enroll(value, repository, association=None):
    requested = repository_name(repository)
    name = next((key for key, repo in value["repositories"].items() if requested in repo.get("aliases", [])), requested)
    value["repositories"].setdefault(name, {"repository": name, "providerId": None,
                                           "branches": {}, "contexts": {}, "cursor": 0, "error": "Protected-branch discovery not observed yet"})
    if association:
        if association.get("prUrl"):
            urls = {f"https://github.com/{repo}/pull/{association.get('pr')}"
                    for repo in [name, *value["repositories"][name].get("aliases", [])]}
            require(type(association.get("pr")) is int and association["pr"] > 0
                    and isinstance(association["prUrl"], str) and association["prUrl"].lower() in urls, "Task PR URL does not match enrolled repository identity")
        identity = context_key(value, name, association)
        existing = value["tasks"].setdefault(identity, {"pr": None, "prUrl": None, "base": None, "revision": None,
                                                    **association, "repository": name, "result": None})
        if existing.get("prUrl") is None and association.get("prUrl"):
            existing["prUrl"] = association["prUrl"]
        revision = association.get("revision")
        if revision:
            require(existing.get("revision") in (None, revision), "Task delivered revision changed; retain original result")
            existing["revision"] = revision
    return name

def canonical_enrollment(value, name, identity):
    provider_id, canonical = identity
    repo = value["repositories"][name]
    if canonical == name:
        return name
    target = value["repositories"].get(canonical)
    observed = bool(repo['branches'] or repo.get('contexts') or repo.get('latestResults', {}).get('rows'))
    target_observed = bool(target and (target['branches'] or target.get('contexts') or target.get('latestResults', {}).get('rows')))
    require(not observed or repo.get('providerId') == provider_id,
            'Repository alias lacks original provider identity; evidence retained')
    require(target is None or target.get("providerId") in (None, provider_id),
            "Canonical repository identity changed; evidence retained")
    require(not (observed and target_observed),
            "Canonical repository has independent observed contexts; evidence retained unavailable")
    combined = copy.deepcopy(repo if observed or target is None else target)
    combined.update(repository=canonical, providerId=provider_id,
                    aliases=sorted((set(repo.get("aliases", [])) | set((target or {}).get("aliases", [])) | {name}) - {canonical}))
    combined["eligibility"] = repo.get("eligibility", combined.get("eligibility"))
    for row in [*combined['branches'].values(), *combined.get('contexts', {}).values(),
                *(entry['row'] for entry in combined.get('latestResults', {}).get('rows', {}).values())]:
        row["repository"] = canonical
    value["repositories"][canonical] = combined
    del value["repositories"][name]
    for task in value["tasks"].values():
        if task["repository"] == name:
            task["repository"] = canonical
    return canonical
