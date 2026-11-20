"""Repair-local protected-run admission and repository/exact-base epic binding.

No observation, catalog write, guided provenance or worker authority is produced.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re

import remote_ci_attempts as attempts
from branch_health_provider import Provider, repository_name
from branch_health_references import read_file, names, FLAGS
from repo_catalog import unique
from repo_ci_expectations import parse, git

SCOPE = "protected-run-v2"
FIELDS = {"scope", "repository", "repositoryId", "runId", "attempt", "headSha", "branch",
          "event", "workflowId", "workflowPath", "workflowName"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def identity(path):
    info = path.stat()
    return [info.st_dev, info.st_ino]


def text(path):
    descriptor = os.open(path.parent, FLAGS)
    try:
        return read_file(descriptor, path.name)
    finally:
        os.close(descriptor)


def selected(raw):
    require(isinstance(raw, str) and 0 < len(raw) <= 16000, "invalid bounded protected run selection")
    value = json.loads(raw)
    require(isinstance(value, dict) and set(value) == FIELDS and value["scope"] == SCOPE,
            "task-bound/feature repair is retired; select an exact failed protected run")
    require(all(type(value[key]) is int and value[key] > 0
                for key in ("repositoryId", "runId", "attempt", "workflowId")), "positive protected run identities required")
    require(value["repository"] == repository_name(value["repository"])
            and isinstance(value["headSha"], str) and re.fullmatch(r"[a-f0-9]{40}", value["headSha"])
            and all(isinstance(value[key], str) and value[key] for key in ("branch", "event", "workflowPath", "workflowName"))
            and re.fullmatch(r"[a-z][a-z0-9_]*", value["event"])
            and not value["event"].startswith("pull_request")
            and value["workflowPath"].startswith(".github/workflows/"), "invalid protected run identity/event")
    return value


def inspect(workspace, raw, *, query):
    locator = selected(raw)
    require(workspace.resolve(strict=True) == workspace, "selected workspace directory is redirected")
    before = identity(workspace)
    provider = Provider(query=lambda endpoint: query(["api", endpoint]))
    repo = locator["repository"]
    numeric, canonical = provider.repository(repo, locator["repositoryId"])
    require(canonical == repo and numeric == locator["repositoryId"], "provider repository identity changed")
    require(locator["branch"] in provider.protected_branches(repo), "selected run ref is not currently protected")
    provider.tip(repo, locator["branch"])
    prefix = f"repos/{repo}"
    endpoint = f"{prefix}/actions/runs/{locator['runId']}"
    run = query(["api", endpoint])
    original_run_name = run.get('name') if isinstance(run, dict) else None
    def verify(run):
        require(isinstance(run, dict), "protected run provider response unavailable")
        mapping = {"id": "runId", "head_sha": "headSha", "head_branch": "branch",
                   "event": "event", "workflow_id": "workflowId", "path": "workflowPath"}
        require(all(type(run.get(key)) is type(locator[field]) and run.get(key) == locator[field]
                    for key, field in mapping.items())
                and isinstance(original_run_name, str) and original_run_name.strip()
                and run.get('name') == original_run_name
                and (run.get("repository") or {}).get("full_name", "").lower() == repo
                and run.get("html_url") == f"https://github.com/{repo}/actions/runs/{locator['runId']}",
                "protected run identity changed; refresh Remote CI before repair")
        current = run.get("run_attempt")
        require(type(current) is int and current > 0, "protected run current attempt unavailable; refresh Remote CI")
        if (current != locator["attempt"] or run.get("status") != "completed"
                or run.get("conclusion") not in {"failure", "timed_out", "action_required"}):
            status, conclusion = run.get("status"), run.get("conclusion")
            state = ("running" if status in attempts.PENDING_STATUSES else
                     "completed successfully (recovered run status)" if status == "completed" and conclusion == "success" else
                     "failed" if status == "completed" and conclusion in {"failure", "timed_out", "action_required"} else
                     "not a complete repair-eligible failure")
            raise ValueError(f"Selected attempt {locator['attempt']} changed: current attempt {current} is {state}. "
                             "The selected failure remains historical.")
    verify(run)
    workflow = query(["api", f"{prefix}/actions/workflows/{locator['workflowId']}"])
    require(isinstance(workflow, dict) and type(workflow.get("id")) is int
            and workflow["id"] == locator["workflowId"] and workflow.get("path") == locator["workflowPath"]
            and workflow.get("name") == locator["workflowName"], "provider workflow identity changed")
    owner, name = repo.split("/")
    try:
        jobs = attempts.jobs(query, {"owner": owner, "name": name}, run)
    except (RuntimeError, ValueError) as exc:
        detail = str(exc).removeprefix("rerun CI proof unavailable: ")
        raise ValueError(f"Protected job inventory unavailable: {detail}. No partial repair admitted.") from exc
    final_run = query(["api", endpoint])
    verify(final_run)  # Rerun/recovery while paginating invalidates the whole snapshot.
    require(final_run["conclusion"] == run["conclusion"], "protected run conclusion changed during inspection; refresh Remote CI")
    require(provider.repository(repo, numeric) == (numeric, repo), "provider repository changed during inspection")
    provider.tip(repo, locator["branch"])  # Protection removal during job acquisition also refuses.
    failures = [{"jobId": int(job["detailsUrl"].rsplit("/", 1)[1]), "name": job["name"],
                 "jobUrl": job["detailsUrl"], "conclusion": job["conclusion"]}
                for job in jobs if job["conclusion"] in {"failure", "timed_out", "action_required"}]
    require(not jobs or failures, "Complete nonempty job inventory has no repair-eligible failures; inspect the failed run diagnostics and refresh Remote CI")
    require(len(failures) <= 64 and all(isinstance(job["name"], str) and 0 < len(job["name"]) <= 512 for job in failures),
            "complete protected failure inventory exceeds bounded job/name limits; no partial repair admitted")
    facts = {**locator, "workspace": str(workspace), "workspaceIdentity": before,
             "failures": sorted(failures, key=lambda job: job["jobId"])}
    if not jobs:
        # Empty is valid only after complete acquisition and the final identity rechecks.
        # The run/workflow APIs expose no authoritative root-cause diagnostic here.
        facts["runFailure"] = {"kind": "no-jobs", "status": "completed", "conclusion": run["conclusion"],
                               "runUrl": run["html_url"], "cause": None}
    require(identity(workspace) == before, "selected workspace directory changed during inspection")
    require(len(json.dumps(facts, sort_keys=True)) <= 16000, "whole-run snapshot exceeds bounded evidence limits")
    return facts


def eligible_epic(workspace, raw):
    epic = Path(raw)
    require(epic.is_absolute() and epic.parent == workspace / "epics"
            and re.fullmatch(r"E[0-9]{4}-[A-Za-z0-9_-]+", epic.name)
            and epic.resolve(strict=True) == epic and epic.is_dir(), "choose a canonical selected-workspace epic")
    status = re.findall(r"^\*\*Status:\*\*[ \t]*(.+)$", text(epic / "epic.md"), re.M)
    require(len(status) == 1 and re.fullmatch(r"(?:🔵 Active(?: — .+)?|🟡 (?:Not started|In progress)|✅ Done)", status[0]),
            "chosen epic has no supported canonical status")
    return epic


def bind_epic(workspace, raw, repository, base, module):
    """Require declared logical identity, reviewed exact-base setup and clone origin."""
    epic = eligible_epic(workspace, raw)
    catalog = epic / "repos.json"
    body = text(catalog)
    relative = catalog.relative_to(workspace).as_posix()
    require((workspace / ".git").is_dir() and not (workspace / ".git").is_symlink()
            and not git(workspace, "status", "--porcelain", "--", relative)
            and git(workspace, "symbolic-ref", "--quiet", "HEAD") == "refs/heads/main"
            and git(workspace, "show", "HEAD:" + relative) == body.rstrip("\n"),
            "chosen epic catalog must be committed clean primary/main setup")
    setup = parse(body, repository, base)
    require(setup["hostedCi"], "protected failed run contradicts saved CI=no; reconcile this repository/base setup")
    candidates = declared_clones(epic, repository, module)
    require(len(candidates) == 1, "chosen epic declared clone/provider binding is missing or ambiguous; configure source setup")
    name, primary = candidates[0]
    return {"epicPath": str(epic), "epicIdentity": identity(epic), "catalogRepo": name, "baseBranch": base,
            "catalogDigest": hashlib.sha256(body.encode()).hexdigest(), "hostedCi": setup["hostedCi"],
            "clonePath": str(primary), "cloneIdentity": identity(primary)}


def declared_clones(epic, repository, module):
    """Only catalog-declared logical clones with the exact fetch/push provider origin."""
    sys_path = str(Path(__file__).resolve().parent.parent)
    import sys
    if sys_path not in sys.path:
        sys.path.insert(0, sys_path)
    from repository_paths import repository_path
    from task_retention_branches import provider_repository
    publisher = module("rh-create-task-stub")
    candidates = []
    for name in module("rh-task-source-setup").repos_from_catalog(epic):
        primary = repository_path(name)
        if (not primary.is_dir() or primary.resolve() != primary or not (primary / ".git").is_dir()
                or (primary / ".git").is_symlink()):
            continue
        root = publisher.run(["git", "-C", str(primary), "rev-parse", "--show-toplevel"]).stdout.strip()
        if root != str(primary):
            continue
        origins = publisher.run(["git", "-C", str(primary), "remote", "get-url", "--all", "origin"]).stdout.splitlines()
        pushes = publisher.run(["git", "-C", str(primary), "remote", "get-url", "--push", "--all", "origin"]).stdout.splitlines()
        if len(origins) == 1 and origins == pushes and provider_repository(origins[0]) == repository:
            candidates.append((name, primary))
    return candidates


def declared_repository(body, repository):
    """Positive saved repository evidence only; this never admits invalid setup."""
    catalog = json.loads(body, object_pairs_hook=unique)
    require(isinstance(catalog, dict), "repository declarations unavailable")
    document = catalog.get("ciExpectations")
    if document is None:
        return False
    require(isinstance(document, dict) and isinstance(document.get("repositories"), list),
            "repository declarations unavailable")
    for row in document["repositories"]:
        require(isinstance(row, dict) and isinstance(row.get("repository"), str),
                "repository declarations unavailable")
        if row["repository"].lower() == repository:
            return True
    return False


def epics(workspace, repository, base, module):
    descriptor = os.open(workspace / "epics", FLAGS)
    try:
        entries = names(descriptor, r"E[0-9]{4}-[A-Za-z0-9_-]+")
    finally:
        os.close(descriptor)
    candidates, destinations, diagnostics = [], {}, []
    for name in entries:
        epic = workspace / "epics" / name
        matched = False
        try:
            # Cancelled is deliberately not made a new Repair destination.
            if text(epic / "epic.md").splitlines().count("**Status:** ❌ Cancelled") == 1:
                continue
            eligible_epic(workspace, str(epic))
            body = text(epic / "repos.json")
            matched = declared_repository(body, repository)
            if not matched:
                matched = bool(declared_clones(epic, repository, module))
            if not matched:
                continue
            destination = bind_epic(workspace, str(epic), repository, base, module)
        except (ValueError, RuntimeError, OSError, KeyError, TypeError) as error:
            # Acquisition uncertainty is not proof that no owning epic exists.
            reason = (str(error).split(";", 1)[0][:240] + ". "
                      if matched and isinstance(error, (ValueError, RuntimeError)) else "")
            diagnostics.append({"epicPath": str(epic), "label": name,
                "kind": "setup-required" if matched else "unavailable",
                "message": (reason + "Configure or reconcile this epic's repository/base CI and source clone setup."
                            if matched else "Verification unavailable. Check this epic's catalog and source setup, then refresh Repair.")})
            continue
        candidates.append({"path": str(epic), "label": name})
        destinations[str(epic)] = destination
    require(len(diagnostics) <= 100 and len(candidates) <= 100, "epic discovery exceeds bounded limits; narrow catalog setup")
    return candidates, destinations, diagnostics
