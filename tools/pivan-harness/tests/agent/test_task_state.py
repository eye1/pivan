"""Explicit-profile public contract; no worker launch or evidence waiver."""
import json
import subprocess
import sys
from pathlib import Path

import pytest

from test_checklist_checkpoint import task, checkpoint, bytes_pair, RUNTIME
from checklist_checkpoint import digest
from local_validation import delivery_reasons


def explicit(task):
    path = task / "kanban.json"
    data = json.loads(path.read_text())
    data.update(schemaVersion=3, phaseDeclaredAt="2026-09-30T10:00:00Z",
                substate="Working", localValidation={"version": 1, "legacyFailure": None,
                "requirements": [], "observations": []})
    # Canonical v3 writer fixture: the parent legacy fixture includes an inert
    # deadline input. Python/TS/Rust intentionally omit it from the active model;
    # it is not a worker fact or a new timing control.
    data["scheduler"].pop("deadline", None)
    path.write_text(json.dumps(data))
    return data


@pytest.mark.parametrize("outcome", ["running", "failed", "blocked", "needs-operator", "succeeded"])
def test_failed_bookkeeping_does_not_stop_phase_declaration(task, outcome):
    data = explicit(task)
    data["scheduler"]["runState"] = outcome
    (task / "kanban.json").write_text(json.dumps(data))
    checkpoint(task, phase="qa")
    actual = json.loads((task / "kanban.json").read_text())
    assert actual["currentLane"] == "QA"
    assert actual["substate"] == "Working"
    assert actual["scheduler"] == data["scheduler"]
    assert actual["localValidation"] == data["localValidation"]
    assert actual["hitlGates"] == data["hitlGates"]


def invoke(task, *args):
    return subprocess.run([sys.executable, str(RUNTIME / "rh-task-state.py"), *args, str(task)],
                          text=True, capture_output=True)


def snapshot(task):
    result = invoke(task, "read", "--json")
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def submit(task, token, phase="qa", condition="working"):
    candidate = task.parents[2] / "candidate.md"
    candidate.write_bytes((task / "checklist.md").read_bytes())
    return invoke(task, "checkpoint", "--expected", token, "--content-file", str(candidate),
                  "--phase", phase, "--condition", condition, "--next-action", "Inspect smoke",
                  "--evidence", "Observed focused test failure", "--reason", "Fixture diagnosis")


def test_public_facade_reaffirmation_and_backward_phase(task):
    explicit(task)
    for phase, lane in [("qa", "QA"), ("implementation", "Coding"), ("qa", "QA"), ("qa", "QA")]:
        old = snapshot(task)
        result = submit(task, old["token"], phase)
        assert result.returncode == 0, result.stderr
        new = snapshot(task)
        assert new["metadata"]["currentLane"] == lane
        assert new["metadata"]["phaseDeclaredAt"]
        assert new["metadata"]["scheduler"] == old["metadata"]["scheduler"]
    assert len(new["metadata"]["transitions"]) == len(old["metadata"]["transitions"])


def test_snapshot_preserves_independent_cost_writer_and_conflicts_on_phase(task):
    explicit(task)
    old = snapshot(task)
    data = old["metadata"]
    data["scheduler"]["sessionCostUsd"] = 9.5
    data["planningSessionCostUsd"] = 2.0
    (task / "kanban.json").write_text(json.dumps(data))
    result = submit(task, old["token"], condition="blocked")
    assert result.returncode == 0, result.stderr
    current = snapshot(task)
    assert current["metadata"]["scheduler"]["sessionCostUsd"] == 9.5
    assert current["metadata"]["substate"] == "Blocked"
    before = bytes_pair(task)
    assert submit(task, old["token"]).returncode != 0
    assert bytes_pair(task) == before


