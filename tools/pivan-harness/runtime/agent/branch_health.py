"""Task-triggered protected-branch health. Facts only; no task/worker effects."""
from __future__ import annotations

import copy
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import time
from urllib.parse import quote

from branch_health_provider import PROVIDER_ERRORS, Provider, instant, repository_name
from branch_health_store import Store, require
from branch_health_references import no_ci, reconcile
from branch_health_events import observe_events, current_contexts, monitored
from branch_health_monitor import MonitoringMetadata


def now_iso():
    return datetime.now(timezone.utc).isoformat()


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


def register(workspace, repository, association):
    store = Store(workspace)
    name = repository_name(repository)
    key = association_key(name, association)
    generation = None
    def registration(value):
        nonlocal generation, name, key
        generation = value["generation"]
        name = enroll(value, name, association)
        key = context_key(value, name, association)
    result = store.update(registration)
    return {"schemaVersion": 1, "monitoring": "protected-branches", "repository": name,
            "associationId": key, "changed": result["generation"] != generation,
            "generation": result["generation"]}


@contextmanager
def legacy_directory(path, parent=None):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
    try:
        yield fd
    finally:
        os.close(fd)


def legacy_directories(directory, prefix=""):
    with os.scandir(directory) as entries:
        names = [entry.name for entry in entries if entry.name.startswith(prefix)
                 and (entry.is_symlink() or entry.is_dir(follow_symlinks=False))]
    require(len(names) <= 10000, "legacy enrollment seed exceeds finite directory bound")
    return sorted(names)


def legacy_packets(workspace, identity, diagnostic, *, progress=None, deadline=None):
    count, position = 0, 0
    progress = progress if progress is not None else {"cursor": 0}
    start = progress["cursor"]
    with legacy_directory(workspace) as root:
        info = os.fstat(root)
        require([info.st_dev, info.st_ino] == identity, "legacy enrollment workspace directory replaced")
        try:
            with legacy_directory("epics", root) as epics:
                for epic in legacy_directories(epics):
                    relative = Path("epics") / epic
                    try:
                        with legacy_directory(epic, epics) as directory:
                            tasks = legacy_directories(directory, "T")
                            count += len(tasks)
                            require(count <= 10000, "legacy enrollment seed exceeds finite task bound")
                            for task in tasks:
                                position += 1
                                if position <= start:
                                    continue
                                if deadline is not None and time.monotonic() >= deadline:
                                    return
                                if position > start + 256:
                                    return
                                progress["cursor"] = position
                                path = relative / task / "kanban.json"
                                try:
                                    with legacy_directory(task, directory) as target:
                                        yield path, read_legacy("kanban.json", target)
                                except FileNotFoundError:
                                    pass  # Non-Kanban tasks supply no enrollment input.
                                except (OSError, ValueError) as error:
                                    diagnostic(path, error)
                    except OSError as error:
                        diagnostic(relative, error)
        except FileNotFoundError:
            pass
    progress["complete"] = True


def read_legacy(path, directory=None):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_size <= 2 * 1024 * 1024,
                "legacy enrollment exceeds regular-file bounds")
        raw = stream.read(2 * 1024 * 1024 + 1)
        require(len(raw) <= 2 * 1024 * 1024, "legacy enrollment exceeds regular-file bounds")
        return json.loads(raw)


