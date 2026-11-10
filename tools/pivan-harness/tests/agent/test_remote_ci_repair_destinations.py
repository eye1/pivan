"""Repository/exact-base ownership is independent of the epic's completed lifecycle."""
import json
import shutil

import pytest
from test_remote_ci_repair_tasks import repair, incident, inspect, provider, locator, saved_catalog, create  # noqa: F401
from test_rh_create_task_stub import git


def commit_catalog(ws, epic, body):
    (epic / "repos.md").write_text(body)
    git(ws, "add", ".")
    git(ws, "commit", "-m", "review fixture routing")
    git(ws, "push", "origin", "main")  # Disposable bare origin: published fixture setup, not app delivery.


def test_done_owner_excludes_active_unrelated_without_mutation(repair, incident):
    ws, task, _ = incident
    (task.parent / "epic.md").write_text("**Status:** ✅ Done\n")
    other = ws / "epics/E8888-unrelated"
    other.mkdir()
    (other / "epic.md").write_text("**Status:** 🔵 Active\n")
    commit_catalog(ws, other, saved_catalog(("unrelated",)).replace("example/source", "example/unrelated"))
    before = {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()}
    result = inspect(repair, ws, task)
    expected = [{"path": str(task.parent), "label": task.parent.name}]
    assert result["epics"] == result["availableEpics"] == expected
    assert result["destinationDiagnostics"] == []
    assert {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()} == before
    assert not (ws / ".git/pivan-remote-ci-repairs").exists()


@pytest.mark.parametrize("kind", ["missing-base", "duplicate", "missing-fence", "dirty", "no-ci"])
def test_matching_setup_defects_are_not_selectable(repair, incident, kind):
    ws, task, _ = incident
    body = saved_catalog()
    if kind == "missing-base":
        body = body.replace('"base": "main"', '"base": "release/x"')
    elif kind == "duplicate":
        document = json.loads(repair.protected.FENCE.findall(body)[0])
        document["repositories"] *= 2
        body = body[:body.index("```pivan-ci-expectations")] + "```pivan-ci-expectations\n" + json.dumps(document) + "\n```\n"
    elif kind == "missing-fence":
        body = body[:body.index("```pivan-ci-expectations")]
    elif kind == "no-ci":
        body = body.replace('"hostedCi": true', '"hostedCi": false').replace('[{"context": "Required CI", "appId": 15368}]', '[]')
    if kind == "dirty":
        (task.parent / "repos.md").write_text(body + "unreviewed\n")
    else:
        commit_catalog(ws, task.parent, body)
    result = inspect(repair, ws, task)
    assert result["epics"] == result["availableEpics"] == []
    assert result["destinationDiagnostics"][0]["kind"] == "setup-required"
    assert result["destinationDiagnostics"][0]["epicPath"] == str(task.parent)
    with pytest.raises((ValueError, RuntimeError)):
        create(repair, ws, task, result["selection"])
    assert len(list(task.parent.glob("T*"))) == 1


