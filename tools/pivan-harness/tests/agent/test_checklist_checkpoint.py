import importlib.util
import json
from pathlib import Path
import sys
from unittest.mock import patch

import pytest

RUNTIME = Path(__file__).resolve().parents[2] / "runtime/agent"
sys.path.insert(0, str(RUNTIME))
from checklist_checkpoint import update, digest
from task_state_io import task_writer

REPO = Path(__file__).resolve().parents[4]
spec = importlib.util.spec_from_file_location("transition_fixture", REPO / "scripts/tests/test_kanban_session_transition.py")
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)


@pytest.fixture
def task(tmp_path):
    task = tmp_path / "epics/E9999-fixture/T0999-fixture"
    task.mkdir(parents=True)
    (tmp_path / "AGENTS.md").write_text("fixture")
    (tmp_path / "README.md").write_text("fixture")
    (task / "checklist.md").write_text("""# Task T0999 — Fixture
## Status: 🟡 In progress
**Epic:** E9999-fixture
## 👉 What's left
- [ ] Phase 1 — Work
## Goal
Exercise checkpoints.
## Phases
### Phase 1 — Work
- [ ] Work
""")
    metadata = fixture.current_kanban()
    metadata["scheduler"]["taskPath"] = str(task)
    (task / "kanban.json").write_text(json.dumps(metadata))
    return task


def checkpoint(task, **kwargs):
    path = task / "checklist.md"
    kanban = task / "kanban.json"
    params = dict(path=path, candidate=path.read_text(), expected_sha256=digest(path.read_text()),
                  expected_kanban_sha256=digest(kanban.read_text()) if kanban.exists() else None,
                  phase="qa", run_id="run-1", next_action="Capture smoke", evidence="Focused tests passed")
    params.update(kwargs)
    return update(**params)


def bytes_pair(task):
    return tuple((task / name).read_bytes() for name in ("checklist.md", "kanban.json"))


def test_explicit_reaffirmation_preserves_metadata_and_timing(task):
    metadata = json.loads((task / "kanban.json").read_text())
    metadata.update(planningSessionCostUsd=3.5, implementationStartedAt="2026-06-24T10:00:00Z",
                    successor="epics/E9999-fixture/T1000-next")
    metadata["hitlGates"]["reviewPr"] = True
    (task / "kanban.json").write_text(json.dumps(metadata))
    checkpoint(task)
    first = json.loads((task / "kanban.json").read_text())
    assert first["currentLane"] == "QA"
    assert "reaffirmation" in checkpoint(task)
    second = json.loads((task / "kanban.json").read_text())
    assert second["transitions"] == first["transitions"]
    for key in ("planningSessionCostUsd", "implementationStartedAt", "successor", "hitlGates"):
        assert second[key] == metadata[key]
    expected = dict(metadata["scheduler"])
    expected.pop("deadline", None)
    assert second["scheduler"] == expected


@pytest.mark.parametrize("changes, message", [
    ({"phase": None}, "explicit --phase"),
    ({"run_id": "stale"}, "run-id"),
    ({"expected_sha256": "stale"}, "changed since read"),
    ({"expected_kanban_sha256": "stale"}, "expected-kanban-sha256"),
    ({"candidate": "invalid"}, "Candidate checklist invalid"),
    ({"next_action": ""}, "non-empty"),
    ({"phase": "done"}, "explicit --phase"),
])
def test_rejected_candidates_leave_live_bytes_unchanged(task, changes, message):
    before = bytes_pair(task)
    with pytest.raises(ValueError, match=message):
        checkpoint(task, **changes)
    assert bytes_pair(task) == before


@pytest.mark.parametrize("run_state", ["succeeded", "blocked", "failed", "needs-operator", "cancelled", "starting"])
def test_checkpoint_cannot_resume_or_settle(task, run_state):
    metadata = json.loads((task / "kanban.json").read_text())
    metadata["scheduler"]["runState"] = run_state
    (task / "kanban.json").write_text(json.dumps(metadata))
    before = bytes_pair(task)
    if run_state == "cancelled":
        with pytest.raises(ValueError, match="terminal/cancelled"):
            checkpoint(task)
        assert bytes_pair(task) == before
    else:
        checkpoint(task)
        current = json.loads((task / "kanban.json").read_text())
        assert current["scheduler"] == metadata["scheduler"]
        assert current["localValidation"] == metadata["localValidation"]
        assert current["hitlGates"] == metadata["hitlGates"]


@pytest.mark.parametrize("schema", [1, 2])
def test_historical_profiles_refuse_new_checkpoint_without_mutation(task, schema):
    metadata = fixture.canonical_kanban()
    metadata["schemaVersion"] = schema
    metadata["scheduler"]["taskPath"] = str(task)
    if schema == 2:
        metadata["localValidation"] = {"version": 1, "legacyFailure": None, "requirements": [], "observations": []}
    (task / "kanban.json").write_text(json.dumps(metadata))
    before = bytes_pair(task)
    with pytest.raises(ValueError, match="Historical task profiles are read-only"):
        checkpoint(task)
    assert bytes_pair(task) == before