def seed(workspace, value, *, deadline=None):
    """Read-only once-per-store compatibility import, never an alarm import."""
    if value.get("seeded"):
        return
    diagnostics = []
    def diagnostic(path, error):
        if len(diagnostics) < 20:
            diagnostics.append({"path": str(path), "reason": str(error)[:300]})
    progress = {"cursor": value.get("seedCursor", 0), "complete": False}
    for path, metadata in legacy_packets(workspace, value["workspaceIdentity"], diagnostic, progress=progress, deadline=deadline):
        try:
            require(isinstance(metadata, dict), "legacy enrollment metadata is not an object")
            remote = metadata.get("remoteCi") or {}
            require(isinstance(remote, dict), "legacy remote CI metadata is not an object")
            for request in remote.get("activeRequests", []) + remote.get("runHistory", []):
                repo = request.get("repository") or {}
                require(isinstance(repo, dict) and isinstance(repo.get("owner"), str)
                        and isinstance(repo.get("name"), str), "legacy repository identity unavailable")
                enroll(value, f"{repo['owner']}/{repo['name']}")
                # Legacy feature failures and receipt-less states are NOT branch facts.
            for repo in metadata.get("repositories", []):
                for pr in repo.get("pullRequests", []):
                    match = re.fullmatch(r"https://github\.com/([^/]+/[^/]+)/pull/(\d+)", pr.get("url") or "")
                    if match:
                        # Archival inputs seed repository identity only. Creating
                        # retroactive result work for every old PR would recreate
                        # historical task debt and delay current attribution.
                        enroll(value, match[1])
        except (OSError, ValueError, TypeError, KeyError, AttributeError) as error:
            diagnostic(path, error)
    value["seedCursor"] = progress["cursor"]
    value["seeded"] = progress["complete"]
    value["seedDiagnostics"] = diagnostics


def branch_result(repository, branch, previous, observed, provider, now):
    row = {"repository": repository, "branch": branch, "state": "unavailable", "revision": None,
           "failures": {}, "history": [], **copy.deepcopy(previous), **observed,
           "attemptedAt": now, "error": observed.get("error"), "detached": False}
    if not observed.get("error"):
        row["checkedAt"] = now
    needs_inclusion = not row.get("context", {}).get("pr")
    def includes(older, newer):
        # PR event recovery reports only the later same-PR event, never delivery
        # or branch ancestry (pull_request_target revisions have different meaning).
        return not needs_inclusion or provider.includes(repository, older, newer)
    failures = row["failures"]
    settled = row.setdefault("settled", {})
    for scope, adverse in observed.get("priorFailures", {}).items():
        current_outcome = observed.get("outcomes", {}).get(scope, {})
        if current_outcome.get("state") == "failed" and all(
                current_outcome.get(key) == adverse.get(key) for key in ("revision", "runId", "attempt")):
            continue  # One manifest/detail identity is not a superseded historical failure.
        current = failures.get(scope)
        success = settled.get(scope)
        covered = bool(success and success.get("createdAt") and adverse.get("createdAt")
                       and instant(success["createdAt"]) > instant(adverse["createdAt"])
                       and includes(adverse["revision"], success["revision"]))
        already_recovered = covered or any(item.get("disposition") == "recovered"
            and all(item.get(key) == adverse.get(key) for key in ("scope", "revision", "runId", "attempt"))
            for item in row["history"])
        if not already_recovered and (current is None or instant(adverse["createdAt"]) > instant(current["createdAt"])):
            if current:
                row["history"].append({**current, "disposition": "superseded-adverse"})
            failures[scope] = copy.deepcopy(adverse)
    row.pop("priorFailures", None)
    for scope, outcome in observed["outcomes"].items():
        before = failures.get(scope)
        if before and before["revision"] != outcome["revision"]:
            require(includes(before["revision"], outcome["revision"]),
                    "Branch revision order unavailable after force push; original failure retained")
        if before and before.get("runId") == outcome.get("runId") and before.get("runId"):
            require(outcome.get("attempt", 0) >= before.get("attempt", 0),
                    "Stale workflow attempt; original failure retained")
        if before and outcome["state"] == "pending" and before["revision"] == outcome["revision"]:
            newer = (outcome.get("attempt", 0) > before.get("attempt", 0)
                     if before.get("runId") and before.get("runId") == outcome.get("runId")
                     else bool(before.get("createdAt") and outcome.get("createdAt")
                               and instant(outcome["createdAt"]) > instant(before["createdAt"])))
            require(newer, "Pending result has no newer recovery identity; original failure retained")
        if outcome["state"] == "failed":
            if before != outcome:
                if before:
                    row["history"].append({**before, "disposition": "superseded-adverse"})
                failures[scope] = copy.deepcopy(outcome)
        elif outcome["state"] == "passed" and before:
            same_revision = before["revision"] == outcome["revision"]
            if same_revision and before.get("runId") and before.get("runId") == outcome.get("runId"):
                newer = type(outcome.get("attempt")) is int and outcome["attempt"] > before.get("attempt", 0)
            else:
                newer = bool(before.get("createdAt") and outcome.get("createdAt")
                             and instant(outcome["createdAt"]) > instant(before["createdAt"]))
            if newer and includes(before["revision"], outcome["revision"]):
                row["history"].extend([{**before, "disposition": "recovered"},
                                       {**outcome, "disposition": "recovery"}])
                del failures[scope]
        if outcome["state"] == "passed":
            settled[scope] = copy.deepcopy(outcome)
    states = [outcome["state"] for outcome in row["outcomes"].values()]
    row["state"] = ("unavailable" if row.get("error") else "failed" if "failed" in states else "unavailable" if "unavailable" in states
                    else "pending" if "pending" in states else "passed" if states else "unavailable")
    if failures and row["state"] == "passed":
        row["state"] = "unavailable"
        row["error"] = "Current success does not establish ordered recovery of retained failure"
    row["recoveryPending"] = bool(failures and row["state"] == "pending")
    # Unresolved failures live separately and never enter ordinary bounded eviction.
    row["history"] = row["history"][-40:]
    row["commitUrl"] = f"https://github.com/{repository}/commit/{row['revision']}"
    return row


