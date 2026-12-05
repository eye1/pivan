import json
from pathlib import Path

import pytest
from remote_ci_repair_fixture import repair as repair, incident as incident, inspect, provider, locator, create, saved_catalog
from test_rh_create_task_stub import git


@pytest.mark.parametrize("field,value", [("repositoryId", 10), ("headSha", "b" * 40), ("branch", "other"),
    ("workflowId", 99), ("workflowName", "Other"), ("workflowPath", ".github/workflows/other.yml"),
    ("event", "pull_request"), ("event", "pull_request_target"), ("attempt", 3), ("runId", True)])
def test_substituted_protected_identity_refuses_without_allocation(repair, incident, field, value):
    ws, task, _ = incident
    chosen = {**json.loads(locator()), field: value}
    with pytest.raises((ValueError, RuntimeError)):
        repair.inspect_protected(ws, json.dumps(chosen), query=provider)
    assert len(list(task.parent.glob("T*"))) == 1


@pytest.mark.parametrize("change", ["repository", "head", "branch", "workflow", "recovered", "missing-jobs", "unsafe-url", "event", "unprotected"])
def test_provider_association_refusals_never_guess(repair, incident, change):
    ws, task, _ = incident
    def query(args):
        value = provider(args)
        if args[1].endswith("/actions/runs/100"):
            if change == "head": value["head_sha"] = "b" * 40
            if change == "branch": value["head_branch"] = "foreign"
            if change == "workflow": value["workflow_id"] = 99
            if change == "recovered": value["conclusion"] = "success"
            if change == "unsafe-url": value["html_url"] = "https://evil.invalid/100"
            if change == "event": value["event"] = "pull_request_target"
        if args[1] == "repos/example/source" and change == "repository": value["full_name"] = "other/source"
        if "/branches?protected=true" in args[1] and change == "unprotected": return []
        if "/jobs?" in args[1] and change == "missing-jobs": value.update(jobs=[], total_count=1)
        return value
    with pytest.raises((ValueError, RuntimeError)):
        inspect(repair, ws, task, query)
    assert len(list(task.parent.glob("T*"))) == 1


@pytest.mark.parametrize("mismatch", [None, "alias", "push", "ambiguous", "catalog-dirty", "unsupported", "malformed"])
def test_actual_catalog_clone_and_provider_binding(repair, incident, monkeypatch, mismatch):
    ws, task, _ = incident
    primary = Path(__import__("os").environ["PIVAN_REPOSITORIES_ROOT"]) / "source"
    if mismatch == "alias": git(primary, "remote", "set-url", "origin", "https://github.com/other/source.git")
    if mismatch == "push": git(primary, "remote", "set-url", "--push", "origin", "https://github.com/other/source.git")
    if mismatch == "ambiguous":
        alias = primary.with_name("alias")
        git(ws, "clone", "--no-hardlinks", str(ws), str(alias))
        git(alias, "remote", "set-url", "origin", "https://github.com/example/source.git")
        (task.parent / "repos.json").write_text(saved_catalog(("source", "alias")))
        git(ws, "add", "."); git(ws, "commit", "-m", "ambiguous catalog")
    if mismatch == "catalog-dirty": (task.parent / "repos.json").write_text(saved_catalog() + "unreviewed\n")
    if mismatch == "unsupported": (task.parent / "epic.md").write_text("**Status:** unknown\n")
    if mismatch == "malformed": (task.parent / "repos.json").write_text("# missing explicit setup\n")
    if mismatch:
        with pytest.raises((ValueError, RuntimeError), match="ambiguous|binding|setup|status|clean"):
            repair.bind_repair_epic(ws, str(task.parent), "example/source", "main")
    else:
        bound = repair.bind_repair_epic(ws, str(task.parent), "example/source", "main")
        assert bound["catalogRepo"] == "source" and bound["baseBranch"] == "main"
        assert inspect(repair, ws, task)["epics"] == [{"path": str(task.parent), "label": task.parent.name}]


