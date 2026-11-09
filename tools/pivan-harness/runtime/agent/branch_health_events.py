"""Independent workflow event contexts; never branch-tip/finite-delivery proof."""
from __future__ import annotations

from datetime import datetime, timezone
import json
import re
import time
from urllib.parse import urlencode

from branch_health_provider import ADVERSE, MAX_PAGES, MISSING, PROVIDER_ERRORS, RECENT_SECONDS, instant
from branch_health_store import require

# GitHub Actions non-PR trigger kinds. Exact ref/event API queries prevent an
# excluded feature/PR flood from occupying the protected discovery window.
# Common operator-facing kinds lead the fair rotation; known stored kinds join it.
EVENTS = ("schedule", "workflow_dispatch", "repository_dispatch", "workflow_run", "workflow_call",
          "branch_protection_rule", "check_run", "check_suite", "create", "delete", "deployment",
          "deployment_status", "discussion", "discussion_comment", "fork", "gollum", "issue_comment",
          "issues", "label", "merge_group", "milestone", "page_build", "public", "registry_package",
          "release", "status", "watch")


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


def manifest(provider, repository, endpoint, *, first=MISSING):
    value = provider.acquired(endpoint, {endpoint: first}) if first is not MISSING else provider.get(endpoint)
    require(isinstance(value, dict) and type(value.get("total_count")) is int and value["total_count"] >= 0
            and isinstance(value.get("workflow_runs"), list) and len(value["workflow_runs"]) <= 100,
            "Workflow event pagination envelope unavailable")
    rows = value["workflow_runs"]
    ids = [run.get("id") for run in rows if isinstance(run, dict)]
    require(len(ids) == len(rows) and all(type(item) is int and item > 0 for item in ids)
            and len(ids) == len(set(ids)), "Workflow event pagination identities unavailable")
    return rows, value["total_count"]


def protected_event(repo, context):
    """Independent events only; protected push proof belongs to branch tips."""
    branch = repo["branches"].get(context.get("ref"))
    return bool(isinstance(context.get("event"), str)
                and (context["event"] != "push" or branch and branch.get("current") is False)
                and not context["event"].startswith("pull_request") and context.get("pr") is None and branch and not branch.get("detached")
                and branch["state"] != "not-configured")


def current_contexts(repo):
    return [row for row in repo["branches"].values()
            if row.get("current", True) and not row.get("detached") and row["state"] != "not-configured"] + [
            row for row in repo.get("contexts", {}).values()
            if row.get("current", True) and protected_event(repo, row["context"])]


def monitored(repo):
    rows = list(repo["branches"].values())
    return bool(repo.get("error") or repo.get("eventError") or current_contexts(repo)
                or (not rows and not repo.get("discoveredAt")))


