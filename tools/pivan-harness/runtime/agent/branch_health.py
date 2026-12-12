from __future__ import annotations

import copy
from datetime import datetime, timezone
from pathlib import Path
import time

import branch_health_legacy
from branch_health_enrollment import association_key, canonical_enrollment, context_key, enroll, repository_name
from branch_health_provider import PROVIDER_ERRORS, Provider
from branch_health_store import Store
from branch_health_store_rules import require
from branch_health_references import MonitorCatalog, no_ci, reconcile
from branch_health_metadata import DefinitionMetadata
from branch_health_report import snapshot
from branch_health_latest import observe_latest_repository, unavailable_latest


def now_iso():
    return datetime.now(timezone.utc).isoformat()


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


def seed(workspace, value, *, deadline=None):
    branch_health_legacy.seed(workspace, value, enroll, deadline=deadline)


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
        seed(workspace, seeded, deadline=min(time.monotonic() + 10, provider.deadline - 10))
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
            value["repositories"][name].pop("monitorMetadata", None)
    cursor = value.get("cursor", 0) % max(1, len(names))
    names = names[cursor:] + names[:cursor]
    attempted = 0
    observed_names, catalog_checks = set(), []
    catalog_view = MonitorCatalog(workspace, [value['repositories'][name] for name in names], provider.deadline - 10)
    for name in names[:4]:
        if time.monotonic() >= provider.deadline:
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
            metadata = DefinitionMetadata.load(repo, now) if previously_active and not refresh_metadata else None
            if metadata is None:
                repo.pop("monitorMetadata", None)
                identity = provider.repository(name, repo.get("providerId"))
            else:
                identity = (metadata.value["providerId"], metadata.value["repository"])
            canonical = canonical_enrollment(value, name, identity)
            current = canonical
            if canonical not in observed_names:
                repo = value["repositories"][canonical]
                configured = no_ci(workspace, repo, deadline=min(provider.quantum, provider.deadline - 10),
                                   verified=catalog_checks, catalog_view=catalog_view)
                repo["providerId"] = identity[0]
                if metadata is None:
                    discovered = provider.protected_branches(canonical)
                    definitions = provider.definitions(canonical)
                    refs = provider.definition_refs(canonical, discovered, definitions)
                    metadata = DefinitionMetadata.create(repo, refs, definitions, now)
                complete = observe_latest_repository(canonical, repo, provider, metadata, configured, now)
                if complete:
                    repo["monitorMetadata"] = metadata.persist()
                else:
                    repo.pop("monitorMetadata", None)
                observed_names.add(canonical)
        except PROVIDER_ERRORS as error:
            value["repositories"][current].pop("monitorMetadata", None)
            unavailable_latest(value["repositories"][current], error, now)
        attempted += 1
    value["cursor"] = (cursor + attempted) % max(1, len(names))
    for catalog in catalog_checks:
        try:
            catalog.deadline = provider.deadline
            catalog.recheck()
        except (OSError, ValueError, RuntimeError) as error:
            for repo in value["repositories"].values():
                latest = repo.get('latestResults', {})
                if repo['repository'] == catalog.repository and catalog.base in latest.get('notConfigured', {}):
                    del latest['notConfigured'][catalog.base]
                    unavailable_latest(repo, error, now)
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
        return snapshot(store.load(), now, str(error))
