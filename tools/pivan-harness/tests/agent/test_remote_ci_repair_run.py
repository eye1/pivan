"""Whole-run inventory, fresh evidence, stable identity and legacy isolation."""
import json
from pathlib import Path
from unittest import mock

import pytest
from test_remote_ci_repair_tasks import repair, incident, inspect, provider  # noqa: F401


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


def test_complete_normalized_snapshot_and_order_independent_identity(repair, incident):
    ws, task, _ = incident
    snapshot = inspect(repair, ws, task, multiple)
    facts = json.loads(snapshot["selection"])
    assert facts["scope"] == "run-v1"
    assert [item["jobId"] for item in facts["failures"]] == [700, 702, 703]
    assert snapshot["failures"] == facts["failures"]
    assert facts["failures"][1]["conclusion"] == "timed_out"
    assert all(item["jobUrl"].endswith(str(item["jobId"])) for item in facts["failures"])
    def reversed_jobs(args):
        value = multiple(args)
        if "/jobs?" in args[1]:
            value["jobs"].reverse()
        return value
    reordered = inspect(repair, ws, task, reversed_jobs)
    assert reordered == snapshot
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")):
        assert repair.verify_selection(ws, str(task), "incident", snapshot["selection"], query=reversed_jobs) == facts
    legacy = {**facts, "jobId": 700}
    del legacy["scope"]
    assert repair.logical_key(legacy) != repair.logical_key(facts)


@pytest.mark.parametrize("change", ["removed", "added", "renamed", "conclusion"])
def test_any_failure_inventory_change_refuses_before_allocation(repair, incident, monkeypatch, change):
    ws, task, _ = incident
    monkeypatch.chdir(ws)
    selected = inspect(repair, ws, task, multiple)["selection"]
    def changed(args):
        value = multiple(args)
        if "/jobs?" in args[1]:
            if change == "removed": value["jobs"][0]["conclusion"] = "success"
            if change == "added": value["jobs"][3]["conclusion"] = "action_required"
            if change == "renamed": value["jobs"][0]["name"] = "new label"
            if change == "conclusion": value["jobs"][0]["conclusion"] = "failure"
        return value
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")):
        with pytest.raises(ValueError, match="changed|stale"):
            repair.create_task(ws, str(task), "incident", selected, "create-only", query=changed)
    assert len(list(task.parent.glob("T*"))) == 1


def test_one_complete_run_packet_replay_and_legacy_overlap_refusal(repair, incident, monkeypatch):
    ws, task, _ = incident
    monkeypatch.chdir(ws)
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(ws))
    selection = inspect(repair, ws, task, multiple)["selection"]
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")):
        result = repair.create_task(ws, str(task), "incident", selection, "create-only", query=multiple)
    assert result["publication"]["state"] == "published", result
    for name in ("plan.md", "tech-spec.md", "trace.md"):
        content = (Path(result["taskPath"]) / name).read_text()
        assert all(f'"jobId": {number}' in content for number in (700, 702, 703))
    assert "job 700" not in (Path(result["taskPath"]) / "checklist.md").read_text().splitlines()[0]
    assert "each originally failed job" in (Path(result["taskPath"]) / "tech-spec.md").read_text()
    replay = repair.create_task(ws, str(task), "incident", selection, "create-and-start", query=multiple)
    assert replay["key"] == result["key"] and replay["start"]["state"] == "not-requested"


def test_legacy_record_remains_observable_but_cannot_be_broadened(repair, incident, monkeypatch):
    ws, task, _ = incident
    monkeypatch.chdir(ws)
    selected = inspect(repair, ws, task, multiple)["selection"]
    facts = json.loads(selected)
    job = facts["failures"][0]
    legacy = {key: value for key, value in facts.items() if key not in ("scope", "failures")}
    legacy.update(jobName=job["name"], **{key: job[key] for key in ("jobId", "jobUrl", "conclusion")})
    key = repair.logical_key(legacy)
    directory = ws / ".git/pivan-remote-ci-repairs"
    directory.mkdir()
    path = directory / (key + ".json")
    record = {"version": 1, "key": key, "facts": legacy, "taskPath": "/retained/legacy",
              "attemptPath": None, "result": {"publication": {"state": "published"}}, "start": {"state": "not-requested"}}
    path.write_text(json.dumps(record))
    before = path.read_bytes()
    observed = repair.create_task(ws, str(task), "incident", json.dumps(legacy), "create-and-start")
    assert observed["taskPath"] == "/retained/legacy" and observed["start"]["state"] != "authorized"
    with pytest.raises(ValueError, match="legacy.*" + key):
        repair.create_task(ws, str(task), "incident", selected, "create-only", query=multiple)
    assert path.read_bytes() == before
    assert len(list(task.parent.glob("T*"))) == 1


@pytest.mark.parametrize("count,name", [(65, "tests"), (40, "x" * 512), (1, "x" * 513)])
def test_aggregate_limits_refuse_without_partial_snapshot(repair, incident, count, name):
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


def test_complete_paginated_jobs_and_rerun_during_inspection(repair, incident):
    ws, task, _ = incident
    pages = []
    def paginated(args):
        value = provider(args)
        if "/jobs?" in args[1]:
            last = "&page=2" in args[1]
            pages.append(2 if last else 1)
            template = value["jobs"][0]
            value = {"total_count": 101, "jobs": [{**template, "id": 700 + n,
                "conclusion": "action_required" if n == 100 else "success",
                "html_url": f"https://github.com/example/source/actions/runs/100/job/{700+n}"}
                for n in (range(100, 101) if last else range(100))]}
        return value
    snapshot = inspect(repair, ws, task, paginated)
    assert pages == [1, 2]
    assert snapshot["failures"][0]["jobId"] == 800
    assert snapshot["failures"][0]["conclusion"] == "action_required"
    reads = []
    def racing(args):
        value = provider(args)
        if args[1].endswith("/actions/runs/100"):
            reads.append(args)
            if len(reads) == 2:
                value["run_attempt"] = 3
        return value
    with pytest.raises(ValueError, match="changed during inspection"):
        inspect(repair, ws, task, racing)


def test_run_key_stays_same_for_reordered_click_and_strict_types_refuse(repair, incident, monkeypatch):
    ws, task, _ = incident
    monkeypatch.chdir(ws)
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(ws))
    selection = inspect(repair, ws, task, multiple)["selection"]
    facts = json.loads(selection)
    reordered = {**facts, "failures": list(reversed(facts["failures"]))}
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")):
        with pytest.raises(ValueError, match="stale|changed"):
            repair.verify_selection(ws, str(task), "incident", json.dumps({**facts, "attempt": 2.0}), query=multiple)
        first = repair.create_task(ws, str(task), "incident", selection, "create-only", query=multiple)
        again = repair.create_task(ws, str(task), "incident", json.dumps(reordered), "create-only", query=multiple)
    assert first["taskPath"] == again["taskPath"] and again["replayed"]
    assert len(list(task.parent.glob("T*"))) == 2