def unavailable_repository(repo, error):
    repo["error"] = str(error)[:500]
    for row in current_contexts(repo):
        row.update(state="unavailable", recoveryPending=False, error=repo["error"])
        if repo.get("attemptedAt"):
            row["attemptedAt"] = repo["attemptedAt"]


def canonical_enrollment(value, name, identity):
    provider_id, canonical = identity
    repo = value["repositories"][name]
    if canonical == name:
        return name
    target = value["repositories"].get(canonical)
    require(not (repo["branches"] or repo.get("contexts")) or repo.get("providerId") == provider_id,
            "Repository alias lacks original provider identity; evidence retained")
    require(target is None or target.get("providerId") in (None, provider_id),
            "Canonical repository identity changed; evidence retained")
    require(not ((repo["branches"] or repo.get("contexts")) and target and (target["branches"] or target.get("contexts"))),
            "Canonical repository has independent observed contexts; evidence retained unavailable")
    combined = copy.deepcopy(repo if repo["branches"] or repo.get("contexts") or target is None else target)
    combined.update(repository=canonical, providerId=provider_id,
                    aliases=sorted((set(repo.get("aliases", [])) | set((target or {}).get("aliases", [])) | {name}) - {canonical}))
    combined["eligibility"] = repo.get("eligibility", combined.get("eligibility"))
    for row in [*combined["branches"].values(), *combined.get("contexts", {}).values()]:
        row["repository"] = canonical  # Same positively bound numeric provider entity; original receipts stay intact.
    value["repositories"][canonical] = combined
    del value["repositories"][name]
    for task in value["tasks"].values():
        if task["repository"] == name:
            task["repository"] = canonical
    return canonical


def discover_branches(repository, repo, provider, now):
    names = set(provider.protected_branches(repository))
    repo["discoveredAt"] = now
    for name, row in repo["branches"].items():
        row["detached"] = name not in names
    for name in names:
        repo["branches"].setdefault(name, {"branch": name, "repository": repository,
            "state": "unavailable", "revision": None, "failures": {}, "history": [],
            "error": "Branch observation deferred by finite sweep budget"})
    return names


