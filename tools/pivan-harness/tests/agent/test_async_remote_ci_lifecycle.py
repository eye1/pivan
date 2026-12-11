import json
import subprocess
import sys

import pytest
from fixtures import async_ci_native
from fixtures.async_ci_workspace import fixture
import test_rh_task_finalize as lifecycle
from kanban_schema_runtime import validate
from kanban_schema import parse_pr_item
from kanban_terminal_verification import verify


def test_native_fixture_cli_needs_no_site_packages(tmp_path, monkeypatch):
    (tmp_path / "cli.py").write_text("raise AssertionError('ambient cli imported')\n")
    monkeypatch.setenv("PYTHONPATH", str(tmp_path))
    result = subprocess.run([sys.executable, "-S", str(async_ci_native.__file__), "--cli", "--version"],
                            cwd=tmp_path, env=async_ci_native.environment(tmp_path),
                            capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "pivan-harness" in result.stdout


@pytest.mark.parametrize("worker", ["running", "failed", "succeeded", "cancelled"])
def test_explicit_completion_preserves_worker_observation_and_remote_obligation(tmp_path, worker):
    task, before, pr = fixture(tmp_path, failed_scheduler=True)
    before["scheduler"]["runState"] = worker
    (task / "kanban.json").write_text(json.dumps(before))
    result = lifecycle.mod.finalize(lifecycle.mod.resolve_context(task), close_authorized=True, current_owner="tester")
    assert result.outcome == "finalized", result.blockers
    after = json.loads((task / "kanban.json").read_text())
    assert after["remoteCi"] == before["remoteCi"]
    assert after["repositories"] == before["repositories"]
    if worker == "running":
        assert after["scheduler"] == {**before["scheduler"], "runState": "idle"}
        assert after["historicalExecutionEvidence"][:-1] == before["historicalExecutionEvidence"]
        assert after["historicalExecutionEvidence"][-1]["value"] == before["scheduler"]
    else:
        assert after["scheduler"] == before["scheduler"]
        assert after["historicalExecutionEvidence"] == before["historicalExecutionEvidence"]
    assert after["remoteCi"]["activeRequests"][0]["state"] == "failed"
    assert verify(task / "kanban.json", task / "checklist.md", [parse_pr_item(pr)]).outcome == "close-eligible"
    validate(after, profile="terminal")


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
    result = verify(task / "kanban.json", task / "checklist.md", [parse_pr_item(pr)])
    assert result.outcome == "close-eligible"
    assert (task / "kanban.json").read_bytes() == before


@pytest.mark.parametrize("authorized,actor", [(False, "tester"), (True, "foreign")])
def test_real_ownership_refusals_do_not_mutate_lifecycle_or_monitoring(tmp_path, authorized, actor):
    task, _, _ = fixture(tmp_path, failed_scheduler=True)
    before = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
    result = lifecycle.mod.finalize(lifecycle.mod.resolve_context(task), close_authorized=authorized, current_owner=actor)
    assert result.outcome in {"blocked", "needs-operator"}
    assert before == {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
