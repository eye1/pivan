"""Scratch PR metadata transport; never canonical Kanban state or close authority."""
import json
from pathlib import Path
import re

PR_URL = re.compile(r"^https://github\.com/[^/]+/[^/]+/pull/([1-9][0-9]*)$")
SHA = re.compile(r"^[0-9a-fA-F]{40}(?:[0-9a-fA-F]{24})?$")


def load_pr_items(path: Path | None) -> list[dict]:
    if path is None:
        return []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError) as error:
        raise ValueError(f"Could not read PR JSON {path}: {error}") from error
    items = raw if isinstance(raw, list) else [raw]
    if any(not isinstance(item, dict) for item in items):
        raise ValueError("PR JSON must be an object or a list of objects")
    return items


def bind_delivery_pr_items(repositories: list[dict], items: list[dict]) -> dict[str, list[dict]]:
    """Scope exact input identities to recorded PRs, before the shared source assessment."""
    if not items:
        raise ValueError("PR JSON must contain recorded PR proof")
    bound = {}
    seen = set()
    for item in items:
        number, url = item.get("number"), item.get("url")
        match = PR_URL.fullmatch(url) if isinstance(url, str) else None
        if type(number) is not int or number < 1 or not match or int(match.group(1)) != number:
            raise ValueError("PR proof requires a positive number and matching canonical GitHub PR URL")
        for key in ("state", "headRefName", "baseRefName", "headRefOid"):
            if not isinstance(item.get(key), str) or not item[key].strip():
                raise ValueError(f"PR proof requires nonempty {key}")
        if item["state"].upper() not in {"OPEN", "CLOSED", "MERGED"}:
            raise ValueError("PR proof state must be OPEN, CLOSED or MERGED")
        for key in ("isDraft", "draft"):
            if key in item and type(item[key]) is not bool:
                raise ValueError("PR draft proof must be boolean")
        if not SHA.fullmatch(item["headRefOid"]):
            raise ValueError("PR proof requires a full headRefOid SHA")
        if "merged" in item and type(item["merged"]) is not bool:
            raise ValueError("PR proof merged must be boolean")
        if "merged" in item and item["merged"] != (item["state"].upper() == "MERGED"):
            raise ValueError("Contradictory PR merged/state proof")
        merge = item.get("mergeCommit") or item.get("mergeCommitOid") or item.get("mergeCommitSha")
        if isinstance(merge, dict):
            merge = merge.get("oid") or merge.get("sha")
        if merge is not None and (not isinstance(merge, str) or not SHA.fullmatch(merge)):
            raise ValueError("PR proof requires a full merge commit SHA")
        matches = [repo for repo in repositories if any(
            pr.get("url") == url and (pr.get("number") is None or str(pr["number"]) == str(number))
            for pr in repo.get("pullRequests", []))]
        if len(matches) != 1:
            raise ValueError("PR proof must match exactly one recorded repository/PR identity")
        repository = matches[0]
        if url in seen:
            raise ValueError("Duplicate PR proof: " + url)
        seen.add(url)
        for key, field in (("headRefName", "featureBranch"), ("baseRefName", "baseBranch")):
            branch = repository.get(field)
            if not branch or item[key] != branch.removeprefix("origin/"):
                raise ValueError(f"PR proof {key} does not match recorded {field}")
        bound.setdefault(repository["name"], []).append(item)
    return bound


def missing_delivery_pr_items(repositories: list[dict], bound: dict[str, list[dict]]):
    """Recorded PRs have no exclusion/supersession field: omission is not scope."""
    for repository in repositories:
        supplied = {item["url"] for item in bound.get(repository["name"], [])}
        for recorded in repository.get("pullRequests", []):
            if recorded.get("url") not in supplied:
                yield repository["name"], recorded