def observe_repository(repository, repo, provider, now, identity=None, configured=None, discovered=None):
    if identity is None:
        provider.begin_repository()
    try:
        provider_id, canonical = identity or provider.repository(repository, repo.get("providerId"))
        require(canonical == repository, "Repository alias requires workspace identity reconciliation")
        repo["providerId"] = provider_id
        repo["attemptedAt"] = now
        configured = configured or {}
        discovery_error = None
        try:
            names = discover_branches(repository, repo, provider, now) if discovered is None else discovered
        except PROVIDER_ERRORS as error:
            if not configured:
                raise
            names = []
            discovery_error = str(error)[:500]  # Exact main N/A cannot certify undiscovered branch scopes.
        names = set(names)  # Saved setup never grants protection or observation scope.
        repo["error"] = discovery_error
        for name in set(repo["branches"]) - set(names):
            row = repo["branches"][name]
            row.update(state="unavailable", detached=True, recoveryPending=False, error="Branch deleted or no longer protected; evidence retained")
        names = sorted(names)
        cursor = repo.get("cursor", 0) % max(1, len(names))
        rotated = names[cursor:] + names[:cursor]
        attempted = 0
        tip_endpoints = [f"repos/{repository}/branches/{quote(name, safe='')}"
                         for name in rotated[:4] if name not in configured]
        provider.tip_overviews = provider.acquire(tip_endpoints) if tip_endpoints else {}
        for name in rotated[:4]:
            if time.monotonic() >= min(provider.deadline, provider.quantum):
                break
            previous = repo["branches"].get(name, {"branch": name, "repository": repository,
                        "state": "unavailable", "revision": None, "failures": {}, "history": []})
            try:
                if name in configured:
                    detail = provider.get(f"repos/{repository}/branches/{quote(name, safe='')}")
                    revision = (detail.get("commit") or {}).get("sha")
                    require(detail.get("name") == name and isinstance(revision, str) and re.fullmatch(r"[a-f0-9]{40}", revision),
                            "Configured base identity unavailable")
                    runs = provider.pages(f"repos/{repository}/actions/runs?branch={quote(name, safe='')}", "workflow_runs")
                    checks = provider.pages(f"repos/{repository}/commits/{revision}/check-runs?filter=latest", "check_runs")
                    statuses = provider.pages(f"repos/{repository}/commits/{revision}/statuses")
                    retained_event = any(row["context"]["ref"] == name
                        and row["context"]["event"] != "push" and not row["context"]["event"].startswith("pull_request")
                        and (row["failures"] or any(item.get("runId") for item in row.get("outcomes", {}).values()))
                        for row in repo.get("contexts", {}).values())
                    require(not runs and not checks and not statuses and not previous["failures"] and not retained_event and not any(item.get("runId") or item["state"] == "failed"
                            for item in previous.get("outcomes", {}).values()),
                            "Saved CI=no contradicts observed workflow evidence; reconcile exact setup")
                    if provider.monitor is not None:
                        provider.monitor.remember_requirements(name, detail, [])
                    repo["branches"][name] = {**previous, "revision": revision, "state": "not-configured",
                        "configuration": configured[name], "checkedAt": now, "attemptedAt": now, "outcomes": {}, "error": None}
                else:
                    observed = provider.observe(repository, name, previous, now)
                    repo["branches"][name] = branch_result(repository, name, previous, observed, provider, now)
            except PROVIDER_ERRORS as error:
                partial = getattr(provider, "partial", None)
                if (partial and partial.get("repository") == repository and partial.get("branch") == name
                        and any(item["state"] == "failed" for item in partial["outcomes"].values())):
                    try:
                        repo["branches"][name] = branch_result(repository, name, previous,
                            {**partial, "error": str(error)[:500]}, provider, now)
                    except PROVIDER_ERRORS:
                        repo["branches"][name] = {**previous, "state": "unavailable", "recoveryPending": False, "error": str(error)[:500]}
                else:
                    repo["branches"][name] = {**previous, "state": "unavailable", "recoveryPending": False, "error": str(error)[:500],
                                               "attemptedAt": now}
            attempted += 1
        repo["cursor"] = (cursor + attempted) % max(1, len(names))
        for name in rotated[attempted:]:
            repo["branches"].setdefault(name, {"branch": name, "repository": repository,
                "state": "unavailable", "revision": None, "failures": {}, "history": [],
                "error": "Branch observation deferred by finite sweep budget"})
    except PROVIDER_ERRORS as error:
        unavailable_repository(repo, error)
    return repo


