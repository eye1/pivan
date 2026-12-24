from __future__ import annotations

from functools import wraps
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import tempfile

import remote_ci_observation as observation
from remote_ci_repair_packet import RepairPacket
from remote_ci_repair_rules import is_declined, is_retryable_refusal
import remote_ci_protected_repair as protected
from task_ready import verify as verify_target
from task_stub_files import runtime_root
from task_stub_publication import TaskStubPublication

def read_json(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd) as handle:
        info = os.fstat(handle.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > 131072:
            raise ValueError("repair evidence exceeds regular-file bounds")
        return json.load(handle)


def query_provider():
    from remote_ci_details import Budget
    budget = Budget()
    budget.begin_task()
    return lambda args: observation._run_gh_json(args, budget.timeout())


def repair_epics(workspace, repository, base):
    return protected.epics(workspace, repository, base)


def bind_repair_epic(workspace, epic_path, repository, base):
    return protected.bind_epic(workspace, epic_path, repository, base)


def inspect_protected(workspace, locator, *, query=None):
    facts = protected.inspect(workspace, locator, query=query or query_provider())
    epics, destinations, diagnostics = repair_epics(workspace, facts["repository"], facts["branch"])
    selection = json.dumps({**facts, "_destinations": destinations}, sort_keys=True)
    if len(selection) > 16000:
        raise ValueError("protected run/routing snapshot exceeds bounded limits; no partial selection")
    return {"runId": facts["runId"], "attempt": facts["attempt"], "headSha": facts["headSha"],
            "scope": protected.SCOPE, "failures": facts["failures"], "selection": selection,
            **({"runFailure": facts["runFailure"]} if "runFailure" in facts else {}),
            "epics": epics, "availableEpics": epics, "destinationDiagnostics": diagnostics}


def verify_protected(workspace, facts, *, query=None):
    facts = {key: value for key, value in facts.items() if key != "_destinations"}
    locator = {key: facts[key] for key in protected.FIELDS}
    fresh = protected.inspect(workspace, json.dumps(locator), query=query or query_provider())
    chosen = {**facts, "failures": sorted(facts["failures"], key=lambda job: job["jobId"])}
    if json.dumps(without_device(chosen), sort_keys=True) != json.dumps(without_device(fresh), sort_keys=True):
        raise ValueError("selected protected failure changed or is stale; refresh the complete run")
    return fresh


def logical_key(facts):
    if facts.get("scope") == protected.SCOPE:
        fields = ("workspace", "workspaceIdentity", "repository", "repositoryId", "runId", "attempt", "scope")
    else:
        fields = ("workspace", "workspaceIdentity", "originalTask", "originalIdentity", "repository", "runId", "attempt")
        if "scope" not in facts:
            fields += ("jobId",)
        elif facts["scope"] == "run-v1":
            fields += ("scope",)
        else:
            raise ValueError("unsupported repair scope; retain original identity")
    return hashlib.sha256(json.dumps({key: facts[key] for key in fields}, sort_keys=True).encode()).hexdigest()


def without_device(facts):
    identity = facts.get("workspaceIdentity")
    if isinstance(identity, list) and len(identity) == 2:
        facts = {**facts, "workspaceIdentity": identity[1:]}
    return facts


def durable_key(facts):
    return logical_key(without_device(facts))


def valid_key(record):
    facts = record.get("facts")
    return (isinstance(facts, dict) and record.get("version") == 1
            and record.get("key") in (logical_key(facts), durable_key(facts)))


def find_record(directory, key):
    path = directory / (key + ".json")
    if path.exists():
        return path
    matches = []
    for existing in sorted(directory.glob("*.json"))[:10001]:
        prior = read_json(existing)
        if valid_key(prior) and existing.stem == prior["key"] and durable_key(prior["facts"]) == key:
            matches.append(existing)
    if len(matches) > 1:
        raise ValueError("conflicting retained repair records share one durable identity; reconcile exact requests")
    return matches[0] if matches else path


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
        previous = os.environ.pop("PIVAN_TASK_CREATED_CHANNEL", None)
        try:
            return function(*args, **kwargs)
        finally:
            if previous is not None:
                os.environ["PIVAN_TASK_CREATED_CHANNEL"] = previous
    return wrapped


def record_directory(publisher):
    common = Path(publisher.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout.strip())
    directory = common / "pivan-remote-ci-repairs"
    directory.mkdir(mode=0o700, exist_ok=True)
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError("repair request store redirected")
    return directory


@ordinary_publication
def create_protected(workspace, epic_path, selection, action, *, query=None):
    if action not in ("create-only", "create-and-start"):
        raise ValueError("explicit protected repair creation intent required")
    if not isinstance(selection, str) or len(selection) > 16000:
        raise ValueError("invalid bounded protected repair selection")
    chosen = json.loads(selection)
    destinations = chosen.pop("_destinations", None)
    if chosen.get("scope") != protected.SCOPE:
        raise ValueError("legacy task-bound/feature repair creation is retired")
    key = durable_key(chosen)
    publisher = TaskStubPublication(workspace, runtime_root())
    with publisher.managed_creation_mutation():
        if chosen.get("workspace") != str(workspace) or chosen.get("workspaceIdentity") is None \
                or chosen["workspaceIdentity"][1:] != protected.identity(workspace)[1:]:
            raise ValueError("selected workspace directory changed")
        directory = record_directory(publisher)
        path = find_record(directory, key)
        record = None
        existing = read_json(path) if path.exists() else None
        if existing is not None and (not valid_key(existing) or path.stem != existing["key"]):
            raise ValueError("repair record incompatible; retain exact request for reconciliation")
        if existing is not None and not is_declined(existing):
            record = existing
            normalized = {**chosen, "failures": sorted(chosen["failures"], key=lambda job: job["jobId"])}
            if without_device(normalized) != without_device(record["facts"]):
                raise ValueError("same repair identity has changed immutable failure inventory; retain existing owner")
            if not is_retryable_refusal(record):
                if record.get("attemptPath") and record.get("result", {}).get("publication", {}).get("state") != "published":
                    try:
                        record["result"] = publisher.reconcile_creation_attempt_under_lock(Path(record["attemptPath"]))
                    except (OSError, ValueError, RuntimeError) as exc:
                        record["reconciliationError"] = str(exc)[:1200]
                    store(path, record)
                return outcome(record, replay=True)
        retained = sorted(directory.glob("*.json"))
        if len(retained) > 10000:
            raise ValueError("repair owner inventory exceeds bound; no allocation")
        for existing in retained:
            if existing == path:
                continue
            prior = read_json(existing)
            facts = prior.get("facts")
            if not valid_key(prior) or existing.stem != prior["key"]:
                raise ValueError("retained repair record incompatible; overlap cannot be excluded")
            if is_retryable_refusal(prior) or is_declined(prior):
                continue
            if (facts.get("workspace") == str(workspace) and facts.get("repository") == chosen["repository"]
                    and facts.get("runId") == chosen["runId"]):
                raise ValueError(f"retained repair owner overlaps this run/attempt: request {prior['key']}, task {prior.get('taskPath')}; reconcile known owner, no new allocation")
        facts = verify_protected(workspace, chosen, query=query)
        destination = bind_repair_epic(workspace, epic_path, facts["repository"], facts["branch"])
        if destination["hostedCi"] is False and destination["baseBranch"] == facts["branch"]:
            raise ValueError("protected failed run contradicts saved CI=no; setup owner must reconcile before allocation")
        expected = destinations.get(epic_path) if isinstance(destinations, dict) else None
        if expected != destination:
            raise ValueError("chosen epic/catalog changed since inspection; refresh before allocation")
        history = {}
        record_facts = facts
        if record is not None:
            if record["key"] != key:
                key = record["key"]
                record_facts = {**facts, "workspaceIdentity": record["facts"]["workspaceIdentity"]}
            errors = [entry["error"] for entry in record.get("refusals", [])[-4:]]
            history = {"refusals": [{"error": error[:1200]} for error in [*errors, record["error"]]]}
        record = {"version": 1, "key": key, "facts": record_facts, "destination": destination,
                  "start": {"state": "not-requested"}, "result": {}, "taskPath": None, "attemptPath": None,
                  **history}
        store(path, record)
        def bind(reservation, attempt_path):
            record["taskPath"] = reservation["task_dir"]
            record["attemptPath"] = str(attempt_path)
            store(path, record)
        try:
            packet_facts = {**facts, **destination}
            packet = RepairPacket(packet_facts, bind)
            result = publisher.publish_with_retries(Path(destination["epicPath"]), "remote-ci-repair-" + key[:12],
                f"Repair Remote CI run {facts['runId']} attempt {facts['attempt']}", 1,
                classification={"workType": "fix", "area": "ci"}, allow_pending=True, repair_packet=packet)
            record["result"] = result
            record["taskPath"] = result.get("task_dir") or record["taskPath"]
            if result.get("publication", {}).get("state") == "published" and action == "create-and-start":
                verify_protected(workspace, facts, query=query)
                if bind_repair_epic(workspace, epic_path, facts["repository"], facts["branch"]) != destination:
                    raise ValueError("selected epic/catalog changed after publication; task retained without Start")
                digest = verify_target(Path(record["taskPath"]), workspace)
                record["start"] = {"state": "prepared", "digest": digest,
                                   "message": "Live create-and-start intent consumed; inspect exact task/session, never replay."}
                store(path, record)
                return {**outcome(record), "start": {"state": "authorized"}}
            store(path, record)
            return outcome(record)
        except Exception as exc:
            record["error"] = str(exc)[:1200]
            record["start"] = {"state": "refused", "message": str(exc)[:1200]}
            store(path, record)
            return outcome(record)


def begin_start(workspace, key, task_path, rpc_session_id, session_path, *, query=None):
    if not re.fullmatch(r"[0-9a-f]{64}", key):
        raise ValueError("invalid repair Start identity")
    publisher = TaskStubPublication(workspace, runtime_root())
    with publisher.managed_creation_mutation():
        path = record_directory(publisher) / (key + ".json")
        record = read_json(path)
        if (not valid_key(record) or record.get("key") != key
                or record["facts"].get("scope") != protected.SCOPE):
            raise ValueError("legacy task-bound/feature repair Start is retired; retain issued effects for reconciliation")
        if (record.get("taskPath") != task_path or record["result"].get("publication", {}).get("state") != "published"
                or record["start"].get("state") != "prepared"):
            raise ValueError("repair Start unbound/already consumed; inspect exact session, never replay")
        try:
            verify_protected(workspace, record["facts"], query=query)
            destination = record["destination"]
            if bind_repair_epic(workspace, destination["epicPath"], record["facts"]["repository"], record["facts"]["branch"]) != destination:
                raise ValueError("chosen epic/catalog directory changed before Start")
            task = Path(task_path)
            if (task.parent != Path(destination["epicPath"]) or task.resolve(strict=True) != task
                    or verify_target(task, workspace) != record["start"]["digest"]):
                raise ValueError("repair published target directory changed before Start")
            config = read_json(task / "kanban.json")
            controls = config.get("scheduler") or {}
            if (controls.get("stopRequested") or controls.get("pauseRequested")
                    or controls.get("piSession") != rpc_session_id or controls.get("piSessionPath") != session_path
                    or not controls.get("runId") or rpc_session_id != "kanban-task-" + controls["runId"]):
                raise ValueError("repair Start controls or normal scheduler/session linkage changed")
            record["start"] = {"state": "uncertain", "rpcSessionId": rpc_session_id, "sessionPath": session_path,
                               "message": "Native normal Start committed once; inspect scheduler/session for confirmation."}
            store(path, record)
            return {"status": "committed", "taskPath": task_path, "rpcSessionId": rpc_session_id, "sessionPath": session_path}
        except (OSError, ValueError, RuntimeError) as exc:
            record["start"] = {"state": "refused", "message": str(exc)[:1200]}
            store(path, record)
            raise


def outcome(record, replay=False):
    result = record.get("result") or {}
    next_action = "Inspect the retained exact task/publication/session; Resume a recorded worker, never recreate or blindly retry."
    retryable = is_retryable_refusal(record)
    if retryable:
        next_action = "Nothing was created. Click Repair again once the cause is resolved."
    elif result.get("publication", {}).get("state") == "published" and record["start"]["state"] == "not-requested":
        next_action = "Task created without a worker. Use its normal Kanban Start when implementation is intended."
    return {"key": record["key"], "taskPath": record.get("taskPath"), "taskId": result.get("task_id"),
            "publication": result.get("publication") or {"state": "uncertain", "owner": "creator", "failure": record.get("error")},
            "start": ({"state": "uncertain", "message": record["start"].get("message")}
                      if record["start"]["state"] == "prepared" else record["start"]),
            "replayed": replay, "nextAction": next_action, **({"retryable": True} if retryable else {})}
