"""Creation defaults and explicit adoption share the existing evidence contract."""
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

import terminal_defaults as defaults
import terminal_evidence as evidence
import terminal_readiness as readiness
from test_terminal_evidence import setup, record, snapshot, PACKAGE
from test_terminal_gate_facts import operational
from test_terminal_readiness import close_ready, verify
from test_rh_create_task_stub import init_repo_with_remote, create_stub, git


def test_new_cli_publication_contains_incomplete_selection(tmp_path):
    workspace, remote = init_repo_with_remote(tmp_path)
    legacy = workspace / "epics/E9999-test-epic/T0009-legacy"
    legacy.mkdir()
    (legacy / "checklist.md").write_text("# Legacy bytes\n")
    git(workspace, "add", ".")
    git(workspace, "commit", "-m", "legacy fixture")
    git(workspace, "push")
    before = snapshot(legacy)
    created = create_stub(workspace)
    assert created.returncode == 0, created.stderr
    publication = json.loads(created.stdout)
    task = Path(publication["task_dir"])
    assert readiness.selected(task)
    assessment = readiness.assess(task)
    assert not assessment.sufficient
    assert any(item["category"] == "incomplete" for item in assessment.findings)
    payload = json.loads((task / evidence.FILENAME).read_text())
    assert payload["sources"] == payload["declarations"] == payload["receipts"] == []
    assert payload["observations"] == {}
    assert not (task / "kanban.json").exists()
    assert snapshot(legacy) == before
    for filename in (evidence.FILENAME, readiness.SELECTOR):
        published = git(remote, "show", publication["commit"] + ":" + str(task.relative_to(workspace) / filename)).stdout
        assert published == (task / filename).read_text()
    assert not readiness.selected(legacy)
    # A compatible observer never upgrades the old task during reads.
    assert snapshot(legacy) == before


def test_initialization_cannot_overwrite_existing_records(setup):
    workspace, task, _, _, _, _ = setup
    defaults.initialize_new_task(workspace, task)
    before = snapshot(workspace)
    with pytest.raises(ValueError, match="cannot overwrite"):
        defaults.initialize_new_task(workspace, task)
    assert snapshot(workspace) == before


def test_seed_updates_through_existing_recorder(operational):
    workspace, task, _, _, sources, payload = operational
    defaults.initialize_new_task(workspace, task)
    initial = (task / evidence.FILENAME).read_bytes()
    saved = json.loads(initial)
    payload.update(declarationId=saved["declarationId"], revision=2)
    selector = (task / readiness.SELECTOR).read_bytes()
    record(operational, expected=evidence.digest(initial))
    assert readiness.assess(task, sources).sufficient
    assert (task / readiness.SELECTOR).read_bytes() == selector


@pytest.mark.parametrize("scheduler_failed", [False, True])
def test_future_default_uses_results_not_prohibition_prose(operational, scheduler_failed):
    workspace, task, _, _, _, payload = operational
    defaults.initialize_new_task(workspace, task)
    initial = (task / evidence.FILENAME).read_bytes()
    payload.update(declarationId=json.loads(initial)["declarationId"], revision=2)
    metadata = close_ready(task)
    record(operational, expected=evidence.digest(initial))
    assert verify(task).outcome == "close-eligible"

    # Exact operator-reported false-positive trigger; no incident occurred.
    with (task / "checklist.md").open("a") as stream:
        stream.write("\n## Notes\nNo … direct protected pushes, protection/failed-guardrail bypass …\n")
    if scheduler_failed:
        metadata["scheduler"]["runState"] = "failed"
        (task / "kanban.json").write_text(json.dumps(metadata))
    before = snapshot(task)
    result = verify(task)
    assert result.outcome == "close-eligible", result.findings
    if scheduler_failed:
        assert any("Worker observation: failed" in item.message for item in result.findings)
    assert snapshot(task) == before


