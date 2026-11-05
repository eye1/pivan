"""Deterministic owning-task producer for a complete verified failed CI run.

Provider reads and publication reuse their canonical owners. Git-private records
coalesce logical requests; a retained allocation/uncertain Start is never replayed.
No original packet, receipt, worktree or remote CI observation is mutated here.
"""
from __future__ import annotations

import hashlib
from functools import wraps
import importlib.util
import json
import os
import re
import stat
import sys
import tempfile
from pathlib import Path

from remote_ci_repair_packet import RepairPacket
import remote_ci_attempts as attempts

HERE = Path(__file__).resolve().parent


def module(name):
    key = "pivan_repair_" + name.replace("-", "_")
    if key not in sys.modules:
        spec = importlib.util.spec_from_file_location(key, HERE / (name + ".py"))
        loaded = importlib.util.module_from_spec(spec)
        sys.modules[key] = loaded
        spec.loader.exec_module(loaded)
    return sys.modules[key]


def read_json(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd) as handle:
        info = os.fstat(handle.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > 131072:
            raise ValueError("repair evidence exceeds regular-file bounds")
        return json.load(handle)


def identity(path):
    info = path.stat()
    return [info.st_dev, info.st_ino]


def target(workspace, task_path, request_id, *, reconciliation=False):
    task = Path(task_path)
    if (not task.is_absolute() or task.resolve() != task or task.parent.parent != workspace / "epics"
            or not re.fullmatch(r"T(?!0000)[0-9]{4}-[a-zA-Z0-9_-]+", task.name)):
        raise ValueError("repair original task identity is outside the selected workspace")
    # No redirected ancestor or task substitution is accepted.
    if task.parent.resolve() != task.parent or not task.is_dir():
        raise ValueError("repair original task directory changed")
    metadata = read_json(task / "kanban.json")
    scheduler = metadata.get("scheduler") or {}
    if not reconciliation and (scheduler.get("stopRequested") or scheduler.get("pauseRequested")):
        raise ValueError("original task Stop/Pause is active; no repair dispatch")
    if reconciliation:
        if metadata.get("schemaVersion") != 1:
            raise ValueError("original task representation incompatible; retain exact repair identity")
        return task, metadata, None  # Historical same-identity observation is not new failure/Start authority.
    requests = [item for item in (metadata.get("remoteCi") or {}).get("activeRequests", [])
                if item.get("requestId") == request_id]
    if len(requests) != 1 or (not reconciliation and requests[0].get("state") != "failed"):
        raise ValueError("selected request is missing, ambiguous or not a verified failure; refresh Remote CI")
    request = requests[0]
    expected = {"taskId": task.name.split("-", 1)[0], "epicId": task.parent.name.split("-", 1)[0]}
    if (metadata.get("schemaVersion") != 1 or any(request.get(key) != value for key, value in expected.items())
            or request.get("taskPath") not in (str(task), task.relative_to(workspace).as_posix())
            or request.get("epicPath") not in (str(task.parent), task.parent.relative_to(workspace).as_posix())
            or request.get("kind") not in ("base", "feature")):
        raise ValueError("repair request does not bind the canonical original task/epic")
    return task, metadata, request


def verify_catalog(workspace, task, metadata, repository):
    """Require the epic catalog and task record to agree with the clone/provider."""
    from task_retention_branches import provider_repository
    sys.path.insert(0, str(HERE.parent))
    from repository_paths import repository_path
    catalog = module("rh-task-source-setup").repos_from_catalog(task.parent)
    names = {item.get("name") for item in metadata.get("repositories", []) if item.get("name") in catalog}
    matches = []
    publisher = module("rh-create-task-stub")
    for name in sorted(names):
        primary = repository_path(name)
        origins = publisher.run(["git", "-C", str(primary), "remote", "get-url", "--all", "origin"]).stdout.splitlines()
        pushes = publisher.run(["git", "-C", str(primary), "remote", "get-url", "--push", "--all", "origin"]).stdout.splitlines()
        if len(origins) != 1 or origins != pushes:
            continue
        if provider_repository(origins[0]) == f"{repository['owner']}/{repository['name']}":
            records = [r for r in metadata["repositories"] if r.get("name") == name]
            bases = {r.get("baseBranch") for r in records}
            if len(bases) == 1:
                base = next(iter(bases))
                if isinstance(base, str) and base:
                    matches.append((name, base.removeprefix("origin/")))
    if len(matches) != 1:
        raise ValueError("repair destination/repository catalog is ambiguous or mismatched; select a verified owning epic/repository")
    return matches[0]


def inspect_failure(workspace, task_path, request_id, *, query=None):
    task, metadata, request = target(workspace, task_path, request_id)
    repository = request.get("repository") or {}
    if any(not re.fullmatch(r"[A-Za-z0-9_.-]+", repository.get(key, "")) for key in ("owner", "name")):
        raise ValueError("invalid repair repository identity")
    catalog_repo, base = verify_catalog(workspace, task, metadata, repository)
    if query is None:
        from remote_ci_details import Budget
        budget = Budget()
        budget.begin_task()
        remote = module("rh-kanban-remote-ci")
        query = lambda args: remote._run_gh_json(args, budget.timeout())
    prefix = f"repos/{repository['owner']}/{repository['name']}"
    canonical = query(["api", prefix])
    if canonical.get("full_name") != f"{repository['owner']}/{repository['name']}":
        raise ValueError("provider repository identity mismatch")
    observation = request.get("lastObservation") or {}
    rid = observation.get("runId")
    if type(rid) is not int or rid <= 0:
        raise ValueError("selected request has no exact run identity; refresh Remote CI")
    raw = query(["api", prefix + f"/actions/runs/{rid}"])
    if (not re.fullmatch(r"[0-9a-f]{40}", str(request.get("requiredSha", "")))
            or not re.fullmatch(r"[0-9a-f]{40}", str(observation.get("headSha", "")))):
        raise ValueError("repair head association is missing or malformed")
    witness = {"runId": rid, "headSha": observation.get("headSha"), "branch": observation.get("branch"),
               "workflow": request.get("workflow"), "status": "completed", "conclusion": "failure"}
    # The existing verifier binds provider repository, URL, event, workflow and SHA.
    verified = attempts.provider_run(lambda _: raw, repository, witness)
    workflow = query(["api", prefix + f"/actions/workflows/{verified['workflow_id']}"])
    if (workflow.get("id") != verified["workflow_id"] or workflow.get("path") != verified["path"]
            or workflow.get("name") != verified["name"]):
        raise ValueError("provider workflow identity mismatch")
    if request.get("kind") == "feature":
        if verified["head_sha"] != request.get("requiredSha"):
            raise ValueError("repair feature head association changed")
    else:
        if verified["head_branch"] != request.get("targetRef", "").removeprefix("refs/heads/"):
            raise ValueError("repair branch association changed")
        if verified["head_sha"] != request["requiredSha"]:
            comparison = query(["api", prefix + f"/compare/{request['requiredSha']}...{verified['head_sha']}"])
            if not isinstance(comparison, dict) or comparison.get("status") not in ("ahead", "identical"):
                raise ValueError("repair base run does not cover the enrolled revision")
    jobs = attempts.jobs(query, repository, verified)
    # A rerun can begin while paginated jobs are being read. Never freeze an
    # older attempt as the current whole-run snapshot in that window.
    current = attempts.provider_run(query, repository, witness)
    if any(current[field] != verified[field] for field in ("run_attempt", "workflow_id", "path", "head_sha", "head_branch")):
        raise ValueError("run attempt changed during inspection; refresh the whole run")
    failed = [job for job in jobs if job["conclusion"] in ("failure", "timed_out", "action_required")]
    if len(failed) > 64:
        raise ValueError("whole-run failure inventory exceeds bounded 64-job presentation; no task allocated")
    if not failed:
        raise ValueError("no uniquely representable failed job; refresh or inspect unsupported workflow-startup failure")
    facts = {"workspace": str(workspace), "workspaceIdentity": identity(workspace),
             "originalTask": str(task), "originalIdentity": identity(task), "requestId": request_id,
             "repository": f"{repository['owner']}/{repository['name']}", "catalogRepo": catalog_repo,
             "baseBranch": base, "runId": rid, "attempt": verified["run_attempt"], "headSha": verified["head_sha"],
             "branch": verified["head_branch"], "workflowId": verified["workflow_id"], "workflowPath": verified["path"],
             "hitlGates": metadata.get("hitlGates") or {"qaManualSmoke": False, "reviewPr": False, "deployRelease": False},
             **{key: metadata.get(key, []) for key in ("allowedActions", "forbiddenActions", "stopConditions")}}
    failures = []
    for job in failed:
        if not isinstance(job["name"], str) or len(job["name"]) > 512:
            raise ValueError("repair snapshot exceeds bounded evidence limits")
        failures.append({"jobId": int(job["detailsUrl"].rsplit("/", 1)[1]), "name": job["name"],
                         "jobUrl": job["detailsUrl"], "conclusion": job["conclusion"]})
    failures.sort(key=lambda job: job["jobId"])
    selected = {**facts, "scope": "run-v1", "failures": failures}
    selection = json.dumps(selected, sort_keys=True)
    if len(selection) > 16000:
        raise ValueError("whole-run snapshot exceeds bounded evidence limits; no partial repair task")
    return {"runId": rid, "attempt": verified["run_attempt"], "headSha": verified["head_sha"],
            "scope": "run-v1", "failures": failures, "selection": selection}


def verify_selection(workspace, task_path, request_id, selection, *, query=None):
    if not isinstance(selection, str) or len(selection) > 16000:
        raise ValueError("invalid bounded repair selection")
    chosen = json.loads(selection)
    fresh = inspect_failure(workspace, task_path, request_id, query=query)
    facts = json.loads(fresh["selection"])
    if isinstance(chosen, dict) and chosen.get("scope") == "run-v1":
        # Provider ordering is not a semantic change; IDs remain distinct.
        chosen = {**chosen, "failures": sorted(chosen.get("failures", []), key=lambda job: job["jobId"])}
        if json.dumps(chosen, sort_keys=True) == json.dumps(facts, sort_keys=True):
            return facts
    raise ValueError("selected failure changed or is stale; refresh the whole run before creating a task")


def logical_key(facts):
    fields = ("workspace", "workspaceIdentity", "originalTask", "originalIdentity", "repository", "runId", "attempt")
    if "scope" not in facts:
        fields += ("jobId",)  # Historical job keys and consent are never reinterpreted.
    elif facts["scope"] == "run-v1":
        fields += ("scope",)
    else:
        raise ValueError("unsupported repair scope; retain original identity")
    return hashlib.sha256(json.dumps({key: facts[key] for key in fields}, sort_keys=True).encode()).hexdigest()


def store(path, record):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as handle:
        json.dump(record, handle, sort_keys=True)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(handle.name, path)
    fd = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def ordinary_publication(function):
    @wraps(function)
    def wrapped(*args, **kwargs):
        # This deterministic native producer is never an LLM guided creator,
        # even if a development launcher accidentally inherited a private origin.
        previous = os.environ.pop("PIVAN_TASK_CREATED_CHANNEL", None)
        try:
            return function(*args, **kwargs)
        finally:
            if previous is not None:
                os.environ["PIVAN_TASK_CREATED_CHANNEL"] = previous
    return wrapped


@ordinary_publication
def create_task(workspace, task_path, request_id, selection, action, *, query=None):
    if action not in ("create-only", "create-and-start"):
        raise ValueError("explicit repair creation intent required")
    publisher = module("rh-create-task-stub")
    # Same kernel exclusion as all canonical publication/native sync writers.
    with publisher.managed_creation_mutation():
        task, _, _ = target(workspace, task_path, request_id, reconciliation=True)
        if not isinstance(selection, str) or len(selection) > 16000:
            raise ValueError("invalid bounded repair selection")
        selected = json.loads(selection)
        if (selected.get("originalTask") != str(task) or selected.get("workspace") != str(workspace)
                or selected.get("originalIdentity") != identity(task) or selected.get("workspaceIdentity") != identity(workspace)):
            raise ValueError("repair directory identity changed")
        key = logical_key(selected)
        common = Path(publisher.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout.strip())
        directory = common / "pivan-remote-ci-repairs"
        directory.mkdir(mode=0o700, exist_ok=True)
        if directory.is_symlink() or not directory.is_dir():
            raise ValueError("repair request store redirected")
        path = directory / (key + ".json")
        if path.exists():
            record = read_json(path)
            if record.get("version") != 1 or record.get("key") != key or logical_key(record["facts"]) != key:
                raise ValueError("repair request record incompatible; retain for reconciliation")
            # Unknown allocation/publication can only observe its original attempt.
            if record.get("attemptPath") and record.get("result", {}).get("publication", {}).get("state") != "published":
                try:
                    recovered = publisher._reconcile_creation_attempt(Path(record["attemptPath"]))
                    record["result"] = recovered
                except (OSError, ValueError, RuntimeError) as exc:
                    record["reconciliationError"] = str(exc)[:1200]
                store(path, record)
            return outcome(record, replay=True)
        if selected.get("scope") != "run-v1":
            raise ValueError("legacy job selection can only reconcile its retained request; refresh the whole run")
        # Historical owners are not adopted, broadened or bypassed. Even an
        # uncertain allocation may own this attempt; return its exact identity.
        bindings = ("workspace", "workspaceIdentity", "originalTask", "originalIdentity", "repository", "runId", "attempt")
        for retained in directory.glob("*.json"):
            previous = read_json(retained)
            prior = previous.get("facts") or {}
            if all(prior.get(field) == selected.get(field) for field in bindings) and "scope" not in prior:
                if previous.get("version") != 1 or previous.get("key") != logical_key(prior):
                    raise ValueError("legacy repair record incompatible; retain for reconciliation")
                raise ValueError(f"legacy job repair overlaps this run: request {previous['key']}, task {previous.get('taskPath')}; inspect its retained owner, no run task allocated")
        facts = verify_selection(workspace, task_path, request_id, selection, query=query)
        record = {"version": 1, "key": key, "facts": facts, "start": {"state": "not-requested"},
                  "result": {}, "taskPath": None, "attemptPath": None}
        # Before allocation. Even a crash before bind is retained, never re-reserved.
        store(path, record)
        def bind(reservation, attempt_path):
            record["taskPath"] = reservation["task_dir"]
            record["attemptPath"] = str(attempt_path)
            store(path, record)
        try:
            packet = RepairPacket(facts, bind)
            result = publisher.publish_with_retries(task.parent, "remote-ci-repair-" + key[:12],
                f"Repair Remote CI run {facts['runId']} attempt {facts['attempt']}", 1, allow_pending=True, repair_packet=packet)
            record["result"] = result
            record["taskPath"] = result.get("task_dir") or record["taskPath"]
            if result.get("publication", {}).get("state") == "published" and action == "create-and-start":
                target(workspace, task_path, request_id)  # Current Stop/Pause still binds after publication.
                verifier = module("rh-task-ready")
                digest = verifier.verify(Path(record["taskPath"]), workspace)
                # Prepared intent is never re-exposed after return/restart. Only the
                # native normal-Start launch boundary can commit this exact binding.
                record["start"] = {"state": "prepared", "digest": digest,
                                   "message": "Create-and-start intent consumed; inspect exact task/session, never replay."}
                store(path, record)
                return {**outcome(record), "start": {"state": "authorized"}}
            store(path, record)
            return outcome(record)
        except Exception as exc:
            record["error"] = str(exc)[:1200]
            store(path, record)
            return outcome(record)


def begin_start(workspace, key, task_path, rpc_session_id, session_path):
    """Exact native launch commitment, called within ordinary startup ownership.

    A lost response/spawn leaves committed uncertainty. No restart enumeration,
    retry, second task, guided origin or permission from lifecycle/history exists.
    """
    if not re.fullmatch(r"[0-9a-f]{64}", key):
        raise ValueError("invalid repair Start identity")
    publisher = module("rh-create-task-stub")
    with publisher.managed_creation_mutation():
        common = Path(publisher.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout.strip())
        directory = common / "pivan-remote-ci-repairs"
        if directory.is_symlink():
            raise ValueError("repair Start store redirected")
        path = directory / (key + ".json")
        record = read_json(path)
        if (record.get("version") != 1 or record.get("key") != key or logical_key(record["facts"]) != key
                or record.get("taskPath") != task_path or record["result"].get("publication", {}).get("state") != "published"
                or record["start"].get("state") != "prepared"):
            raise ValueError("repair Start is unbound or already consumed; inspect exact session, never replay")
        try:
            if (identity(workspace) != record["facts"]["workspaceIdentity"]
                    or identity(Path(record["facts"]["originalTask"])) != record["facts"]["originalIdentity"]):
                raise ValueError("repair original/workspace directory replaced before Start")
            target(workspace, record["facts"]["originalTask"], record["facts"]["requestId"])
            task = Path(task_path)
            verifier = module("rh-task-ready")
            if verifier.verify(task, workspace) != record["start"]["digest"]:
                raise ValueError("repair published directory replaced before Start")
            config = read_json(task / "kanban.json")
            controls = config.get("scheduler") or {}
            if (controls.get("stopRequested") or controls.get("pauseRequested")
                    or controls.get("piSession") != rpc_session_id or controls.get("piSessionPath") != session_path
                    or not controls.get("runId") or rpc_session_id != "kanban-task-" + controls["runId"]):
                raise ValueError("repair Start controls or normal scheduler/session linkage changed")
            record["start"] = {"state": "uncertain", "rpcSessionId": rpc_session_id, "sessionPath": session_path,
                               "message": "Native normal Start committed once; inspect scheduler/session for confirmation."}
            store(path, record)  # Fsync before native spawn, never replay after uncertainty.
            return {"status": "committed", "taskPath": task_path, "rpcSessionId": rpc_session_id, "sessionPath": session_path}
        except (OSError, ValueError, RuntimeError) as exc:
            # Refused preconditions consume this exact intent, not another Start route.
            if record["start"].get("state") == "prepared":
                record["start"] = {"state": "refused", "message": str(exc)[:1200]}
                store(path, record)
            raise


def outcome(record, replay=False):
    result = record.get("result") or {}
    next_action = "Inspect the retained exact task/publication/session; Resume a recorded worker, never recreate or blindly retry."
    if result.get("publication", {}).get("state") == "published" and record["start"]["state"] == "not-requested":
        next_action = "Task created without a worker. Use its normal Kanban Start when implementation is intended."
    return {"key": record["key"], "taskPath": record.get("taskPath"), "taskId": result.get("task_id"),
            "publication": result.get("publication") or {"state": "uncertain", "owner": "creator", "failure": record.get("error")},
            "start": ({"state": "uncertain", "message": record["start"].get("message")} if record["start"]["state"] == "prepared" else record["start"]), "replayed": replay,
            "nextAction": next_action}
