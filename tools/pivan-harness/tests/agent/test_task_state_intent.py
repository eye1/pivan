"""Public one-call intents retain the checkpoint core's safety boundaries."""
import json
import os
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

import pytest

from test_checklist_checkpoint import task, checkpoint, bytes_pair, RUNTIME
from test_task_state import explicit, invoke
from checklist_checkpoint import update, atomic_text
from task_state_io import task_writer


@pytest.fixture(autouse=True)
def isolated_writer(monkeypatch):
    monkeypatch.delenv("PIVAN_TASK_PATH", raising=False)
    monkeypatch.delenv("PI_SESSION_FILE", raising=False)


def current(task):
    return json.loads((task / "kanban.json").read_text())


def fresh(task):
    data = explicit(task)
    data["localValidation"]["version"] = 2
    (task / "kanban.json").write_text(json.dumps(data))
    return data


def intent(task, **kwargs):
    return update(task / "checklist.md", None, None, intent=kwargs)


def test_one_public_call_completion_preserves_metadata_and_retry_bytes(task):
    fresh(task)
    metadata = (task / "kanban.json").read_bytes()
    result = invoke(task, "update", "--complete", "Work")
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["result"] == "applied"
    assert "- [x] Work" in (task / "checklist.md").read_text()
    assert (task / "kanban.json").read_bytes() == metadata
    before = bytes_pair(task)
    result = invoke(task, "update", "--complete", "Work")
    assert json.loads(result.stdout)["result"] == "already-satisfied"
    assert bytes_pair(task) == before


def test_next_action_and_explicit_phase_are_independent(task):
    old = fresh(task)
    assert intent(task, next_action="Review exact diff")["result"] == "applied"
    new = current(task)
    assert {k: v for k, v in new.items() if k not in {"lastUpdated", "handoffNextAction"}} == {
        k: v for k, v in old.items() if k not in {"lastUpdated", "handoffNextAction"}}
    before = bytes_pair(task)
    with pytest.raises(ValueError, match="Field conflict: next_action"):
        intent(task, next_action="Stale edit", expect_next_action="old")
    assert bytes_pair(task) == before
    with pytest.raises(ValueError, match="Field conflict: phase"):
        intent(task, phase="qa", expect_phase="review-pr", evidence="Observed test work")
    result = intent(task, phase="qa", expect_phase="implementation", evidence="Observed test work")
    assert result["result"] == "applied"
    new = current(task)
    assert new["currentLane"] == "QA"
    assert new["scheduler"] == old["scheduler"]
    assert new["localValidation"] == old["localValidation"]
    assert new["hitlGates"] == old["hitlGates"]


@pytest.mark.parametrize("kwargs, message", [
    ({"complete": ["Missing"]}, "missing"),
    ({"phase": "qa"}, "requires --evidence"),
    ({"condition": "blocked"}, "requires explicit --phase"),
    ({"next_action": " "}, "nonempty"),
    ({"phase": "qa", "condition": "blocked", "evidence": "Observed"}, "--reason"),
])
def test_refused_intents_leave_both_files_unchanged(task, kwargs, message):
    fresh(task)
    before = bytes_pair(task)
    with pytest.raises(ValueError, match=message):
        intent(task, **kwargs)
    assert bytes_pair(task) == before


def test_exact_targets_sections_fences_nesting_and_cancelled(task):
    fresh(task)
    path = task / "checklist.md"
    path.write_text(path.read_text().replace("- [ ] Work\n", "- [ ] Work\n  - [ ] Child\n- [-] Cancelled\n") +
                    "### Phase 2 — More\n- [ ] Work\n```md\n- [ ] Only example\n```\n")
    before = bytes_pair(task)
    with pytest.raises(ValueError, match="ambiguous"):
        intent(task, complete=["Work"])
    with pytest.raises(ValueError, match="unfinished descendants"):
        intent(task, complete=["Work"], section="Phase 1 — Work")
    with pytest.raises(ValueError, match="cancelled"):
        intent(task, complete=["Cancelled"])
    with pytest.raises(ValueError, match="missing"):
        intent(task, complete=["Only example"])
    assert bytes_pair(task) == before
    intent(task, complete=["Child", "Work"], section="Phase 1 — Work")
    # The second operation in one intent sees earlier requested completions.
    assert "- [x] Work\n  - [x] Child" in path.read_text()
    assert "### Phase 2 — More\n- [ ] Work" in path.read_text()


def test_summary_completion_requires_body_complete(task):
    fresh(task)
    before = bytes_pair(task)
    with pytest.raises(ValueError, match="Candidate checklist invalid"):
        intent(task, complete=["Phase 1 — Work"])
    assert bytes_pair(task) == before
    intent(task, complete=["Work", "Phase 1 — Work"])


