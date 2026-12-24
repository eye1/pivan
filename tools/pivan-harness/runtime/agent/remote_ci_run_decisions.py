"""Facts about failed protected runs for duty and the Remote CI report, and the decline decision."""
from __future__ import annotations

import json
from pathlib import Path
import re

import remote_ci_protected_repair as protected
import remote_ci_repair_tasks as repair
from remote_ci_repair_rules import decline_reason, is_declined, is_retryable_refusal, provider_slug
from repo_catalog_rules import parse as parse_catalog
from task_stub_files import runtime_root
from task_stub_publication import TaskStubPublication

RECORD_BOUND = 10000


def require(condition, message):
    if not condition:
        raise ValueError(message)


def records(directory):
    if not directory.is_dir():
        return []
    paths = sorted(directory.glob("*.json"))
    require(len(paths) <= RECORD_BOUND, "repair owner inventory exceeds bound")
    found = []
    for path in paths:
        record = repair.read_json(path)
        require(repair.valid_key(record) and path.stem == record["key"],
                "retained repair record incompatible; owners cannot be established")
        found.append(record)
    return found


def about(record, workspace, run):
    facts = record["facts"]
    return (facts.get("workspace") == str(workspace) and facts.get("runId") == run["runId"]
            and str(facts.get("repository", "")).lower() == run["repository"].lower())


def owns_run(record):
    return not (is_declined(record) or is_retryable_refusal(record))


def listed_repositories(workspace, epic):
    require(re.fullmatch(r"E[0-9]{4}", epic), "invalid epic identity")
    folders = [path for path in (workspace / "epics").glob(epic + "-*") if path.is_dir()]
    require(len(folders) == 1, f"{epic} has no single epic folder")
    catalog = folders[0] / "repos.json"
    if not catalog.exists():
        return []
    rows = parse_catalog(protected.text(catalog))["repositories"]
    return sorted({slug for row in rows if (slug := provider_slug(row["remote"]))})


def task_started(path):
    """A repair task has started once its checklist or board card says so."""
    try:
        checklist = (path / "checklist.md").read_text()
    except OSError:
        return False
    status = re.search(r"^## Status: (.+)$", checklist, re.M)
    if status and status.group(1).strip() != "🟡 Not started":
        return True
    try:
        board = repair.read_json(path / "kanban.json")
    except (OSError, ValueError):
        return False
    return bool(board.get("implementationStartedAt"))


def repair_owner(record):
    """`open` marks a task created without a start that nobody has started since."""
    state = record["start"].get("state")
    path = Path(record["taskPath"]) if record.get("taskPath") else None
    return {"taskPath": str(path) if path and (path / "checklist.md").is_file() else None,
            "open": state == "not-requested" and not (path and task_started(path))}


def run_facts(workspace, raw):
    query = json.loads(raw)
    epics = {}
    for epic in query["epics"]:
        try:
            epics[epic] = {"repositories": listed_repositories(workspace, epic)}
        except (OSError, ValueError, RuntimeError, UnicodeError) as error:
            epics[epic] = {"error": str(error)[:300]}
    publisher = TaskStubPublication(workspace, runtime_root())
    common = publisher.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout.strip()
    retained = records(Path(common) / "pivan-remote-ci-repairs") if query["runs"] else []
    runs = []
    for run in query["runs"]:
        mine = [record for record in retained if about(record, workspace, run)]
        owners = [repair_owner(record) for record in mine if owns_run(record)]
        declined = [record["start"]["message"] for record in mine
                    if is_declined(record) and record["facts"]["attempt"] == run["attempt"]]
        owner = next((row for row in owners if not row["open"]), owners[0] if owners else None)
        runs.append({"repository": run["repository"], "runId": run["runId"], "attempt": run["attempt"],
                     "repair": owner, "declined": None if owners or not declined else declined[0]})
    return {"epics": epics, "runs": runs}


def decline(workspace, raw):
    decision = json.loads(raw)
    reason = decline_reason(decision["reason"])
    require(all(type(decision[key]) is int and decision[key] > 0 for key in ("repositoryId", "runId", "attempt"))
            and isinstance(decision["repository"], str) and decision["repository"],
            "positive protected run identities required")
    facts = {"scope": protected.SCOPE, "workspace": str(workspace), "workspaceIdentity": protected.identity(workspace),
             **{key: decision[key] for key in ("repository", "repositoryId", "runId", "attempt")}}
    publisher = TaskStubPublication(workspace, runtime_root())
    # The creation lock of Repair: a decline and a repair task cannot both be recorded.
    with publisher.managed_creation_mutation():
        directory = repair.record_directory(publisher)
        for record in records(directory):
            require(not (about(record, workspace, decision) and owns_run(record)),
                    f"A repair task already exists for run {decision['runId']}: {record.get('taskPath')}")
        key = repair.durable_key(facts)
        repair.store(repair.find_record(directory, key), {
            "version": 1, "key": key, "facts": facts, "destination": None,
            "start": {"state": "declined", "message": reason},
            "result": {}, "taskPath": None, "attemptPath": None})
    return {"status": "declined", "runId": decision["runId"], "attempt": decision["attempt"], "reason": reason}
