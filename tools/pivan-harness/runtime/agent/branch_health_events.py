"""Independent workflow event contexts; never branch-tip/finite-delivery proof."""
from __future__ import annotations

from datetime import datetime, timezone
import json
import re
import time
from urllib.parse import urlencode

from branch_health_provider import ADVERSE, MAX_PAGES, PROVIDER_ERRORS, RECENT_SECONDS, instant
from branch_health_store import require


def run_context(repository, run):
    event, ref, workflow = run.get("event"), run.get("head_branch"), run.get("workflow_id")
    require(isinstance(event, str) and re.fullmatch(r"[a-z][a-z0-9_]*", event)
            and isinstance(ref, str) and ref and type(workflow) is int and workflow > 0,
            "Workflow event/ref/producer context unavailable; no implicit main attribution")
    pr = None
    if event in {"pull_request", "pull_request_target"}:
        prs = run.get("pull_requests")
        require(isinstance(prs, list) and len(prs) == 1 and isinstance(prs[0], dict),
                "Workflow PR context unavailable or ambiguous")
        pr = prs[0].get("number")
        require(type(pr) is int and pr > 0 and prs[0].get("url") ==
                f"https://api.github.com/repos/{repository}/pulls/{pr}", "Workflow PR repository binding unavailable")
    return {"workflowId": workflow, "event": event, "ref": ref, "pr": pr}


def context_key(context):
    return json.dumps([context[key] for key in ("workflowId", "event", "ref", "pr")], separators=(",", ":"))


def label(context):
    prefix = f"PR #{context['pr']} · " if context["pr"] else ""
    return f"{prefix}{context['event']} · {context['ref']}"


def manifest(provider, repository, endpoint):
    value = provider.get(endpoint)
    require(isinstance(value, dict) and type(value.get("total_count")) is int and value["total_count"] >= 0
            and isinstance(value.get("workflow_runs"), list) and len(value["workflow_runs"]) <= 100,
            "Workflow event pagination envelope unavailable")
    rows = value["workflow_runs"]
    ids = [run.get("id") for run in rows if isinstance(run, dict)]
    require(len(ids) == len(rows) and all(type(item) is int and item > 0 for item in ids)
            and len(ids) == len(set(ids)), "Workflow event pagination identities unavailable")
    return rows, value["total_count"]