@pytest.mark.parametrize("field", ["stopRequested", "pauseRequested"])
def test_stop_pause_never_allows_productive_item_even_with_blocked_phase(task, field):
    data = fresh(task)
    data["scheduler"][field] = True
    (task / "kanban.json").write_text(json.dumps(data))
    before = bytes_pair(task)
    with pytest.raises(ValueError, match="Stop/pause"):
        intent(task, complete=["Work"], phase="qa", condition="blocked", reason="Stopped", evidence="Observed")
    assert bytes_pair(task) == before
    intent(task, phase="qa", condition="blocked", reason="Stopped", evidence="Observed")
    assert current(task)["scheduler"] == data["scheduler"]


@pytest.mark.parametrize("kind", ["terminal", "historical", "foreign", "redirected", "replaced-owner"])
def test_identity_and_profile_refusals(task, monkeypatch, kind):
    data = fresh(task)
    if kind == "terminal":
        p = task / "checklist.md"
        p.write_text(p.read_text().replace("🟡 In progress", "✅ Done"))
    elif kind == "historical":
        data["localValidation"]["version"] = 1
        (task / "kanban.json").write_text(json.dumps(data))
    elif kind == "foreign":
        monkeypatch.setenv("PIVAN_TASK_PATH", str(task.with_name("T0888-other")))
    elif kind == "replaced-owner":
        monkeypatch.setenv("PI_SESSION_FILE", "/foreign/session.jsonl")
    else:
        p = task / "checklist.md"
        real = task / "original.md"
        p.rename(real)
        p.symlink_to(real)
    before = bytes_pair(task)
    assert invoke(task, "update", "--complete", "Work").returncode != 0
    assert bytes_pair(task) == before


@pytest.mark.parametrize("boundary", ["checklist.md", "kanban.json", "unlink"])
def test_exact_pair_recovery_and_truthful_failed_tail(task, boundary):
    fresh(task)
    unlink = Path.unlink
    def interrupted(path, text):
        if path.name == boundary:
            raise OSError("injected interruption")
        atomic_text(path, text)
    def interrupted_unlink(path, *args, **kwargs):
        if path.name == "checkpoint-incomplete.json" and boundary == "unlink":
            raise OSError("injected cleanup interruption")
        return unlink(path, *args, **kwargs)
    with patch("checklist_checkpoint.atomic_text", side_effect=interrupted), patch.object(Path, "unlink", interrupted_unlink):
        with pytest.raises(ValueError, match="INCOMPLETE"):
            intent(task, complete=["Work"], phase="qa", evidence="Observed work")
    assert invoke(task, "read", "--json").returncode != 0
    result = invoke(task, "update", "--complete", "Missing")
    assert result.returncode != 0
    assert json.loads(result.stderr)["recovery"]["result"] == "reconciled"
    assert "- [x] Work" in (task / "checklist.md").read_text()
    assert current(task)["currentLane"] == "QA"
    assert intent(task, complete=["Work"])["result"] == "already-satisfied"


def test_newer_independent_facts_refuse_auto_recovery_without_rollback(task):
    fresh(task)
    def fail(path, text):
        if path.name == "kanban.json":
            raise OSError("injected")
        atomic_text(path, text)
    with patch("checklist_checkpoint.atomic_text", side_effect=fail), pytest.raises(ValueError, match="INCOMPLETE"):
        intent(task, complete=["Work"], phase="qa", evidence="Observed work")
    data = current(task)
    data["scheduler"]["sessionCostUsd"] = 42
    (task / "kanban.json").write_text(json.dumps(data))
    before = bytes_pair(task)
    assert invoke(task, "update", "--complete", "Work").returncode != 0
    assert bytes_pair(task) == before


def test_concurrent_writers_are_serialized_without_losing_unrelated_fields(task):
    data = fresh(task)
    data["scheduler"]["sessionCostUsd"] = 3
    data["handoffEvidence"] = "Failed checks retained"
    (task / "kanban.json").write_text(json.dumps(data))
    with task_writer(task):
        assert invoke(task, "update", "--complete", "Work").returncode != 0
    children = [subprocess.Popen([sys.executable, str(RUNTIME / "rh-task-state.py"), "update", str(task),
                "--complete", "Work"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for _ in range(2)]
    outcomes = [child.communicate(timeout=20) for child in children]
    assert any(child.returncode == 0 for child in children), outcomes
    assert current(task) == data
    assert "- [x] Work" in (task / "checklist.md").read_text()