# Legacy discovery implementation only; current polling never calls this owner.
def observe_events(repository, repo, provider, now, reduce):
    contexts = repo.setdefault("contexts", {})
    errors, latest, adverse, discovered = [], {}, {}, []
    cutoff = datetime.fromtimestamp(instant(now) - RECENT_SECONDS, timezone.utc).isoformat()
    refs = sorted(name for name, row in repo["branches"].items()
                  if not row.get("detached") and row["state"] != "not-configured")
    kinds = [*EVENTS, *sorted({row["context"]["event"] for row in contexts.values()
                            if protected_event(repo, row["context"])} - set(EVENTS))]
    common = [[kind, ref] for ref in refs for kind in kinds[:2]]
    other = [[kind, ref] for kind in kinds[2:] for ref in refs]
    scopes = []
    if common:
        # Alternate common and other opportunities, not a long rare-kind queue
        # ahead of the next schedule/manual poll. The same two-page cap applies.
        for offset in range(0, max(len(common), len(other)), 2):
            scopes.extend(common[(offset + index) % len(common)] for index in range(2))
            scopes.extend(other[offset:offset + 2])
    saved = repo.get("eventScope")
    cursor = repo.get("eventScopeCursor", 0) % max(1, len(scopes))
    bound = bool(scopes and scopes[cursor] == saved)
    if not bound:
        cursor = scopes.index(saved) if saved in scopes else 0
    page = repo.get("eventPage", 1) if bound else 1
    totals = {}
    try:
        for _ in range(2):
            if not scopes:
                break
            kind, ref = scopes[cursor]
            rows, total = manifest(provider, repository, f"repos/{repository}/actions/runs?" + urlencode(
                {"event": kind, "branch": ref, "created": ">=" + cutoff, "per_page": 100, "page": page}))
            scope = (kind, ref)
            require(scope not in totals or total == totals[scope], "Workflow event pagination changed during observation")
            totals[scope] = total
            require(all(run.get("event") == kind and run.get("head_branch") == ref for run in rows),
                    "Protected event discovery returned another scope")
            require(not {item["id"] for item in discovered}.intersection(item["id"] for item in rows),
                    "Workflow event pagination contains duplicate identities")
            require(len(rows) == min(100, max(0, total - (page - 1) * 100)),
                    "Workflow event pagination incomplete or changed")
            discovered.extend(rows)
            page += 1
            if (page - 1) * 100 >= total or page > MAX_PAGES:
                if total > MAX_PAGES * 100:
                    errors.append("Protected event discovery capped at 1000 scoped runs; known failures retained")
                page = 1
                cursor = (cursor + 1) % len(scopes)
        if page != 1:
            errors.append("Protected event discovery incomplete; continuing rotating pages next sweep")
    except PROVIDER_ERRORS as error:
        errors.append(str(error)[:300])
        page = 1  # Rebind a changed/refused page on the next ordinary observation.
    repo["eventPage"] = page
    repo["eventScope"] = scopes[cursor] if scopes else None
    repo["eventScopeCursor"] = cursor

    def consider(run):
        # Reject excluded manifests before PR parsing, identity/detail work or
        # per-run diagnostics. The repository manifest is not a global PR monitor.
        if not protected_event(repo, {"event": run.get("event"), "ref": run.get("head_branch"), "pr": None}):
            return
        try:
            context = run_context(repository, run)
            provider.run_identity(repository, context["ref"], run.get("head_sha"), run, context)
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
    unresolved = sorted(key for key, row in contexts.items() if row["failures"] and protected_event(repo, row["context"]) and key not in latest)
    cursor = repo.get("recoveryCursor", 0) % max(1, len(unresolved))
    selected = (unresolved[cursor:] + unresolved[:cursor])[:4]
    # Rebind known current healthy contexts in unused recovery slots, so a new
    # failure/attempt is not delayed behind the rare-kind discovery rotation.
    healthy = sorted(key for key, row in contexts.items() if not row["failures"] and row.get("current", True)
                     and protected_event(repo, row["context"]) and key not in latest)
    current_cursor = repo.get("contextCursor", 0) % max(1, len(healthy))
    refresh = (healthy[current_cursor:] + healthy[:current_cursor])[:4 - len(selected)]
    endpoints = {key: f"repos/{repository}/actions/workflows/{contexts[key]['context']['workflowId']}/runs?" + urlencode(
                    {"event": contexts[key]['context']['event'], "branch": contexts[key]['context']['ref'], "per_page": 100, "page": 1})
                 for key in selected + refresh}
    # These at-most-four independent first pages share the existing sequential
    # transport. Partial siblings remain separate; no request/cursor is replayed.
    batch = provider.acquire(list(endpoints.values())) if endpoints else {}
    for key, endpoint in endpoints.items():
        context = contexts[key]["context"]
        try:
            rows, total = manifest(provider, repository, endpoint, first=batch.get(endpoint, MISSING))
            if total > 100:
                errors.append("Recovery manifest incomplete; original unresolved scope retained")
            require(all(run.get('event') == context['event'] and run.get('head_branch') == context['ref']
                        and run.get('workflow_id') == context['workflowId'] for run in rows),
                    'Recovery manifest returned another event/ref/producer scope')
            for run in rows:
                if (run.get("event") == context["event"] and run.get("head_branch") == context["ref"]
                        and run.get("workflow_id") == context["workflowId"]):
                    consider(run)
            # Creation-sorted pages are not an updated/rerun watermark. Retained
            # exact IDs absent behind a flood still get a fair current-attempt read.
            seen = {run['id'] for run in rows}
            known = [*contexts[key].get('outcomes', {}).values(), *contexts[key]['failures'].values()]
            exact = {item['runId'] for item in known if total > len(rows) and item.get('runId') and item['runId'] not in seen}
            for run_id in sorted(exact):
                rebound = provider.get(f'repos/{repository}/actions/runs/{run_id}')
                require(rebound.get('id') == run_id and rebound.get('event') == context['event']
                        and rebound.get('head_branch') == context['ref'] and rebound.get('workflow_id') == context['workflowId'],
                        'Known-run rebind returned another identity/scope')
                consider(rebound)
        except PROVIDER_ERRORS as error:
            errors.append(str(error)[:300])
    repo["recoveryCursor"] = cursor + len(selected)
    repo["contextCursor"] = current_cursor + len(refresh)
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
                outcome = provider.workflow(repository, context["ref"], run["head_sha"], run, context=context,
                    previous=known, cold=previous.get("state") == "passed" and not previous.get("failures"))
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
    for key, row in contexts.items():
        if not protected_event(repo, row["context"]):
            continue  # Preserve excluded legacy records byte-for-byte as history.
        if errors and key not in latest and row.get('current', True):
            # Failed discovery/recovery is not a fresh successful check of an
            # unvisited known scope. Preserve its last checkedAt and evidence.
            row.update(state='unavailable', recoveryPending=False, error='; '.join(dict.fromkeys(errors))[:500], attemptedAt=now)
        row["current"] = bool(row["failures"] or any(instant(item["createdAt"]) >= instant(cutoff)
                              for item in row.get("outcomes", {}).values() if item.get("createdAt")))
    repo["eventError"] = "; ".join(dict.fromkeys(errors))[:1000] if errors else None
