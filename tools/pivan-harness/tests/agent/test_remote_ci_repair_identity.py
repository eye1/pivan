"""Boundary negatives cannot substitute same-ID tasks, aliases or provider facts."""
import json
from pathlib import Path
from unittest import mock

import pytest
from test_remote_ci_repair_tasks import repair, incident, inspect, provider  # noqa: F401
from test_rh_create_task_stub import git


@pytest.mark.parametrize("field,value", [
    ("taskId", "T0002"), ("epicId", "E9998"), ("taskPath", "epics/E9998-other/T0001-original"),
    ("epicPath", "epics/E9998-other"), ("kind", "unknown"), ("requiredSha", "not-a-revision"),
])
def test_substituted_request_identity_refuses_without_allocation(repair, incident, field, value):
    ws, task, _ = incident
    path = task / "kanban.json"
    metadata = json.loads(path.read_text())
    metadata["remoteCi"]["activeRequests"][0][field] = value
    path.write_text(json.dumps(metadata))
    with pytest.raises((ValueError, RuntimeError)):
        inspect(repair, ws, task)
    assert len(list(task.parent.glob("T*"))) == 1


@pytest.mark.parametrize("change", ["repository", "head", "branch", "workflow", "recovered", "missing-jobs"])
def test_provider_association_refusals_never_guess(repair, incident, change):
    ws, task, _ = incident
    def query(args):
        value = provider(args)
        if args[1].endswith("/actions/runs/100"):
            if change == "head": value["head_sha"] = "b" * 40
            if change == "branch": value["head_branch"] = "foreign"
            if change == "workflow": value["workflow_id"] = 99
            if change == "recovered": value["conclusion"] = "success"
        if args[1] == "repos/example/source" and change == "repository":
            value["full_name"] = "other/source"
        if "/jobs?" in args[1] and change == "missing-jobs":
            value["jobs"] = []
            value["total_count"] = 1
        return value
    with pytest.raises((ValueError, RuntimeError)):
        inspect(repair, ws, task, query)
    assert len(list(task.parent.glob("T*"))) == 1


@pytest.mark.parametrize("mismatch", [None, "alias", "push", "ambiguous"])
def test_actual_catalog_clone_and_provider_identity(repair, incident, monkeypatch, tmp_path, mismatch):
    ws, task, _ = incident
    repositories = tmp_path / "repositories"
    repositories.mkdir()
    primary = repositories / "source"
    git(ws, "clone", "--no-hardlinks", str(ws), str(primary))
    git(primary, "remote", "set-url", "origin", "https://github.com/example/source.git")
    monkeypatch.setenv("PIVAN_REPOSITORIES_ROOT", str(repositories))
    names = ["source"]
    if mismatch == "alias":
        git(primary, "remote", "set-url", "origin", "https://github.com/other/source.git")
    if mismatch == "push":
        git(primary, "remote", "set-url", "--push", "origin", "https://github.com/other/source.git")
    if mismatch == "ambiguous":
        alias = repositories / "alias"
        git(ws, "clone", "--no-hardlinks", str(ws), str(alias))
        git(alias, "remote", "set-url", "origin", "https://github.com/example/source.git")
        names.append("alias")
        path = task / "kanban.json"
        config = json.loads(path.read_text())
        config["repositories"].append({"name": "alias", "baseBranch": "main"})
        path.write_text(json.dumps(config))
    (task.parent / "repos.md").write_text("# Catalog\n\n" + "\n".join(f"| Source | `{name}`: `inert clone expression` |" for name in names))
    if mismatch:
        with pytest.raises(ValueError, match="ambiguous|mismatched"):
            repair.inspect_failure(ws, str(task), "incident", query=provider)
    else:
        assert repair.inspect_failure(ws, str(task), "incident", query=provider)["failures"][0]["jobId"] == 700


def test_same_identity_observation_survives_recovery_and_stop_without_new_start(repair, incident, monkeypatch):
    ws, task, _ = incident
    monkeypatch.chdir(ws)
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(ws))
    selected = inspect(repair, ws, task)["failures"][0]["selection"]
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")):
        first = repair.create_task(ws, str(task), "incident", selected, "create-only", query=provider)
    path = task / "kanban.json"
    config = json.loads(path.read_text())
    config["remoteCi"]["activeRequests"] = []  # Normal recovery may retire the active request.
    config["scheduler"] = {"stopRequested": True}
    path.write_text(json.dumps(config))
    again = repair.create_task(ws, str(task), "incident", selected, "create-and-start", query=provider)
    assert again["taskPath"] == first["taskPath"] and again["start"]["state"] == "not-requested"
    assert len(list(task.parent.glob("T*"))) == 2


def test_expansion_preserves_canonical_creator_metadata_exactly(repair, incident, monkeypatch):
    ws, task, _ = incident
    monkeypatch.chdir(ws)
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(ws))
    origin = ws / "unrelated-creator-origin"
    monkeypatch.setenv("PIVAN_TASK_CREATED_CHANNEL", str(origin))
    creator = "Fixture <team> & [review]"
    git(ws, "config", "user.name", creator)
    selected = inspect(repair, ws, task)["failures"][0]["selection"]
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")):
        result = repair.create_task(ws, str(task), "incident", selected, "create-only", query=provider)
    expected = "**Created by:** " + repair.module("rh-create-task-stub").escape_md(creator)
    assert expected in (Path(result["taskPath"]) / "checklist.md").read_text().splitlines()
    assert not origin.exists(), "repair must not synthesize guided-origin records"
    assert json.loads((Path(result["taskPath"]) / "kanban.json").read_text())["plannerModel"] is None