def attribute_tasks(value, provider, now):
    # Never settle finite results from a monitoring cache or cached-scope verdict.
    provider = provider.fresh_reader()
    # A terminal checked result is finite; later external regression cannot rewrite it.
    pending = [(key, task) for key, task in value["tasks"].items() if task.get("result") is None
               and value["repositories"][task["repository"]].get("eligibility", {}).get("state") == "active"]
    cursor = value.get("taskCursor", 0) % max(1, len(pending))
    pending = pending[cursor:] + pending[:cursor]
    processed = 0
    for _, task in pending[:2]:
        if time.monotonic() >= provider.deadline:
            break
        processed += 1
        repository = task["repository"]
        repo = value["repositories"][repository]
        try:
            provider.begin_repository()
            if task.get("pr"):
                # Even supplied post-merge metadata is attribution input, not
                # provider proof. Bind its actual PR/base/merge once before settling.
                pr = provider.get(f"repos/{repository}/pulls/{task['pr']}")
                declared_urls = {f"https://github.com/{name}/pull/{task['pr']}" for name in [repository, *repo.get("aliases", [])]}
                require(pr.get("number") == task["pr"]
                        and str(pr.get("html_url", "")).lower() == f"https://github.com/{repository}/pull/{task['pr']}"
                        and str(task.get("prUrl", "")).lower() in declared_urls
                        and str((pr.get("base", {}).get("repo") or {}).get("full_name", "")).lower() == repository,
                        "task delivered PR identity unavailable")
                if pr.get("merged") is not True:
                    task["diagnostic"] = "Delivered revision not available; PR is not merged"
                    continue
                require(pr.get("base", {}).get("ref") == task.get("base"), "task delivery base changed")
                revision = pr.get("merge_commit_sha")
                require(isinstance(revision, str) and re.fullmatch(r"[a-f0-9]{40}", revision),
                        "task delivered merge revision unavailable")
                require(task.get("revision") in (None, revision), "task supplied merge revision differs from provider")
                task["revision"] = revision
            elif not task.get("revision"):
                task["diagnostic"] = "Requested revision has no protected-branch delivery proof"
                continue
            branch = repo["branches"].get(task.get("base"))
            if not branch or branch["state"] not in {"passed", "failed"} or branch.get("error"):
                task["diagnostic"] = "Delivered revision checked result pending/unavailable"
                continue
            provider.repository(repository, repo.get("providerId"))
            require(task.get("base") in provider.protected_branches(repository),
                    "Finite result base is no longer protected")
            observed = provider.observe(repository, task["base"], {}, now)
            branch = branch_result(repository, task["base"], {}, observed, provider, now)
            require(branch["state"] in {"passed", "failed"} and not branch.get("error"),
                    "Independent fresh finite result pending/unavailable")
            if provider.includes(repository, task["revision"], branch["revision"]):
                # A later failure does not prove the old delivered revision failed.
                if branch["revision"] != task["revision"] and branch["state"] != "passed":
                    continue
                task["result"] = {"state": branch["state"], "checkedAt": branch["checkedAt"],
                    "revision": branch["revision"], "deliveredRevision": task["revision"],
                    "relation": "exact" if branch["revision"] == task["revision"] else "later-included-recovery",
                    "outcomes": {scope: {key: copy.deepcopy(item[key]) for key in
                        ("scope", "name", "state", "revision", "runId", "attempt", "url", "reason", "createdAt", "path")
                        if key in item} for scope, item in branch["outcomes"].items()}}
                task.pop("diagnostic", None)
        except PROVIDER_ERRORS as error:
            task["diagnostic"] = str(error)[:500]
    value["taskCursor"] = cursor + processed