def observe_events(repository, repo, provider, now, reduce):
    contexts = repo.setdefault("contexts", {})
    errors, latest, adverse, discovered = [], {}, {}, []
    cutoff = datetime.fromtimestamp(instant(now) - RECENT_SECONDS, timezone.utc).isoformat()
    page = repo.get("eventPage", 1)
    expected_total = None
    try:
        for _ in range(2):
            rows, total = manifest(provider, repository, f"repos/{repository}/actions/runs?" + urlencode(
                {"created": ">=" + cutoff, "per_page": 100, "page": page}))
            require(expected_total is None or total == expected_total, "Workflow event pagination changed during observation")
            expected_total = total
            require(not {item["id"] for item in discovered}.intersection(item["id"] for item in rows),
                    "Workflow event pagination contains duplicate identities")
            require(len(rows) == min(100, max(0, total - (page - 1) * 100)),
                    "Workflow event pagination incomplete or changed")
            discovered.extend(rows)
            page += 1
            if (page - 1) * 100 >= total or page > MAX_PAGES:
                if total > MAX_PAGES * 100:
                    errors.append("Recent event discovery capped at 1000 provider runs; known unresolved scopes remain independent")
                page = 1
                break
        if page != 1:
            errors.append("Recent event discovery incomplete; continuing rotating pages next sweep")
    except PROVIDER_ERRORS as error:
        errors.append(str(error)[:300])
    repo["eventPage"] = page

    def consider(run):
        try:
            context = run_context(repository, run)
            provider.run_identity(repository, context["ref"], run.get("head_sha"), run, context)
            # Protected push-tip scope is owned solely by branches. Nonprotected
            # pushes and all other events remain independent workflow contexts.
            if context["event"] == "push" and context["ref"] in repo["branches"]:
                return
            key = context_key(context)
            if run.get("conclusion") in ADVERSE:
                negative = adverse.get(key)
                if negative is None or instant(run["created_at"]) > instant(negative["created_at"]) or (
                        negative["id"] == run["id"] and run["run_attempt"] > negative["run_attempt"]):
                    adverse[key] = run
            old = latest.get(key)
            if old is not None:
                require(old["id"] == run["id"] or instant(old["created_at"]) != instant(run["created_at"]),
                        "Workflow event chronology ambiguous")
            if old is None or instant(run["created_at"]) > instant(old["created_at"]) or (
                    old["id"] == run["id"] and run["run_attempt"] > old["run_attempt"]):
                latest[key] = run
        except PROVIDER_ERRORS as error:
            errors.append((str(error) + " · " + str(run.get("html_url", "unknown run")))[:500])

    for run in discovered:
        consider(run)
    # A finite discovery window is not failure expiry. Read latest relevant
    # manifests for known unresolved scopes, with its own fair continuation.
    unresolved = sorted(key for key, row in contexts.items() if row["failures"])
    cursor = repo.get("recoveryCursor", 0) % max(1, len(unresolved))
    for key in (unresolved[cursor:] + unresolved[:cursor])[:4]:
        context = contexts[key]["context"]
        try:
            rows, total = manifest(provider, repository,
                f"repos/{repository}/actions/workflows/{context['workflowId']}/runs?" + urlencode(
                    {"event": context["event"], "branch": context["ref"], "per_page": 100, "page": 1}))
            if total > 100:
                errors.append("Recovery manifest incomplete; original unresolved scope retained")
            for run in rows:
                if run_context(repository, run) == context:
                    consider(run)
        except PROVIDER_ERRORS as error:
            errors.append(str(error)[:300])
    repo["recoveryCursor"] = cursor + min(4, len(unresolved))
    # Record every validated adverse manifest before expensive detail work. Even
    # a quantum boundary cannot evict a newly discovered negative observation.
    for key, run in latest.items():
        context = run_context(repository, run)
        previous = contexts.get(key, {"branch": label(context), "repository": repository, "state": "unavailable",
                                     "revision": None, "failures": {}, "history": [], "context": context})
        known = previous.get("outcomes", {}).get(f"workflow:{context['workflowId']}")
        if known and known.get("runId"):
            newer = (run["run_attempt"] >= known.get("attempt", 1) if known["runId"] == run["id"] else
                     instant(run["created_at"]) > instant(known["createdAt"]))
            if not newer:
                contexts[key] = {**previous, "state": "unavailable", "error": "Stale workflow event manifest; original facts retained",
                                 "attemptedAt": now}
                continue
        scope = f"workflow:{context['workflowId']}"
        outcome = {"scope": scope, "state": "failed" if run.get("conclusion") in ADVERSE else "unavailable",
                   "revision": run["head_sha"], "runId": run["id"], "attempt": run["run_attempt"],
                   "createdAt": run["created_at"], "path": run["path"], "name": run.get("name") or run["path"],
                   "url": run["html_url"], "reason": "Workflow event details deferred"}
        try:
            if time.monotonic() < min(provider.quantum, provider.deadline):
                outcome = provider.workflow(repository, context["ref"], run["head_sha"], run, context=context)
            negative = adverse.get(key)
            prior = {scope: {"scope": scope, "state": "failed", "revision": negative["head_sha"],
                    "runId": negative["id"], "attempt": negative["run_attempt"], "createdAt": negative["created_at"],
                    "path": negative["path"], "url": negative["html_url"]}} if negative else {}
            observed = {"revision": run["head_sha"], "context": context, "outcomes": {scope: outcome},
                        "priorFailures": prior, "error": "Workflow event details deferred" if outcome.get("reason") else None}
            contexts[key] = reduce(repository, label(context), previous, observed, provider, now)
        except PROVIDER_ERRORS as error:
            # The validated manifest is still real adverse evidence, not a pass.
            try:
                contexts[key] = reduce(repository, label(context), previous,
                    {"revision": run["head_sha"], "context": context, "outcomes": {scope: outcome}, "error": str(error)[:500]}, provider, now)
            except PROVIDER_ERRORS:
                contexts[key] = {**previous, "state": "unavailable", "error": str(error)[:500], "attemptedAt": now}
    for row in contexts.values():
        row["current"] = bool(row["failures"] or any(instant(item["createdAt"]) >= instant(cutoff)
                              for item in row.get("outcomes", {}).values() if item.get("createdAt")))
    repo["eventError"] = "; ".join(dict.fromkeys(errors))[:1000] if errors else None