def test_stop_request_and_task_identity_are_authoritative(task):
    metadata = json.loads((task / "kanban.json").read_text())
    for field, value, message in [("stopRequested", True, "Stop/pause"), ("taskPath", "/foreign/task", "taskPath")]:
        fresh = json.loads(json.dumps(metadata))
        fresh["scheduler"][field] = value
        (task / "kanban.json").write_text(json.dumps(fresh))
        before = bytes_pair(task)
        with pytest.raises(ValueError, match=message):
            checkpoint(task)
        assert bytes_pair(task) == before


def test_task_writer_excludes_concurrent_checkpoint(task):
    before = bytes_pair(task)
    with task_writer(task), pytest.raises(ValueError, match="writer busy"):
        checkpoint(task)
    assert bytes_pair(task) == before


def test_partial_write_is_incomplete_and_blocks_retry(task):
    from checklist_checkpoint import atomic_text
    candidate = (task / "checklist.md").read_text().replace("- [ ] Work", "- [x] Work")
    def fail_metadata(path, content):
        if path.name == "kanban.json":
            raise OSError("injected replacement interruption")
        return atomic_text(path, content)
    with patch("checklist_checkpoint.atomic_text", side_effect=fail_metadata), pytest.raises(ValueError, match="INCOMPLETE"):
        checkpoint(task, candidate=candidate)
    assert (task / "checklist.md").read_text() == candidate
    assert json.loads((task / "kanban.json").read_text())["currentLane"] == "Coding"
    with pytest.raises(ValueError, match="Incomplete checkpoint"):
        checkpoint(task)
    recovery = task.parents[2] / "tmp/E9999/T0999/checkpoint-incomplete.json"
    assert json.loads(recovery.read_text())["candidateChecklist"] == candidate


def test_non_kanban_bookkeeping_creates_no_scheduler(task):
    (task / "kanban.json").unlink()
    checkpoint(task, phase=None, run_id=None)
    assert not (task / "kanban.json").exists()


def test_stale_same_checklist_cannot_overwrite_a_newer_phase(task):
    original_digest = digest((task / "kanban.json").read_text())
    checkpoint(task, phase="review-pr")
    fresh = bytes_pair(task)
    with pytest.raises(ValueError, match="expected-kanban-sha256"):
        checkpoint(task, expected_kanban_sha256=original_digest)
    assert bytes_pair(task) == fresh


def test_open_pr_return_for_fixes_preserves_failed_ci_and_saved_gates(task):
    metadata = json.loads((task / "kanban.json").read_text())
    metadata["currentLane"], metadata["substate"] = "Review/PR", "Working"
    metadata["repositories"] = [{"name": "fixture", "baseBranch": "main", "featureBranch": "fix", "deployTarget": None,
        "pullRequests": [{"number": 1, "url": "https://github.com/example/fixture/pull/1", "state": "OPEN", "ci": "failed", "taskLink": "T0999"}]}]
    metadata["hitlGates"]["reviewPr"] = True
    (task / "kanban.json").write_text(json.dumps(metadata))
    checkpoint(task, phase="implementation")
    actual = json.loads((task / "kanban.json").read_text())
    assert actual["currentLane"] == "Coding"
    assert actual["repositories"] == metadata["repositories"]
    assert actual["hitlGates"] == metadata["hitlGates"]


def test_cli_checkpoint_and_read_only_verify(task):
    import subprocess
    candidate = task.parents[2] / "candidate.md"
    candidate.write_bytes((task / "checklist.md").read_bytes())
    command = [sys.executable, str(RUNTIME / "rh-checklist.py"), "update", str(task / "checklist.md"),
        "--content-file", str(candidate), "--expected-sha256", digest(candidate.read_text()),
        "--expected-kanban-sha256", digest((task / "kanban.json").read_text()),
        "--run-id", "run-1", "--phase", "qa", "--next-action", "Smoke", "--evidence", "Tests passed"]
    result = subprocess.run(command, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    before = bytes_pair(task)
    verified = subprocess.run([sys.executable, str(RUNTIME / "rh-checklist.py"), "verify", str(task / "checklist.md")], capture_output=True, text=True)
    assert verified.returncode == 0, verified.stderr
    assert bytes_pair(task) == before


def test_terminal_candidate_never_authorizes_done(task):
    before = bytes_pair(task)
    with pytest.raises(ValueError, match="cannot finalize"):
        checkpoint(task, candidate=(task / "checklist.md").read_text().replace("🟡 In progress", "✅ Done"))
    assert bytes_pair(task) == before