def test_single_multiple_zero_candidates_and_no_silent_default(repair, incident):
    ws, task, _ = incident
    assert len(inspect(repair, ws, task)["epics"]) == 1
    other = ws / "epics/E8888-other"; other.mkdir()
    (other / "epic.md").write_text("**Status:** 🔵 Active\n")
    (other / "repos.json").write_text(saved_catalog())
    (other / "INDEX.md").write_text("# Other\n")
    git(ws, "add", "."); git(ws, "commit", "-m", "second explicit owning epic")
    assert len(inspect(repair, ws, task)["epics"]) == 2
    (task.parent / "repos.json").write_text(json.dumps({k: v for k, v in json.loads(saved_catalog()).items() if k != "ciExpectations"}))
    (other / "repos.json").write_text(json.dumps({k: v for k, v in json.loads(saved_catalog()).items() if k != "ciExpectations"}))
    result = inspect(repair, ws, task)
    assert result["epics"] == result["availableEpics"] == []
    assert len(result["destinationDiagnostics"]) == 2
    with pytest.raises((ValueError, RuntimeError), match="clean|setup"):
        create(repair, ws, task, result["selection"])
    assert len(list(task.parent.glob("T*"))) == 1


@pytest.mark.parametrize("kind", ["foreign", "alias", "replaced"])
def test_epic_directory_substitution_refuses_new_effects(repair, incident, tmp_path, kind):
    ws, task, _ = incident
    selected = inspect(repair, ws, task)["selection"]
    if kind == "foreign": target = tmp_path / "foreign"
    elif kind == "alias":
        target = ws / "epics/E8888-alias"; target.symlink_to(task.parent)
    else:
        first = create(repair, ws, task, selected, "create-and-start")
        destination = json.loads((ws / ".git/pivan-remote-ci-repairs" / (first["key"] + ".json")).read_text())["destination"]
        assert destination["epicIdentity"] == repair.protected.identity(task.parent)
        task.parent.rename(ws / "retained-epic")
        task.parent.mkdir()
        with pytest.raises((ValueError, RuntimeError, FileNotFoundError)):
            repair.bind_repair_epic(ws, str(task.parent), "example/source", "main")
        return
    with pytest.raises((ValueError, RuntimeError, FileNotFoundError)):
        repair.create_protected(ws, str(target), selected, "create-only", query=provider)
    assert len(list(task.parent.glob("T*"))) == 1


@pytest.mark.parametrize("change", ["directory", "catalog", "no-ci", "protection"])
def test_inspection_to_allocation_races_and_live_setup_contradiction_refuse(repair, incident, change):
    ws, task, _ = incident
    selection = inspect(repair, ws, task)["selection"]
    if change == "directory":
        import shutil
        retained = ws / "retained-epic"
        task.parent.rename(retained)
        shutil.copytree(retained, task.parent)
    if change in {"catalog", "no-ci"}:
        catalog = task.parent / "repos.json"
        body = catalog.read_text()
        if change == "catalog": body = json.dumps({**json.loads(body), "references": ["[updated routing](epic.md)"]})
        else: body = body.replace('"hostedCi": true', '"hostedCi": false').replace('[{"context": "Required CI", "appId": 15368}]', '[]')
        catalog.write_text(body)
        git(ws, "add", "."); git(ws, "commit", "-m", "fixture setup change")
    reads = []
    def query(args):
        value = provider(args)
        if change == "protection" and args[1].endswith("/branches/main"):
            reads.append(args)
            if len(reads) == 2: value["protected"] = False
        return value
    with pytest.raises((ValueError, RuntimeError), match="changed|CI=no|protected"):
        create(repair, ws, task, selection, query=query)
    assert len(list(task.parent.glob("T*"))) == 1


def test_expansion_preserves_canonical_creator_metadata_and_has_no_guided_origin(repair, incident, monkeypatch):
    ws, task, _ = incident
    origin = ws / "unrelated-creator-origin"
    monkeypatch.setenv("PIVAN_TASK_CREATED_CHANNEL", str(origin))
    creator = "Fixture <team> & [review]"; git(ws, "config", "user.name", creator)
    result = create(repair, ws, task, inspect(repair, ws, task)["selection"])
    expected = "**Created by:** " + repair.module("rh-create-task-stub").escape_md(creator)
    assert expected in (Path(result["taskPath"]) / "checklist.md").read_text().splitlines()
    assert not origin.exists()
    metadata = json.loads((Path(result["taskPath"]) / "kanban.json").read_text())
    assert metadata["plannerModel"] is None
    assert metadata["classification"] == {"workType": "fix", "area": "ci"}