@pytest.mark.parametrize("bytecode_enabled", [False, True])
@pytest.mark.parametrize("fault", ["missing-descriptor", "unknown-descriptor", "old-app", "malformed-app", "old-capability"])
def test_incompatible_creation_preserves_workspace(tmp_path, fault, bytecode_enabled):
    workspace, _ = init_repo_with_remote(tmp_path)
    runtime = workspace / "scripts"
    descriptor = runtime / "terminal-evidence-protocol.json"
    env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(workspace), "PIVAN_HARNESS_RUNTIME_ROOT": str(runtime)}
    env.pop(defaults.ENVIRONMENT, None)
    env.pop("PIVAN_TASK_CREATED_CHANNEL", None)
    # Do not inherit the local runner's bytecode suppression or external cache
    # prefix: refusal must preserve every workspace byte in either Python mode.
    env.pop("PYTHONPYCACHEPREFIX", None)
    if bytecode_enabled:
        env.pop("PYTHONDONTWRITEBYTECODE", None)
    else:
        env["PYTHONDONTWRITEBYTECODE"] = "1"
    if fault == "missing-descriptor":
        descriptor.unlink()
    elif fault == "unknown-descriptor":
        descriptor.write_text('{"schemaVersion": 99}')
    else:
        env["PIVAN_TASK_CREATED_CHANNEL"] = str(tmp_path / "old-app-channel")
        if fault == "malformed-app":
            env[defaults.ENVIRONMENT] = "{broken"
        elif fault == "old-capability":
            env[defaults.ENVIRONMENT] = json.dumps({**defaults.CAPABILITY, "version": 0})
    before = snapshot(workspace)
    result = subprocess.run([sys.executable, str(runtime / "agent/rh-create-task-stub.py"),
                             "epics/E9999-test-epic", "new-task", "--title", "New task", "--json"],
                            cwd=workspace, env=env, text=True, capture_output=True)
    assert result.returncode == 1
    assert "Structured task creation unavailable" in result.stderr
    assert snapshot(workspace) == before


@pytest.mark.parametrize("field,value", [("planningSessionCostUsd", 42), ("ownerSession", "new-owner"),
                                       ("hitlGates", {"qaManualSmoke": True, "reviewPr": False, "deployRelease": False})])
def test_adoption_rechecks_concurrent_controls(operational, monkeypatch, field, value):
    workspace, task, _, _, sources, _ = operational
    data, _ = record(operational)
    original = readiness.assess

    def intervening_write(*args):
        result = original(*args)
        metadata = json.loads((task / "kanban.json").read_text())
        metadata[field] = value
        (task / "kanban.json").write_text(json.dumps(metadata))
        return result

    monkeypatch.setattr(readiness, "assess", intervening_write)
    with pytest.raises(evidence.Invalid, match="Saved controls changed"):
        readiness.activate(workspace, task, sources, evidence.digest(data), defaults.CAPABILITY)
    assert not (task / readiness.SELECTOR).exists()
    assert json.loads((task / "kanban.json").read_text())[field] == value


def test_public_seed_is_unresolved_without_sources_or_scheduler(operational):
    workspace, task, _, _, _, _ = operational
    (task / "kanban.json").unlink()
    defaults.initialize_new_task(workspace, task)
    before = snapshot(task)
    for operation in ("validate", "assess"):
        result = subprocess.run([sys.executable, str(PACKAGE / "cli.py"), "--workspace", str(workspace),
                                 "terminal-evidence", operation, str(task)], capture_output=True, text=True)
        assert result.returncode == 2, result.stdout + result.stderr
        assert json.loads(result.stdout)["status"] == "unresolved"
        assert json.loads(result.stdout)["readiness"] is False
        assert snapshot(task) == before


def test_public_adoption_is_explicit_idempotent_and_not_authority(operational):
    workspace, task, scratch, source, _, _ = operational
    data, _ = record(operational)
    capability = scratch / "capabilities.json"
    capability.write_text(json.dumps(evidence.CAPABILITIES))
    command = [sys.executable, str(PACKAGE / "cli.py"), "--workspace", str(workspace),
               "terminal-evidence", "adopt", str(task), "--source", "repo=" + str(source),
               "--expect", evidence.digest(data), "--capabilities", str(capability.relative_to(workspace))]
    before = (task / "kanban.json").read_bytes()
    result = subprocess.run(command, text=True, capture_output=True)
    assert result.returncode == 0, result.stdout + result.stderr
    assert json.loads(result.stdout)["status"] == "adopted"
    assert json.loads(result.stdout)["authority"] is False
    selected = snapshot(task)
    result = subprocess.run(command, text=True, capture_output=True)
    assert result.returncode == 0, result.stdout + result.stderr
    assert json.loads(result.stdout)["status"] == "unchanged"
    assert snapshot(task) == selected
    assert (task / "kanban.json").read_bytes() == before
    capability.write_text('{}')
    result = subprocess.run(command, text=True, capture_output=True)
    assert result.returncode == 1
    assert json.loads(result.stdout)["status"] == "refused"
    assert snapshot(task) == selected
