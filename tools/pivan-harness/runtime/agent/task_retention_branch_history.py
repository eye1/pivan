"""Positive historical branch recovery for origin retention, never null-as-proof.

Physical owner receipts do not own remote refs. Only settled, committed records
whose original repository-qualified PRs freshly identify one different branch
can be excluded. No metadata is repaired and no prose is interpreted.
"""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import re
from urllib.parse import urlparse

import task_manual_settlement as settlement
from task_retention_policy import instant


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def local_state(root, task, record):
    state = settlement.read_task(root, task)
    if state[1] is None or record not in state[1].get("repositories", []):
        raise ValueError("historical repository association changed or unavailable")
    return digest(state)


def endpoint(pr):
    url = urlparse(pr.get("url", ""))
    match = re.fullmatch(r"/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)/pull/([1-9][0-9]*)", url.path)
    if (url.scheme != "https" or url.netloc != "github.com" or url.query or url.fragment
            or not match or type(pr.get("number")) is not int or int(match[2]) != pr["number"]):
        raise ValueError("historical PR repository-qualified identity unavailable")
    return f"repos/{match[1]}/pulls/{match[2]}"


def recover(root, task, record, primary, provider, budget, transport):
    """Cache hints only within planning; effect/final callers reset the cache."""
    key = (str(task), str(primary), provider, digest(record))
    cache = budget.historical
    if key in cache:
        result = cache[key]
        if isinstance(result, Exception):
            raise ValueError(str(result))
        return result
    try:
        budget.timeout()
        state = local_state(root, task, record)
        transport.valid_ref(budget, primary, record.get("baseBranch"))
        prs = record.get("pullRequests")
        if not isinstance(prs, list) or not prs or len(prs) > 64:
            raise ValueError("historical null lacks bounded positive PR branch evidence")
        observations, heads, ids = [], set(), set()
        for saved in prs:
            if saved.get("state") != "merged":
                raise ValueError("historical PR is not recorded delivered")
            value = transport.api(budget, primary, endpoint(saved))
            if (not isinstance(value, dict) or type(value.get("number")) is not int or value["number"] != saved["number"]
                    or value.get("state") != "closed" or not value.get("merged_at")
                    or not transport.SHA.fullmatch(str(value.get("merge_commit_sha", "")))):
                raise ValueError("historical PR lacks fresh merged identity")
            if instant(value["merged_at"]) > datetime.now(timezone.utc):
                raise ValueError("future historical provider merge evidence")
            head, base = value.get("head") or {}, value.get("base") or {}
            source, target = head.get("repo") or {}, base.get("repo") or {}
            if (source.get("full_name", "").lower() != provider.lower()
                    or target.get("full_name", "").lower() != provider.lower()
                    or type(source.get("id")) is not int or source["id"] <= 0
                    or source["id"] != target.get("id")
                    or not transport.SHA.fullmatch(str(head.get("sha", "")))
                    or base.get("ref") != record.get("baseBranch")):
                raise ValueError("historical PR repository/base identity is uncertain")
            transport.valid_ref(budget, primary, head.get("ref"))
            heads.add(head["ref"])
            ids.add(source["id"])
            observations.append([saved["number"], head["ref"], head["sha"], base["ref"],
                                 source["id"], value["merged_at"], value["merge_commit_sha"]])
        if len(heads) != 1 or len(ids) != 1:
            raise ValueError("historical PRs do not identify one repository-qualified branch")
        result = {"task": task, "record": record, "state": state, "head": heads.pop(),
                  "providerId": ids.pop(), "prs": observations}
        cache[key] = result
        return result
    except transport.ERRORS as exc:
        # Repeated candidates cannot multiply the same unavailable planning probe.
        cache[key] = ValueError("historical null nonownership unavailable: " + str(exc)[:300])
        raise cache[key] from exc


def binding(observations):
    return [[str(item["task"]), item["record"], item["state"], item["head"],
             item["providerId"], item["prs"]] for item in observations]


def revalidate(root, observations, budget):
    """After all slow provider operations, recheck settlement/identity/controls."""
    for item in observations:
        budget.timeout()
        if local_state(root, item["task"], item["record"]) != item["state"]:
            raise ValueError("historical branch exclusion changed before deletion")
