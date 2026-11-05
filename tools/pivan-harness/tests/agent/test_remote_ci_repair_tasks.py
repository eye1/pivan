"""Repair formation owns a new normal task; provider data never grants execution."""
import importlib.util
import json
import os
import sys
from pathlib import Path
from unittest import mock

import pytest
from test_rh_create_task_stub import init_repo_with_remote, git

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"
sys.path.insert(0, str(AGENT))


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), AGENT / (name + ".py"))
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


@pytest.fixture
def incident(tmp_path):
    ws, remote = init_repo_with_remote(tmp_path)
    task = ws / "epics/E9999-test-epic/T0001-original"
    task.mkdir()
    (ws / "AGENTS.md").write_text("# Fixture workspace\n")
    with (ws / ".gitignore").open("a") as handle:
        handle.write("tmp/\n")
    (task / "checklist.md").write_text("# Task T0001 — Original\n\n## Status: ✅ Done\n**Closed at:** 2026-10-01T00:00:00Z\n")
    request = {"requestId": "incident", "state": "failed", "kind": "base", "taskId": "T0001", "taskPath": str(task),
               "epicId": "E9999", "epicPath": str(task.parent), "repository": {"owner": "example", "name": "source", "label": "source"},
               "workflow": {"id": "42", "path": ".github/workflows/ci.yaml", "name": "CI"},
               "targetRef": "main", "requiredSha": "a" * 40, "requiredChecks": ["tests"],
               "lastObservation": {"runId": 100, "headSha": "a" * 40, "branch": "main"}}
    metadata = {"schemaVersion": 1, "remoteCi": {"activeRequests": [request], "runHistory": []},
                "repositories": [{"name": "source", "baseBranch": "main"}]}
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(ws, "add", ".")
    git(ws, "commit", "-m", "original incident")
    git(ws, "push", "origin", "main")
    return ws, task, remote


def provider(args):
    endpoint = args[1]
    raw = {"id": 100, "run_attempt": 2, "repository": {"full_name": "example/source"},
           "html_url": "https://github.com/example/source/actions/runs/100", "head_sha": "a" * 40,
           "head_branch": "main", "event": "push", "workflow_id": 42, "path": ".github/workflows/ci.yaml",
           "name": "CI", "status": "completed", "conclusion": "failure"}
    if endpoint == "repos/example/source":
        return {"full_name": "example/source", "default_branch": "main"}
    if "/jobs?" in endpoint:
        return {"total_count": 1, "jobs": [{"id": 700, "run_id": 100, "run_attempt": 2, "head_sha": "a" * 40,
            "head_branch": "main", "workflow_name": "CI", "name": "tests", "status": "completed", "conclusion": "failure",
            "html_url": "https://github.com/example/source/actions/runs/100/job/700"}]}
    if endpoint.endswith("/actions/workflows/42"):
        return {"id": 42, "path": ".github/workflows/ci.yaml", "name": "CI"}
    return raw


def inspect(repair, ws, task, query=provider):
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")):
        return repair.inspect_failure(ws, str(task), "incident", query=query)


def test_verified_selection_and_stale_attempt_refusal(repair, incident):
    ws, task, _ = incident
    snapshot = inspect(repair, ws, task)
    assert snapshot["failures"][0]["jobId"] == 700
    selected = snapshot["failures"][0]["selection"]
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")):
        facts = repair.verify_selection(ws, str(task), "incident", selected, query=provider)
        assert facts["attempt"] == 2
        def rerun(args):
            result = provider(args)
            if "/jobs?" in args[1]:
                result["jobs"][0]["run_attempt"] = 3
            return {**result, "run_attempt": 3} if "/actions/runs/100" in args[1] and "/jobs?" not in args[1] else result
        with pytest.raises(ValueError, match="changed|stale"):
            repair.verify_selection(ws, str(task), "incident", selected, query=rerun)


@pytest.mark.parametrize("change", ["success", "unavailable", "duplicate", "foreign"])
def test_unverified_failure_never_allocates(repair, incident, change):
    ws, task, _ = incident
    def query(args):
        value = provider(args)
        if change == "unavailable":
            raise RuntimeError("provider unavailable")
        if "/jobs?" in args[1]:
            if change == "success":
                value["jobs"][0]["conclusion"] = "success"
            if change == "duplicate":
                value["jobs"].append(dict(value["jobs"][0]))
                value["total_count"] = 2
            if change == "foreign":
                value["jobs"][0]["run_id"] = 101
        return value
    with pytest.raises((ValueError, RuntimeError)):
        inspect(repair, ws, task, query)
    assert len(list(task.parent.glob("T*"))) == 1


def test_canonical_complete_publication_coalesces_and_preserves_original(repair, incident, monkeypatch):
    ws, task, _ = incident
    before = {p.name: p.read_bytes() for p in task.iterdir()}
    monkeypatch.chdir(ws)
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(ws))
    selected = inspect(repair, ws, task)["failures"][0]["selection"]
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")):
        first = repair.create_task(ws, str(task), "incident", selected, "create-only", query=provider)
        again = repair.create_task(ws, str(task), "incident", selected, "create-and-start", query=provider)
    assert first["publication"]["state"] == "published"
    assert first["taskPath"] == again["taskPath"]
    assert first["start"]["state"] == "not-requested"
    assert again["start"]["state"] != "authorized"
    created = Path(first["taskPath"])
    checklist = (created / "checklist.md").read_text()
    assert "## Status: 🟡 Not started" in checklist
    assert "**Task creation state:** finalized" in checklist
    assert "tech-spec.md" in checklist
    spec = (created / "tech-spec.md").read_text()
    assert "Diagnosis: unknown" in spec
    # The canonical publisher must ship the active execution guidance, not just
    # the retained diagnostic prompt or an unexpanded stub.
    assert "Focused repair and final validation" in spec
    assert "urgent" in checklist.lower() and "focused final evidence" in spec
    assert "PR publication while hosted CI is pending" in spec
    assert "exact current PR head before merge" in spec
    assert "Repository CI owns applicability/N/A" in spec
    assert "authoritative provider-required result contract" in spec
    assert "Empty/missing/unknown requirements" in spec
    assert "provider requirements plus declared workflow scope" not in spec
    assert "old/new scope, reason, authority/source basis and failed-run disposition" in spec
    config = json.loads((created / "kanban.json").read_text())
    assert config["scheduler"] is None and config["ownerSession"] is None
    assert config["repositories"][0]["name"] == "source"
    assert {p.name: p.read_bytes() for p in task.iterdir()} == before
    assert len(list(task.parent.glob("T*"))) == 2
    assert git(ws, "status", "--porcelain").stdout == ""


def test_create_and_start_is_consumed_before_return_and_not_replayed(repair, incident, monkeypatch):
    ws, task, _ = incident
    monkeypatch.chdir(ws)
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(ws))
    selected = inspect(repair, ws, task)["failures"][0]["selection"]
    with mock.patch.object(repair, "verify_catalog", return_value=("source", "main")):
        first = repair.create_task(ws, str(task), "incident", selected, "create-and-start", query=provider)
        again = repair.create_task(ws, str(task), "incident", selected, "create-and-start", query=provider)
    assert first["start"]["state"] == "authorized", first
    assert again["start"]["state"] == "uncertain"
    assert again["taskPath"] == first["taskPath"]
    assert not (Path(first["taskPath"]) / ".lock").exists()
