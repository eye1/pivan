import json
from pathlib import Path

import pytest
from remote_ci_repair_fixture import create, incident as incident, inspect, load, provider, repair as repair
from harness_kit import git

RUN = {"repository": "example/source", "repositoryId": 9, "runId": 100, "attempt": 2}


@pytest.fixture
def decisions(repair):
    return load("remote_ci_run_decisions")


def facts(decisions, ws, attempt=2, epics=("E9999",)):
    return decisions.run_facts(ws, json.dumps({"epics": list(epics), "runs": [{**RUN, "attempt": attempt}]}))


def decline(decisions, ws, **change):
    return decisions.decline(ws, json.dumps({**RUN, "reason": "Fixed by a newer commit", **change}))


def test_declined_run_is_reported_and_repair_still_creates_its_task(decisions, repair, incident):
    ws, task, _ = incident
    decline(decisions, ws)
    row = facts(decisions, ws)["runs"][0]
    assert row["declined"] == "Fixed by a newer commit" and row["repair"] is None
    assert facts(decisions, ws, attempt=3)["runs"][0]["declined"] is None
    assert git(ws, "status", "--porcelain").stdout == ""

    created = create(repair, ws, task, inspect(repair, ws, task)["selection"], "create-and-start")

    assert created["publication"]["state"] == "published" and created["start"]["state"] == "authorized", created
    row = facts(decisions, ws)["runs"][0]
    assert row["declined"] is None and row["repair"] == {"taskPath": created["taskPath"], "open": False}


def test_decline_refuses_once_a_repair_task_exists_for_any_attempt(decisions, repair, incident):
    ws, task, _ = incident
    created = create(repair, ws, task, inspect(repair, ws, task)["selection"])
    for attempt in (2, 3):
        with pytest.raises(ValueError, match="repair task already exists"):
            decline(decisions, ws, attempt=attempt)
    assert facts(decisions, ws, attempt=3)["runs"][0]["repair"]["taskPath"] == created["taskPath"]


def test_competing_creates_give_one_task_that_stays_open_until_it_starts(decisions, repair, incident):
    ws, task, _ = incident
    selection = inspect(repair, ws, task)["selection"]
    first = create(repair, ws, task, selection)
    second = create(repair, ws, task, selection, "create-and-start")
    assert second["taskPath"] == first["taskPath"] and second["replayed"]
    assert len(list(task.parent.glob("T*"))) == 2
    assert facts(decisions, ws)["runs"][0]["repair"] == {"taskPath": first["taskPath"], "open": True}

    board = Path(first["taskPath"]) / "kanban.json"
    board.write_text(json.dumps({**json.loads(board.read_text()), "implementationStartedAt": "2026-12-01T00:00:00Z"}))

    assert facts(decisions, ws)["runs"][0]["repair"]["open"] is False


def test_catalogs_list_repositories_and_report_an_unreadable_one(decisions, incident):
    ws, _, _ = incident
    catalog = ws / "epics/E9999-test-epic/repos.json"
    rows = json.loads(catalog.read_text())
    rows["repositories"][0]["remote"] = "Example/Source private"
    catalog.write_text(json.dumps(rows))
    other = ws / "epics/E8888-other"
    other.mkdir()
    expectations_only = {key: value for key, value in rows.items() if key != "repositories"}
    (other / "repos.json").write_text(json.dumps({**expectations_only, "repositories": []}))
    broken = ws / "epics/E7777-broken"
    broken.mkdir()
    (broken / "repos.json").write_text("{")

    epics = facts(decisions, ws, epics=("E9999", "E8888", "E7777"))["epics"]

    assert epics["E9999"] == {"repositories": ["example/source"]}
    assert epics["E8888"] == {"repositories": []} and "error" in epics["E7777"]


@pytest.mark.parametrize("reason", ["", "  ", "two\nlines", "x" * 121])
def test_decline_needs_one_short_line(decisions, incident, reason):
    ws, _, _ = incident
    with pytest.raises(ValueError, match="reason"):
        decline(decisions, ws, reason=reason)
