from functools import partial
import json
from pathlib import Path

import pytest
from remote_ci_repair_fixture import create, incident as incident, inspect, locator, provider, repair as repair
from harness_kit import git
from remote_ci_repair_rules import repair_slug
from task_stub_rules import validate_slug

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
    again = repair.create_protected(ws, str(ws / "epics/E8888-other"), selected, query=provider)
    assert first["publication"]["state"] == "published", first
    assert again["replayed"] and first["taskPath"] == again["taskPath"]
    assert again["start"]["state"] == "not-requested"
    created = Path(first["taskPath"])
    assert created.name == f"{first['taskId']}-repair-ci-100"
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


def test_same_workflow_runs_with_matching_trailing_digits_publish_distinct_slugs(repair, incident):
    ws, task, _ = incident
    for run_id in (1_000_100, 2_000_100):
        query = partial(provider, run_id=run_id)
        selection = repair.inspect_protected(ws, locator(run_id=run_id), query=query)["selection"]
        receipt = create(repair, ws, task, selection, query)
        assert receipt["publication"]["state"] == "published", receipt
        assert Path(receipt["taskPath"]).name == f"{receipt['taskId']}-repair-ci-{run_id}"
    assert len(list(task.parent.glob("T*"))) == 3


@pytest.mark.parametrize(("name", "prefix"), [
    ("Nightly macOS / Validation", "repair-nightly-macos-validation-"),
    ("⚙ / ⚡", "repair-workflow-"),
    ("Very Long " + "Name " * 40, "repair-very-long-"),
])
def test_readable_repair_slug_fits_publication_rules(name, prefix):
    run_id = 12_345_678_901
    slug = repair_slug(name, run_id)
    assert slug.startswith(prefix) and slug.endswith(f"-{run_id}")
    assert validate_slug(slug) == slug and len(slug) <= 48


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
    again = create(repair, ws, task, selected)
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
