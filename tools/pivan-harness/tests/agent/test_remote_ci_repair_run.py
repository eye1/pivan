import json
from pathlib import Path

import pytest
from remote_ci_repair_fixture import repair as repair, incident as incident, inspect, provider, create


def multiple(args):
    value = provider(args)
    if "/jobs?" in args[1]:
        template = value["jobs"][0]
        value = {"total_count": 5, "jobs": [
            {**template, "id": number, "name": name, "conclusion": conclusion,
             "html_url": f"https://github.com/example/source/actions/runs/100/job/{number}"}
            for number, name, conclusion in ((702, "tests", "timed_out"), (700, "tests", "failure"),
                (703, "Required CI", "failure"), (704, "build", "success"), (705, "optional", "skipped"))]}
    return value


def test_complete_normalized_snapshot_order_independent_identity(repair, incident):
    ws, task, _ = incident
    snapshot = inspect(repair, ws, task, multiple)
    facts = json.loads(snapshot["selection"])
    assert facts["scope"] == "protected-run-v2"
    assert [item["jobId"] for item in facts["failures"]] == [700, 702, 703]
    assert snapshot["failures"] == facts["failures"] and facts["failures"][1]["conclusion"] == "timed_out"
    def reversed_jobs(args):
        value = multiple(args)
        if "/jobs?" in args[1]: value["jobs"].reverse()
        return value
    assert inspect(repair, ws, task, reversed_jobs) == snapshot
    assert repair.verify_protected(ws, facts, query=reversed_jobs) == {key: value for key, value in facts.items() if key != "_destinations"}
    legacy = {**facts, "originalTask": str(task), "originalIdentity": repair.protected.identity(task), "jobId": 700}
    del legacy["scope"]
    assert repair.logical_key(legacy) != repair.logical_key(facts)


@pytest.mark.parametrize("change", ["removed", "added", "renamed", "conclusion"])
def test_any_failure_inventory_change_refuses_before_allocation(repair, incident, change):
    ws, task, _ = incident
    selected = inspect(repair, ws, task, multiple)["selection"]
    changed_inventory = []
    def changed(args):
        value = multiple(args)
        if "/jobs?" in args[1]:
            if change == "removed": value["jobs"][0]["conclusion"] = "success"
            if change == "added": value["jobs"][3]["conclusion"] = "action_required"
            if change == "renamed": value["jobs"][0]["name"] = "new label"
            if change == "conclusion": value["jobs"][0]["conclusion"] = "failure"
            changed_inventory.append(value)
        return value
    with pytest.raises(ValueError):
        create(repair, ws, task, selected, query=changed)
    assert changed_inventory
    assert list(task.parent.glob("T*")) == [task]


def test_one_complete_packet_and_reordered_replay_without_start(repair, incident):
    ws, task, _ = incident
    selection = inspect(repair, ws, task, multiple)["selection"]
    result = create(repair, ws, task, selection, query=multiple)
    assert result["publication"]["state"] == "published", result
    for name in ("plan.md", "tech-spec.md", "trace.md"):
        content = (Path(result["taskPath"]) / name).read_text()
        assert all(f'"jobId": {number}' in content for number in (700, 702, 703))
    assert "each originally failed job" in (Path(result["taskPath"]) / "tech-spec.md").read_text()
    facts = json.loads(selection)
    facts["failures"].reverse()
    replay = create(repair, ws, task, json.dumps(facts), "create-and-start", query=multiple)
    assert replay["key"] == result["key"] and replay["start"]["state"] == "not-requested" and replay["replayed"]
    assert len(list(task.parent.glob("T*"))) == 2
    facts["failures"][0]["name"] = "changed after publication"
    path = Path(result["taskPath"]) / "tech-spec.md"
    before = path.read_bytes()
    with pytest.raises(ValueError):
        create(repair, ws, task, json.dumps(facts), query=multiple)
    assert path.read_bytes() == before
    assert len(list(task.parent.glob("T*"))) == 2


