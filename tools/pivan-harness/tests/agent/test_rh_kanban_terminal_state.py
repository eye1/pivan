"""S1 structural inspection replaces the retired evidence-certificate matrix.

Provider coverage/replacement and checked-action refusals remain tested at the
remote-CI owner; this consumer must neither recertify them nor turn them green.
"""
import json
import subprocess
import sys

import pytest
from terminal_gate_facts import owner
from test_rh_task_finalize import make_workspace, HARNESS_ROOT

mod = owner("rh-kanban-terminal-state")


@pytest.mark.parametrize("report", [None, "{}", "broken", '{"version":999}'])
@pytest.mark.parametrize("worker", ["running", "failed", "succeeded", "cancelled"])
def test_optional_reports_and_worker_observations_do_not_adjudicate_lifecycle(tmp_path, report, worker):
    task = make_workspace(tmp_path, run_state=worker, evidence="Human review pending; local validation failed; PR open.")
    if report is not None:
        (task / "terminal-readiness.json").write_text(report)
        (task / "terminal-evidence.json").write_text(report)
    before = {path.name: path.read_bytes() for path in task.iterdir() if path.is_file()}
    result = mod.verify(task / "kanban.json", task / "checklist.md")
    assert result.outcome == "close-eligible"
    assert result.mode == "attributed"
    assert any(worker in finding.message for finding in result.findings)
    assert {path.name: path.read_bytes() for path in task.iterdir() if path.is_file()} == before


@pytest.mark.parametrize("state", ["OPEN", "MERGED", "CLOSED", "UNKNOWN"])
def test_provider_observations_remain_adverse_or_unknown_without_veto(tmp_path, state):
    task = make_workspace(tmp_path)
    pr = mod.parse_pr_item({"number": 12, "state": state, "statusCheckRollup": [
        {"name": "failing test", "status": "COMPLETED", "conclusion": "FAILURE"},
        {"name": "pending test", "status": "IN_PROGRESS"}]})
    result = mod.verify(task / "kanban.json", task / "checklist.md", [pr])
    assert result.outcome == "close-eligible"
    assert pr.checks_failed == ["failing test"]
    assert pr.checks_pending == ["pending test"]
    assert pr.merged == (True if state == "MERGED" else False if state == "OPEN" else None)
    assert any("failing test" in item.message and state in item.message for item in result.findings)


@pytest.mark.parametrize("fault", ["schema", "checklist", "symlink", "foreign-file"])
def test_unsupported_own_inputs_refuse_without_writes(tmp_path, fault):
    task = make_workspace(tmp_path)
    kanban, checklist = task / "kanban.json", task / "checklist.md"
    if fault == "schema":
        kanban.write_text('{"schemaVersion": 999}')
    elif fault == "checklist":
        checklist.write_text("# unsupported\n")
    elif fault == "symlink":
        target = tmp_path / "outside.json"
        kanban.rename(target)
        kanban.symlink_to(target)
    else:
        checklist = tmp_path / "checklist.md"
        checklist.write_text((task / "checklist.md").read_text())
    before = kanban.read_bytes()
    assert mod.verify(kanban, checklist).outcome == "failed"
    assert kanban.read_bytes() == before


def test_in_progress_remains_in_progress_and_partial_write_is_not_test_failure(tmp_path):
    task = make_workspace(tmp_path, substate="Running", lane="Coding", run_state="running")
    assert mod.verify(task / "kanban.json", task / "checklist.md").outcome == "safe-to-continue"
    raw = json.loads((task / "kanban.json").read_text())
    raw["currentLane"] = "Done"
    (task / "kanban.json").write_text(json.dumps(raw))
    result = mod.verify(task / "kanban.json", task / "checklist.md")
    assert result.outcome == "safe-to-continue"
    assert any("partial lifecycle" in item.message for item in result.findings)


@pytest.mark.parametrize("soft", [False, True])
def test_public_cli_result_and_strict_representation_failure(tmp_path, soft):
    task = make_workspace(tmp_path, evidence="Pending human review is not failed validation.")
    command = [sys.executable, str(HARNESS_ROOT / "runtime/agent/rh-kanban-terminal-state.py"), str(task)]
    if soft:
        command.append("--soft-exit")
    good = subprocess.run(command, capture_output=True, text=True, timeout=15)
    assert good.returncode == 0 and "RESULT: close-eligible" in good.stdout
    assert "evidence certification: none" in good.stdout
    (task / "kanban.json").write_text("broken")
    bad = subprocess.run(command, capture_output=True, text=True, timeout=15)
    assert bad.returncode == (0 if soft else 3)
    assert "RESULT: failed" in bad.stdout


def test_scoped_scans_do_not_inspect_other_tasks_or_providers(tmp_path, monkeypatch):
    task = make_workspace(tmp_path)
    other = task.parent / "T0998-other"
    other.mkdir()
    (other / "checklist.md").write_text((task / "checklist.md").read_text())
    (other / "kanban.json").write_text("broken")
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: pytest.fail("Inspection must not query providers"))
    assert mod.scan_open_tasks(tmp_path, [str(task)]).outcome == "safe-to-continue"
    assert mod.scan_open_tasks(tmp_path).outcome == "failed"
    assert mod.scan_open_tasks(tmp_path, []).outcome == "safe-to-continue"
    with pytest.raises(ValueError):
        mod.resolve_scan_scope(tmp_path, [str(tmp_path)])