def test_exact_slash_branch_with_multiple_bases(repair, incident):
    ws, task, _ = incident
    document = json.loads(repair.protected.FENCE.findall(saved_catalog())[0])
    document["repositories"].append({**document["repositories"][0], "base": "release/x"})
    body = saved_catalog().split("```pivan-ci-expectations")[0] + "```pivan-ci-expectations\n" + json.dumps(document) + "\n```\n"
    commit_catalog(ws, task.parent, body)
    def query(args):
        value = provider(args)
        if "/branches?protected=true" in args[1]:
            return [{"name": "release/x", "protected": True}]
        if "/branches/release%2Fx" in args[1]:
            return {"name": "release/x", "protected": True, "commit": {"sha": "a" * 40}}
        if "/actions/runs/100" in args[1]:
            if "/jobs?" in args[1]:
                for job in value["jobs"]: job["head_branch"] = "release/x"
            else: value["head_branch"] = "release/x"
        return value
    selected = json.loads(locator())
    selected["branch"] = "release/x"
    result = repair.inspect_protected(ws, json.dumps(selected), query=query)
    assert len(result["epics"]) == 1
    created = repair.create_protected(ws, str(task.parent), result["selection"], "create-and-start", query=query)
    record = json.loads((ws / ".git/pivan-remote-ci-repairs" / (created["key"] + ".json")).read_text())
    assert record["destination"]["baseBranch"] == "release/x"
    assert created["publication"]["state"] == "published", created
    assert created["start"]["state"] == "authorized", created
    from pathlib import Path
    config_path = Path(created["taskPath"]) / "kanban.json"
    config = json.loads(config_path.read_text())
    config["scheduler"] = {"runId": "fixture-release", "piSession": "kanban-task-fixture-release", "piSessionPath": str(ws / "worker.jsonl")}
    config_path.write_text(json.dumps(config))
    committed = repair.begin_start(ws, created["key"], created["taskPath"], "kanban-task-fixture-release", str(ws / "worker.jsonl"), query=query)
    assert committed["status"] == "committed"
    assert not (ws / "worker.jsonl").exists()


def test_missing_catalog_is_uncertainty_not_no_owner(repair, incident):
    ws, task, _ = incident
    (task.parent / "repos.md").unlink()
    result = inspect(repair, ws, task)
    assert result["epics"] == result["availableEpics"] == []
    assert result["destinationDiagnostics"][0]["kind"] == "unavailable"


@pytest.mark.parametrize("damage", ["malformed", "off-main", "untracked", "redirected"])
def test_catalog_acquisition_or_trust_never_admits_a_choice(repair, incident, damage):
    ws, task, _ = incident
    catalog = task.parent / "repos.md"
    if damage == "malformed": catalog.write_text("```pivan-ci-expectations\n{invalid\n```\n")
    elif damage == "off-main": git(ws, "checkout", "-b", "unreviewed")
    elif damage == "untracked": git(ws, "rm", "--cached", str(catalog))
    else:
        target = task.parent / "retained-catalog"
        catalog.rename(target)
        catalog.symlink_to(target)
    result = inspect(repair, ws, task)
    assert result["epics"] == result["availableEpics"] == []
    assert len(result["destinationDiagnostics"]) == 1
    assert result["destinationDiagnostics"][0]["kind"] == ("unavailable" if damage in {"malformed", "redirected"} else "setup-required")
    assert not (ws / ".git/pivan-remote-ci-repairs").exists()


def test_ready_owner_and_setup_diagnostic_remain_separate(repair, incident):
    ws, task, _ = incident
    other = ws / "epics/E8888-incomplete"
    other.mkdir()
    (other / "epic.md").write_text("**Status:** ✅ Done\n")
    commit_catalog(ws, other, saved_catalog().replace('"base": "main"', '"base": "release/x"'))
    result = inspect(repair, ws, task)
    assert result["epics"] == [{"path": str(task.parent), "label": task.parent.name}]
    assert result["epics"] == result["availableEpics"]
    assert result["destinationDiagnostics"][0]["epicPath"] == str(other)
    assert result["destinationDiagnostics"][0]["kind"] == "setup-required"
    assert str(other) not in json.loads(result["selection"])["_destinations"]


def test_clone_substitution_after_inspection_refuses(repair, incident):
    ws, task, _ = incident
    selected = inspect(repair, ws, task)["selection"]
    from pathlib import Path
    import os
    primary = Path(os.environ["PIVAN_REPOSITORIES_ROOT"]) / "source"
    retained = primary.with_name("retained")
    primary.rename(retained)
    shutil.copytree(retained, primary)
    with pytest.raises((ValueError, RuntimeError), match="changed"):
        create(repair, ws, task, selected)
    assert len(list(task.parent.glob("T*"))) == 1
