"""Hosted observations and lifecycle completion remain independent (S1).

Coverage/supersession decisions are tested by the remote owner, not duplicated as
lifecycle admission. Completion never manufactures a worker-success receipt.
"""
import json
import subprocess
import sys

import pytest
from fixtures.async_ci_workspace import fixture
import test_rh_task_finalize as lifecycle
import test_rh_kanban_remote_ci as remote
import test_rh_kanban_terminal_state as terminal


def test_native_fixture_cli_needs_no_site_packages():
    script = lifecycle.HARNESS_ROOT / "tests/fixtures/async_ci_native.py"
    result = subprocess.run([sys.executable, "-S", str(script), "--cli", "--version"],
                            capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "pivan-harness" in result.stdout


@pytest.mark.parametrize("worker", ["running", "failed", "succeeded", "cancelled"])
def test_explicit_completion_preserves_entire_worker_and_remote_obligation(tmp_path, worker):
    task, before, pr = fixture(tmp_path, failed_scheduler=True)
    before["scheduler"]["runState"] = worker
    (task / "kanban.json").write_text(json.dumps(before))
    result = lifecycle.mod.finalize(lifecycle.mod.resolve_context(task), close_authorized=True, current_owner="tester")
    assert result.outcome == "finalized", result.blockers
    after = json.loads((task / "kanban.json").read_text())
    for field in ["scheduler", "remoteCi", "repositories", "historicalExecutionEvidence"]:
        assert after[field] == before[field]
    assert after["remoteCi"]["activeRequests"][0]["state"] == "failed"
    assert terminal.mod.verify(task / "kanban.json", task / "checklist.md", [terminal.mod.parse_pr_item(pr)]).outcome == "close-eligible"
    lifecycle.validate_mod.validate(after, profile="terminal")


@pytest.mark.parametrize("observation", ["hosted", "review", "pause", "stop", "local", "unregistered", "open", "draft", "guardrail"])
def test_lifecycle_inspection_cannot_clear_or_certify_saved_action_facts(tmp_path, observation):
    task, raw, pr = fixture(tmp_path)
    if observation == "hosted": raw["stopConditions"] = ["hosted-ci"]
    elif observation == "review": raw["hitlGates"]["reviewPr"] = True
    elif observation in {"pause", "stop"}: raw["scheduler"][observation + "Requested"] = True
    elif observation == "local": raw["handoffEvidence"] = "Local validation failed."
    elif observation == "unregistered": raw.pop("remoteCi")
    elif observation == "open": pr.update(state="OPEN", mergeCommit=None)
    elif observation == "draft": pr["isDraft"] = True
    elif observation == "guardrail": raw["guardrails"] = [{"label": "local", "checked": False, "status": "failed", "group": None, "evidence": "Independent failure", "reason": None, "command": None}]
    (task / "kanban.json").write_text(json.dumps(raw))
    before = (task / "kanban.json").read_bytes()
    result = terminal.mod.verify(task / "kanban.json", task / "checklist.md", [terminal.mod.parse_pr_item(pr)])
    assert result.outcome == "close-eligible"
    assert (task / "kanban.json").read_bytes() == before
    request = {"requiredSha": "exact-head"}
    with pytest.raises(RuntimeError, match="explicit grant missing"):
        remote.mod.validate_delegation_authority(raw, request)
    request["mergeDelegation"] = {"state": "granted", "generation": 1,
                                  "headSha": "exact-head", "executionStartedAt": None}
    # The control does not adjudicate policy prose or evidence. Provider facts
    # still belong to the executor's independent PR/check validation.
    if observation in {"pause", "stop"}:
        with pytest.raises(RuntimeError, match="Stop/Pause"):
            remote.mod.validate_delegation_authority(raw, request, 1)
    else:
        remote.mod.validate_delegation_authority(raw, request, 1)
    assert (task / "kanban.json").read_bytes() == before


@pytest.mark.parametrize("authorized,actor", [(False, "tester"), (True, "foreign")])
def test_real_ownership_refusals_do_not_mutate_lifecycle_or_monitoring(tmp_path, authorized, actor):
    task, _, _ = fixture(tmp_path, failed_scheduler=True)
    before = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
    result = lifecycle.mod.finalize(lifecycle.mod.resolve_context(task), close_authorized=authorized, current_owner=actor)
    assert result.outcome in {"blocked", "needs-operator"}
    assert before == {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