@pytest.mark.parametrize("scope", [None, "run-v1", "unknown"])
def test_legacy_cross_original_owner_refuses_without_rewrite_or_new_effect(repair, incident, scope):
    ws, task, _ = incident
    selection = inspect(repair, ws, task, multiple)["selection"]
    facts = json.loads(selection)
    legacy = {**facts, "originalTask": str(ws / "epics/E8888-elsewhere/T0001-other"), "originalIdentity": [99, 88], "jobId": 700}
    if scope is None: del legacy["scope"]
    else: legacy["scope"] = scope
    key = "c" * 64 if scope == "unknown" else repair.logical_key(legacy)
    directory = ws / ".git/pivan-remote-ci-repairs"
    directory.mkdir()
    path = directory / (key + ".json")
    record = {"version": 1, "key": key, "facts": legacy, "taskPath": "/retained/legacy", "attemptPath": None,
              "result": {"publication": {"state": "published"}}, "start": {"state": "not-requested"}}
    path.write_text(json.dumps(record)); before = path.read_bytes()
    with pytest.raises(ValueError):
        create(repair, ws, task, selection, query=multiple)
    assert path.read_bytes() == before and len(list(task.parent.glob("T*"))) == 1
    with pytest.raises(AttributeError):
        repair.create_task(ws, str(task), "old", json.dumps(legacy), "create-and-start")
    with pytest.raises(ValueError, match="retired"):
        repair.create_protected(ws, str(task.parent), json.dumps(legacy), "create-and-start", query=multiple)
    if scope != "unknown":
        with pytest.raises(ValueError, match="retired"):
            repair.begin_start(ws, key, "/retained/legacy", "rpc", "/retained/session", query=multiple)
    assert path.read_bytes() == before
    assert list(task.parent.glob("T*")) == [task]


@pytest.mark.parametrize("count,name", [(65, "tests"), (40, "x" * 512), (1, "x" * 513)])
def test_inventory_limits_refuse_without_partial_snapshot(repair, incident, count, name):
    ws, task, _ = incident
    def oversized(args):
        value = provider(args)
        if "/jobs?" in args[1]:
            template = value["jobs"][0]
            value = {"total_count": count, "jobs": [{**template, "id": 700 + n, "name": name,
                "html_url": f"https://github.com/example/source/actions/runs/100/job/{700+n}"} for n in range(count)]}
        return value
    with pytest.raises(ValueError, match="bound|limit"):
        inspect(repair, ws, task, oversized)


def test_complete_paginated_jobs_and_final_attempt_race(repair, incident):
    ws, task, _ = incident
    pages = []
    def paginated(args):
        value = provider(args)
        if "/jobs?" in args[1]:
            last = "&page=2" in args[1]; pages.append(2 if last else 1)
            template = value["jobs"][0]
            value = {"total_count": 101, "jobs": [{**template, "id": 700 + n,
                "conclusion": "action_required" if n == 100 else "success",
                "html_url": f"https://github.com/example/source/actions/runs/100/job/{700+n}"}
                for n in (range(100, 101) if last else range(100))]}
        return value
    assert inspect(repair, ws, task, paginated)["failures"][0]["jobId"] == 800
    assert pages == [1, 2]
    reads = []
    def racing(args):
        value = provider(args)
        if args[1].endswith("/actions/runs/100"):
            reads.append(args)
            if len(reads) == 2: value["run_attempt"] = 3
        return value
    with pytest.raises(ValueError):
        inspect(repair, ws, task, racing)
    assert len(reads) == 2


def test_strict_types_and_higher_attempt_never_bypass_existing_owner(repair, incident):
    ws, task, _ = incident
    facts = json.loads(inspect(repair, ws, task)["selection"])
    with pytest.raises(ValueError):
        repair.verify_protected(ws, {**facts, "attempt": 2.0}, query=provider)
    first = create(repair, ws, task, json.dumps(facts))
    facts["attempt"] = 3
    with pytest.raises(ValueError, match="overlap.*" + first["key"]):
        create(repair, ws, task, json.dumps(facts))
    assert len(list(task.parent.glob("T*"))) == 2