def snapshot(value, now, error=None):
    repositories = copy.deepcopy(list(value["repositories"].values()))
    for repo in repositories:
        repo.pop("monitorMetadata", None)  # Private optimization, not wire evidence or admission data.
        repo.setdefault("contexts", {})
        repo.setdefault("eligibility", {"state": "unknown", "checkedAt": now, "references": []})
    eligible = [repo for repo in repositories if repo.get("eligibility", {}).get("state") == "active"]
    active = [repo for repo in eligible if monitored(repo)]
    branches = [row for repo in active for row in current_contexts(repo)]
    retained = [row for repo in repositories if repo not in active
                for row in [*repo["branches"].values(), *repo.get("contexts", {}).values()] if row["failures"]]
    return {"schemaVersion": 2, "workspace": value["workspace"], "checkedAt": now,
            "repositories": repositories, "tasks": list(value["tasks"].values()),
            "diagnostics": value.get("referenceDiagnostics", []) + value.get("seedDiagnostics", []), "error": error,
            "selectionIncomplete": value.get("selectionIncomplete", False),
            "summary": {"enrolledRepositories": len(repositories), "activeRepositories": len(active),
                        "retained": len(retained), "notConfigured": sum(row["state"] == "not-configured" for repo in eligible for row in repo["branches"].values()),
                        "branches": len(branches),
                        "attention": sum(bool(row["failures"]) or row["state"] == "failed" for row in branches),
                        "pending": sum(row["state"] == "pending" for row in branches),
                        "unavailable": int(value.get("selectionIncomplete", False)) + sum(row["state"] == "unavailable" for row in branches)
                                       + sum(bool(repo.get("error") or repo.get("eventError")) for repo in active)
                                       + sum(repo.get("eligibility", {}).get("state") == "unknown" for repo in repositories)}}


def observe(workspace, *, provider=None, now=None, refresh_metadata=False):
    workspace = Path(workspace).resolve(strict=True)
    now = now or now_iso()
    provider = provider or Provider()
    store = Store(workspace)
    with store.observation():
        return _observe(store, workspace, provider, now, refresh_metadata=refresh_metadata)


