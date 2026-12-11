import json
import subprocess
import sys

import pytest
from kanban_schema import kanban_requires_hosted_ci_gate, parse_pr_item
from kanban_terminal_verification import verify
from test_rh_kanban_json_validate import canonical, locked_task, HARNESS_ROOT


def terminal_task(root, *, substate="Done evidence pending", lane="Review/PR", run_state="succeeded", evidence="fixture"):
    record = canonical(currentLane=lane, substate=substate, handoffEvidence=evidence)
    record["scheduler"]["runState"] = run_state
    return locked_task(root, record)


@pytest.mark.parametrize("record,held", [
    ({}, False), ({"stopConditions": ["Hosted CI Gate"]}, True),
    ({"guardrails": [{"label": "hosted-ci", "status": "pending"}]}, True),
    ({"guardrails": [{"label": "hosted-ci", "status": "skipped"}]}, False),
    ({"guardrails": [{"label": "hosted-ci", "status": "not-required"}]}, False),
])
def test_hosted_ci_gate_values(record, held):
    assert kanban_requires_hosted_ci_gate(record) is held


@pytest.mark.parametrize("report", [None, "{}", "broken", '{"version":999}'])
@pytest.mark.parametrize("worker", ["running", "failed", "succeeded", "cancelled"])
def test_optional_reports_and_worker_observations_do_not_adjudicate_lifecycle(tmp_path, report, worker):
    task = terminal_task(tmp_path, run_state=worker, evidence="Human review pending; local validation failed; PR open.")
    if report is not None:
        (task / "terminal-readiness.json").write_text(report)
        (task / "terminal-evidence.json").write_text(report)
    before = {path.name: path.read_bytes() for path in task.iterdir() if path.is_file()}
    result = verify(task / "kanban.json", task / "checklist.md")
    assert result.outcome == "close-eligible"
    assert result.mode == "attributed"
    assert any(worker in finding.message for finding in result.findings)
    assert {path.name: path.read_bytes() for path in task.iterdir() if path.is_file()} == before


@pytest.mark.parametrize("state", ["OPEN", "MERGED", "CLOSED", "UNKNOWN"])
def test_provider_observations_remain_adverse_or_unknown_without_veto(tmp_path, state):
    pr = parse_pr_item({"number": 12, "state": state, "statusCheckRollup": [
        {"name": "failing test", "status": "COMPLETED", "conclusion": "FAILURE",
         "detailsUrl": "https://github.com/example/demo/actions/runs/42/job/21"},
        {"name": "pending test", "status": "IN_PROGRESS"}]})
    assert pr.checks_failed == ["failing test"]
    assert pr.failed_check_runs[0].run_id == "42"
    assert pr.checks_pending == ["pending test"]
    assert pr.merged == (True if state == "MERGED" else False if state == "OPEN" else None)
    task = terminal_task(tmp_path)
    result = verify(task / "kanban.json", task / "checklist.md", [pr])
    assert result.outcome == "close-eligible"
    assert any("failing test" in item.message and state in item.message for item in result.findings)


@pytest.mark.parametrize("fault", ["schema", "checklist", "symlink", "foreign-file"])
def test_unsupported_own_inputs_refuse_without_writes(tmp_path, fault):
    task = terminal_task(tmp_path)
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
    assert verify(kanban, checklist).outcome == "failed"
    assert kanban.read_bytes() == before


def test_in_progress_remains_in_progress_and_partial_write_is_not_test_failure(tmp_path):
    task = terminal_task(tmp_path, substate="Running", lane="Coding", run_state="running")
    assert verify(task / "kanban.json", task / "checklist.md").outcome == "safe-to-continue"
    raw = json.loads((task / "kanban.json").read_text())
    raw["currentLane"] = "Done"
    (task / "kanban.json").write_text(json.dumps(raw))
    result = verify(task / "kanban.json", task / "checklist.md")
    assert result.outcome == "safe-to-continue"
    assert any("partial lifecycle" in item.message for item in result.findings)


@pytest.mark.parametrize("soft", [False, True])
def test_public_cli_result_and_strict_representation_failure(tmp_path, soft):
    task = terminal_task(tmp_path, evidence="Pending human review is not failed validation.")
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
