import json
from pathlib import Path

import pytest
from remote_ci_repair_fixture import create, incident as incident, inspect, provider, repair as repair
from test_rh_create_task_stub import git

def test_verified_selection_and_stale_attempt_refusal(repair, incident):
    ws, task, _ = incident
    snapshot = inspect(repair, ws, task)
    assert snapshot["failures"][0]["jobId"] == 700
    facts = json.loads(snapshot["selection"])
    assert repair.verify_protected(ws, facts, query=provider)["attempt"] == 2
    def rerun(args):
        value = provider(args)
        if "/actions/runs/100" in args[1] and "/jobs?" not in args[1]: value["run_attempt"] = 3
        return value
    with pytest.raises(ValueError, match="changed|stale"):
        repair.verify_protected(ws, facts, query=rerun)


@pytest.mark.parametrize("change", ["success", "unavailable", "duplicate", "foreign"])
def test_unverified_failure_never_allocates(repair, incident, change):
    ws, task, _ = incident
    def query(args):
        value = provider(args)
        if change == "unavailable": raise RuntimeError("provider unavailable")
        if "/jobs?" in args[1]:
            if change == "success": value["jobs"][0]["conclusion"] = "success"
            if change == "duplicate":
                value["jobs"].append(dict(value["jobs"][0])); value["total_count"] = 2
            if change == "foreign": value["jobs"][0]["run_id"] = 101
        return value
    with pytest.raises((ValueError, RuntimeError)):
        inspect(repair, ws, task, query)
    assert len(list(task.parent.glob("T*"))) == 1


def test_complete_publication_coalesces_across_epic_choice_and_preserves_original(repair, incident):
    ws, task, _ = incident
    before = {p.name: p.read_bytes() for p in task.iterdir()}
    selected = inspect(repair, ws, task)["selection"]
    first = create(repair, ws, task, selected)
    again = repair.create_protected(ws, str(ws / "epics/E8888-other"), selected, "create-and-start", query=provider)
    assert first["publication"]["state"] == "published", first
    assert first["taskPath"] == again["taskPath"] and again["start"]["state"] == "not-requested"
    created = Path(first["taskPath"])
    checklist = (created / "checklist.md").read_text()
    assert "## Status: 🟡 Not started" in checklist and "**Task creation state:** finalized" in checklist
    spec = (created / "tech-spec.md").read_text()
    assert "Diagnosis: unknown" in spec and "Focused repair and final validation" in spec
    assert "PR publication while hosted CI is pending" in spec and "exact current PR head before merge" in spec
    assert "Repository CI owns applicability/N/A" in spec and "old/new scope, reason, authority/source basis and failed-run disposition" in spec
    config = json.loads((created / "kanban.json").read_text())
    assert config["scheduler"] is None and config["ownerSession"] is None
    assert config["repositories"][0]["name"] == "source"
    assert {p.name: p.read_bytes() for p in task.iterdir()} == before
    assert len(list(task.parent.glob("T*"))) == 2 and git(ws, "status", "--porcelain").stdout == ""
    assert '"originalTask"' not in spec


def test_create_and_start_consumed_before_return_never_replayed(repair, incident):
    ws, task, _ = incident
    selected = inspect(repair, ws, task)["selection"]
    first = create(repair, ws, task, selected, "create-and-start")
    again = create(repair, ws, task, selected, "create-and-start")
    assert first["start"]["state"] == "authorized", first
    assert again["start"]["state"] == "uncertain" and again["taskPath"] == first["taskPath"]
    assert not (Path(first["taskPath"]) / ".lock").exists()


def retained_record(repair, ws):
    paths = list((ws / ".git/pivan-remote-ci-repairs").glob("*.json"))
    assert len(paths) == 1
    return paths[0], json.loads(paths[0].read_text())


def test_new_record_key_ignores_device_and_legacy_device_keyed_owner_is_found(repair, incident):
    ws, task, _ = incident
    selected = inspect(repair, ws, task)["selection"]
    first = create(repair, ws, task, selected)
    path, record = retained_record(repair, ws)
    facts = record["facts"]
    assert record["key"] == repair.durable_key(facts)
    facts["workspaceIdentity"] = [facts["workspaceIdentity"][0] + 5, facts["workspaceIdentity"][1]]
    legacy_key = repair.logical_key(facts)
    assert legacy_key != record["key"]
    record["key"] = legacy_key
    path.unlink()
    (path.parent / (legacy_key + ".json")).write_text(json.dumps(record, sort_keys=True))
    again = create(repair, ws, task, selected, "create-only")
    assert again["replayed"] and again["taskPath"] == first["taskPath"]
    assert len(list(task.parent.glob("T*"))) == 2
    assert [p.name for p in path.parent.glob("*.json")] == [legacy_key + ".json"]


def test_replaced_workspace_inode_or_conflicting_legacy_records_refuse(repair, incident):
    ws, task, _ = incident
    selected = json.loads(inspect(repair, ws, task)["selection"])
    selected["workspaceIdentity"][1] += 1
    with pytest.raises(ValueError, match="selected workspace directory changed"):
        create(repair, ws, task, json.dumps(selected))
    selected["workspaceIdentity"][1] -= 1
    create(repair, ws, task, json.dumps(selected))
    path, record = retained_record(repair, ws)
    path.unlink()
    for shift in (3, 4):
        record["facts"]["workspaceIdentity"][0] = shift
        record["key"] = repair.logical_key(record["facts"])
        (path.parent / (record["key"] + ".json")).write_text(json.dumps(record))
    with pytest.raises(ValueError, match="conflicting retained repair records"):
        create(repair, ws, task, json.dumps(selected))