def _observe(store, workspace, provider, now, *, refresh_metadata=False):
    value = store.load()
    if not value.get("seeded"):
        seeded = copy.deepcopy(value)
        seed(workspace, seeded, deadline=min(time.monotonic() + 10, provider.deadline - 10))  # Outside persistence locks.
        def commit_seed(state):
            if not state.get("seeded"):
                for name, repo in seeded["repositories"].items():
                    state["repositories"].setdefault(name, repo)
                for key, task in seeded["tasks"].items():
                    state["tasks"].setdefault(key, task)
                state["seeded"] = seeded["seeded"]
                state["seedCursor"] = seeded.get("seedCursor", 0)
                state["seedDiagnostics"] = seeded.get("seedDiagnostics", [])
        value = store.update(commit_seed)
    original = copy.deepcopy(value)
    reconcile(workspace, value, now, enroll, deadline=provider.deadline - 10)
    names = sorted(name for name, repo in value["repositories"].items() if repo["eligibility"]["state"] == "active")
    if refresh_metadata:
        for name in names:
            # Persist refresh intent for deferred eligible siblings without doing
            # extra provider work or expanding the four-repository opportunity.
            value["repositories"][name].pop("monitorMetadata", None)
    cursor = value.get("cursor", 0) % max(1, len(names))
    names = names[cursor:] + names[:cursor]
    attempted = 0
    provider.work_deadline = provider.deadline - 45  # Reserve a finite attribution opportunity.
    observed_names, catalog_checks = set(), []
    for name in names[:4]:
        if time.monotonic() >= provider.work_deadline:
            break
        if name not in value["repositories"]:
            attempted += 1
            continue
        current = name
        try:
            provider.begin_repository()
            value["repositories"][name]["attemptedAt"] = now
            repo = value["repositories"][name]
            previously_active = original["repositories"].get(name, {}).get("eligibility", {}).get("state") == "active"
            metadata = MonitoringMetadata.load(repo, now) if previously_active and not refresh_metadata else None
            provider.monitor = None
            if metadata is None:
                repo.pop("monitorMetadata", None)
                identity = provider.repository(name, repo.get("providerId"))
            else:
                identity = (metadata.value["providerId"], metadata.value["repository"])
            canonical = canonical_enrollment(value, name, identity)
            current = canonical
            if canonical not in observed_names:
                repo = value["repositories"][canonical]
                configured = no_ci(workspace, repo, deadline=min(provider.quantum, provider.deadline - 10), verified=catalog_checks)
                repo["providerId"] = identity[0]
                # Positively discovered scope is bounded in time, not rediscovered per poll.
                if metadata is None:
                    discovered = discover_branches(canonical, repo, provider, now)
                    metadata = MonitoringMetadata.create(repo, discovered, now)
                else:
                    discovered = set(metadata.value["refs"])
                provider.monitor = metadata
                event_first = repo.get("eventFirst", False)
                if event_first:
                    observe_events(canonical, repo, provider, now, branch_result)
                observe_repository(canonical, repo, provider, now, identity, configured, discovered)
                if not event_first:
                    observe_events(canonical, repo, provider, now, branch_result)
                repo["eventFirst"] = not event_first
                try:
                    require(not repo.get("error") and not repo.get("eventError")
                            and not any(row.get("error") for row in current_contexts(repo)),
                            "Monitoring uncertainty invalidates affected metadata")
                    if metadata is None:
                        repo.pop("monitorMetadata", None)
                    else:
                        repo["monitorMetadata"] = metadata.persist()
                except PROVIDER_ERRORS:
                    repo.pop("monitorMetadata", None)
                observed_names.add(canonical)
        except PROVIDER_ERRORS as error:
            value["repositories"][current].pop("monitorMetadata", None)
            unavailable_repository(value["repositories"][current], error)
        attempted += 1
    value["cursor"] = (cursor + attempted) % max(1, len(names))
    provider.work_deadline = provider.deadline
    provider.monitor = None
    attribute_tasks(value, provider, now)
    for catalog in catalog_checks:
        try:
            catalog.deadline = provider.deadline
            catalog.recheck()  # Final change detection after provider work, before persistence.
        except (OSError, ValueError, RuntimeError) as error:
            for repo in value["repositories"].values():
                row = repo["branches"].get(catalog.base)
                if repo["repository"] == catalog.repository and row and row["state"] == "not-configured":
                    row.update(state="unavailable", error=str(error)[:500])
                    prior = original["repositories"].get(repo["repository"], {}).get("branches", {}).get(catalog.base, {})
                    if prior.get("checkedAt"):
                        row["checkedAt"] = prior["checkedAt"]
                    else:
                        row.pop("checkedAt", None)
    def commit(state):
        removed = set(original["repositories"]) - set(value["repositories"])
        for name in removed:
            require(state["repositories"].get(name) == original["repositories"][name],
                    "Concurrent repository enrollment changed; retained current facts")
            del state["repositories"][name]
        for name, repo in value["repositories"].items():
            require(state["repositories"].get(name) == original["repositories"].get(name),
                    "Concurrent branch observation changed; retained current facts")
            state["repositories"][name] = repo
        for key, task in value["tasks"].items():
            if state["tasks"].get(key) == original["tasks"].get(key):
                state["tasks"][key] = task
        for task in state["tasks"].values():
            if task["repository"] in removed:
                task["repository"] = next(name for name, repo in value["repositories"].items()
                                          if task["repository"] in repo.get("aliases", []))
        state["cursor"] = value["cursor"]
        state["taskCursor"] = value.get("taskCursor", 0)
        state["selectionIncomplete"] = value.get("selectionIncomplete", False)
        for key in ("referenceCursor", "taskReferences", "taskReferenceErrors", "referenceDiagnostics"):
            state[key] = value.get(key, {} if key in {"taskReferences", "taskReferenceErrors"} else [] if key == "referenceDiagnostics" else 0)
    try:
        committed = store.update(commit)
        return snapshot(committed, now)
    except (OSError, ValueError) as error:
        # No stale result can overwrite concurrent registration or workspace state.
        return snapshot(store.load(), now, str(error))
