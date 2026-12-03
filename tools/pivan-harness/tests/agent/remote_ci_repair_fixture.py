import importlib.util
import json
import sys
from pathlib import Path

import pytest

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), AGENT / (name + ".py"))
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def repair():
    for name in list(sys.modules):
        if name.startswith("pivan_repair_"):
            del sys.modules[name]
    return load("remote_ci_repair_tasks")


def saved_catalog(names=("source",)):
    setup = {"schemaVersion": 2, "repositories": [{"repository": "example/source", "base": "main",
        "hostedCi": True, "checks": [{"context": "Required CI", "appId": 15368}],
        "origin": "operator-declared"}]}
    from saved_ci_fixtures import router
    return json.dumps({**router(*names), "ciExpectations": setup}) + "\n"


@pytest.fixture
def incident(tmp_path, monkeypatch):
    from test_rh_create_task_stub import git, init_repo_with_remote

    ws, remote = init_repo_with_remote(tmp_path)
    task = ws / "epics/E9999-test-epic/T0001-original"
    task.mkdir()
    (ws / "AGENTS.md").write_text("# Fixture workspace\n")
    with (ws / ".gitignore").open("a") as handle:
        handle.write("scratch.noindex/\n")
    (task.parent / "epic.md").write_text("# Fixture epic\n\n**Status:** 🔵 Active — ongoing\n")
    (task.parent / "repos.json").write_text(saved_catalog())
    (task / "checklist.md").write_text("# Task T0001 — Original\n\n## Status: ✅ Done\n**Closed at:** 2026-10-01T00:00:00Z\n")
    (task / "kanban.json").write_text(json.dumps({"schemaVersion": 1, "remoteCi": {"activeRequests": [], "runHistory": []}}))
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