def test_disposable_predeclared_v3_fixture_is_complete_and_start_ready(tmp_path):
    import importlib.util
    from kanban_checkpoint_policy import validate_metadata
    source = RUNTIME.parents[1] / "tests/fixtures/task_recovery_rpc_driver.py"
    spec = importlib.util.spec_from_file_location("explicit_phase_fixture", source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    root = tmp_path / "explicit"
    module.prepare(root, explicit_phase=True)
    path = Path((root / "task-path").read_text())
    data = json.loads((path / "kanban.json").read_text())
    validate_metadata(data, "🟡 Not started")
    assert data["schemaVersion"] == 3 and data["phaseDeclaredAt"] is None
    assert data["modeType"] == "Dispatcher-managed" and data["autonomyLevel"] == "A3"
    assert data["currentLane"] == "Intake" and data["scheduler"] is None


@pytest.mark.parametrize("event", ["ci-failed", "validation-failed", "needs-operator", "blocked"])
def test_legacy_outcome_wrapper_preserves_v3_declaration_and_worker_facts(task, event):
    data = explicit(task)
    data["currentLane"] = "QA"
    (task / "kanban.json").write_text(json.dumps(data))
    result = subprocess.run([sys.executable, str(RUNTIME / "kanban_transition.py"),
        str(task / "kanban.json"), "--phase", event, "--next-action", "Inspect recorded outcome",
        "--evidence", "Observed workflow event"], text=True, capture_output=True)
    assert result.returncode == 0, result.stderr
    assert "QA / Working (running)" in result.stdout
    current = json.loads((task / "kanban.json").read_text())
    for field in ("currentLane", "substate", "phaseDeclaredAt", "transitions", "scheduler",
                  "localValidation", "hitlGates"):
        assert current[field] == data[field]


def test_v3_phase_adapter_never_selects_legacy_tuple_presets(task, monkeypatch):
    import kanban_transition as adapter
    explicit(task)
    args = adapter.build_parser().parse_args([str(task / "kanban.json"), "--phase", "qa",
        "--next-action", "Inspect QA", "--evidence", "Explicit declaration"])
    def forbidden(*args):
        raise AssertionError("V3 reached legacy tuple selection")
    monkeypatch.setattr(adapter, "parse_transition", forbidden)
    assert adapter.apply_transition(args, task / "kanban.json") == 0
    assert snapshot(task)["metadata"]["currentLane"] == "QA"


def test_schema_v3_cannot_bypass_local_delivery_gate(task):
    data = explicit(task)
    assert delivery_reasons(data, task, inspect_source=False) == [
        "No repository-bound final validation and smoke evidence"]


@pytest.mark.parametrize("field, value", [
    ("runId", "foreign-run"), ("piSession", "foreign-rpc"), ("taskPath", "/foreign/task"),
])
def test_stale_owner_snapshot_refuses_without_mutation(task, field, value):
    explicit(task)
    old = snapshot(task)
    data = old["metadata"]
    data["scheduler"][field] = value
    (task / "kanban.json").write_text(json.dumps(data))
    before = bytes_pair(task)
    assert submit(task, old["token"]).returncode != 0
    assert bytes_pair(task) == before


def test_snapshot_checkpoint_never_manufactures_missing_metadata(task):
    (task / "kanban.json").unlink()
    before = (task / "checklist.md").read_bytes()
    result = submit(task, "not-a-grant")
    assert result.returncode != 0
    assert "existing Kanban metadata" in result.stderr
    assert (task / "checklist.md").read_bytes() == before
    assert not (task / "kanban.json").exists()


def test_snapshot_rejects_oversized_metadata_without_mutation(task):
    explicit(task)
    (task / "kanban.json").write_bytes(b" " * (1024 * 1024 + 1))
    before = bytes_pair(task)
    result = invoke(task, "read", "--json")
    assert result.returncode != 0
    assert "1 MiB" in result.stderr
    assert bytes_pair(task) == before


def test_replaced_task_directory_and_redirected_files_refuse(task):
    explicit(task)
    old = snapshot(task)
    moved = task.with_name("T0999-moved")
    task.rename(moved)
    import shutil
    shutil.copytree(moved, task)
    before = bytes_pair(task)
    assert submit(task, old["token"]).returncode != 0
    assert bytes_pair(task) == before
    (task / "kanban.json").unlink()
    (task / "kanban.json").symlink_to(moved / "kanban.json")
    assert invoke(task, "read", "--json").returncode != 0


def test_concurrent_pr_ci_facts_survive_checkpoint(task):
    data = explicit(task)
    data["repositories"] = [{"name": "fixture", "baseBranch": "main", "featureBranch": "task",
        "deployTarget": None, "pullRequests": []}]
    (task / "kanban.json").write_text(json.dumps(data))
    old = snapshot(task)
    data["repositories"][0]["pullRequests"] = [{"number": 1,
        "url": "https://github.com/example/fixture/pull/1", "state": "OPEN", "ci": "failed", "taskLink": "T0999"}]
    (task / "kanban.json").write_text(json.dumps(data))
    assert submit(task, old["token"]).returncode == 0
    assert snapshot(task)["metadata"]["repositories"] == data["repositories"]


@pytest.mark.parametrize("interruption", ["checklist.md", "kanban.json", "unlink"])
def test_interrupted_pair_rolls_forward_once_without_recovery_authority(task, interruption):
    from unittest.mock import patch
    from checklist_checkpoint import atomic_text
    explicit(task)
    old = snapshot(task)
    candidate = old["checklist"].replace("- [ ] Work", "- [x] Work")
    def interrupted(path, text):
        if path.name == interruption:
            raise OSError("injected partial replacement")
        atomic_text(path, text)
    def unlink(path, *args, **kwargs):
        if path.name == "checkpoint-incomplete.json":
            raise OSError("injected journal cleanup interruption")
        return original_unlink(path, *args, **kwargs)
    original_unlink = Path.unlink
    with patch("checklist_checkpoint.atomic_text", side_effect=interrupted), patch.object(Path, "unlink", unlink):
        with pytest.raises(ValueError, match="INCOMPLETE"):
            checkpoint(task, candidate=candidate)
    assert submit(task, old["token"]).returncode != 0
    read = invoke(task, "read", "--json")
    assert read.returncode != 0 and "Incomplete checkpoint" in read.stderr
    result = invoke(task, "reconcile")
    assert result.returncode == 0, result.stderr
    current = snapshot(task)
    assert current["checklist"] == candidate
    assert current["metadata"]["currentLane"] == "QA"
    assert current["metadata"]["scheduler"] == old["metadata"]["scheduler"]
    assert invoke(task, "reconcile").returncode != 0


def test_reconcile_never_rolls_back_newer_independent_facts(task):
    from unittest.mock import patch
    from checklist_checkpoint import atomic_text
    explicit(task)
    def interrupted(path, text):
        if path.name == "kanban.json":
            raise OSError("injected partial replacement")
        atomic_text(path, text)
    with patch("checklist_checkpoint.atomic_text", side_effect=interrupted), pytest.raises(ValueError, match="INCOMPLETE"):
        checkpoint(task)
    data = json.loads((task / "kanban.json").read_text())
    data["scheduler"]["sessionCostUsd"] = 22
    (task / "kanban.json").write_text(json.dumps(data))
    before = bytes_pair(task)
    assert invoke(task, "reconcile").returncode != 0
    assert bytes_pair(task) == before


@pytest.mark.parametrize("field", ["stopRequested", "pauseRequested"])
def test_stop_permits_only_observational_blocked_declaration(task, field):
    data = explicit(task)
    data["scheduler"][field] = True
    (task / "kanban.json").write_text(json.dumps(data))
    old = snapshot(task)
    before = bytes_pair(task)
    assert submit(task, old["token"]).returncode != 0
    assert bytes_pair(task) == before
    assert submit(task, old["token"], condition="blocked").returncode == 0
    assert snapshot(task)["metadata"]["scheduler"][field] is True
