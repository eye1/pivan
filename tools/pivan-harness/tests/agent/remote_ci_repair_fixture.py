import json

import pytest

from harness_kit import AGENT as AGENT, build_task, git, init_repo_with_remote, load_module, repo_catalog_data, saved_ci_record, write_repo_catalog


def load(name):
    return load_module(AGENT / f"{name}.py", name.replace("-", "_"))


@pytest.fixture
def repair():
    return load("remote_ci_repair_tasks")


def repair_catalog(*names):
    ci = saved_ci_record("example/source", checks=[{"context": "Required CI", "appId": 15368}])
    return repo_catalog_data(*names, ci_expectations=[ci])


def saved_catalog(names=("source",)):
    return json.dumps(repair_catalog(*names)) + "\n"


@pytest.fixture
def incident(tmp_path, monkeypatch):
    ws, remote = init_repo_with_remote(tmp_path)
    epic = ws / "epics/E9999-test-epic"
    task = build_task(epic / "T0001-original", title="Original", status="✅ Done", closed_at="2026-10-01T00:00:00Z",
                      metadata={"remoteCi": {"activeRequests": [], "runHistory": []}})
    (ws / "AGENTS.md").write_text("# Fixture workspace\n")
    with (ws / ".gitignore").open("a") as handle:
        handle.write("scratch.noindex/\n")
    (task.parent / "epic.md").write_text("# Fixture epic\n\n**Status:** 🔵 Active — ongoing\n")
    write_repo_catalog(epic, repair_catalog("source"))
    git(ws, "add", ".")
    git(ws, "commit", "-m", "disposable protected repair setup")
    git(ws, "push", "origin", "main")
    repositories = tmp_path / "repositories"
    repositories.mkdir()
    primary = repositories / "source"
    git(ws, "clone", "--no-hardlinks", str(ws), str(primary))
    git(primary, "remote", "set-url", "origin", "https://github.com/example/source.git")
    monkeypatch.setenv("PIVAN_REPOSITORIES_ROOT", str(repositories))
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(ws))
    monkeypatch.chdir(ws)
    return ws, task, remote


def locator():
    return json.dumps({"scope": "protected-run-v2", "repository": "example/source", "repositoryId": 9,
        "runId": 100, "attempt": 2, "headSha": "a" * 40, "branch": "main", "event": "schedule",
        "workflowId": 42, "workflowPath": ".github/workflows/ci.yaml", "workflowName": "CI"}, sort_keys=True)


def provider(args):
    endpoint = args[1]
    raw = {"id": 100, "run_attempt": 2, "repository": {"full_name": "example/source"},
           "html_url": "https://github.com/example/source/actions/runs/100", "head_sha": "a" * 40,
           "head_branch": "main", "event": "schedule", "workflow_id": 42, "path": ".github/workflows/ci.yaml",
           "name": "CI", "status": "completed", "conclusion": "failure"}
    if endpoint == "repos/example/source":
        return {"id": 9, "full_name": "example/source", "default_branch": "main"}
    if "/branches?protected=true" in endpoint:
        return [{"name": "main", "protected": True}]
    if endpoint.endswith("/branches/main"):
        return {"name": "main", "protected": True, "commit": {"sha": "a" * 40}}
    if "/jobs?" in endpoint:
        return {"total_count": 1, "jobs": [{"id": 700, "run_id": 100, "run_attempt": 2, "head_sha": "a" * 40,
            "head_branch": "main", "workflow_name": "CI", "name": "tests", "status": "completed", "conclusion": "failure",
            "html_url": "https://github.com/example/source/actions/runs/100/job/700"}]}
    if endpoint.endswith("/actions/workflows/42"):
        return {"id": 42, "path": ".github/workflows/ci.yaml", "name": "CI"}
    return raw


def inspect(repair, ws, task, query=provider):
    return repair.inspect_protected(ws, locator(), query=query)


def create(repair, ws, task, selected, action="create-only", query=provider):
    return repair.create_protected(ws, str(task.parent), selected, action, query=query)
