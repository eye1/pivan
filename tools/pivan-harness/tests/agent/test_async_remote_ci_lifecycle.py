"""Hosted observations and lifecycle completion remain independent (S1).

Coverage/supersession decisions are tested by the remote owner, not duplicated as
lifecycle admission. Completion never manufactures a worker-success receipt.
"""
import json
import subprocess

import pytest
import test_rh_task_finalize as lifecycle
import test_rh_kanban_remote_ci as remote
import test_rh_kanban_terminal_state as terminal


def fixture(root, *, failed_scheduler=False):
    task = lifecycle.make_workspace(root, run_state="failed" if failed_scheduler else "succeeded",
                                    substate="CI failed" if failed_scheduler else "Done evidence pending")
    pr = {"number": 12, "url": "https://github.com/example-org/repohub-gui/pull/12",
          "state": "MERGED", "headRefName": "feature", "headRefOid": "abc123", "baseRefName": "main",
          "mergeCommit": {"oid": "merge123"}, "statusCheckRollup": [{"name": "CI", "workflowName": "CI",
          "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/100/job/1"}]}
    request = remote.mod.build_request(kanban_path=task / "kanban.json", owner="example-org", name="repohub-gui",
        repo_label="repohub-gui", kind="feature", workflow={"name": "CI", "path": ".github/workflows/ci.yaml", "id": None},
        required_checks=["CI"], target_branch="feature", target_ref="refs/heads/feature", required_sha="abc123",
        pull_request={"number": 12, "url": pr["url"]}, registered_at="2026-10-06T12:00:00Z", state="failed")
    observation = {"runId": 100, "runUrl": "https://github.com/example-org/repohub-gui/actions/runs/100",
        "branch": "feature", "headSha": "abc123", "status": "completed", "conclusion": "failure",
        "observedAt": "2026-10-06T12:01:00Z", "error": None,
        "checks": [{"name": "CI", "status": "completed", "conclusion": "failure", "detailsUrl": None}]}
    request["lastObservation"] = observation
    metadata = json.loads((task / "kanban.json").read_text())
    metadata["repositories"] = [{"name": "repohub-gui", "featureBranch": "feature", "baseBranch": "main", "deployTarget": None,
        "pullRequests": [{"number": 12, "url": pr["url"], "state": "merged", "ci": "hosted CI failed", "taskLink": str(task)}]}]
    metadata["remoteCi"] = {"activeRequests": [request], "runHistory": [remote.mod.history_from_observation(request, observation)]}
    (task / "kanban.json").write_text(json.dumps(metadata))
    (root / "pr.json").write_text(json.dumps(pr))
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    subprocess.run(["git", "-C", str(root), "config", "user.name", "tester"], check=True)
    return task, metadata, pr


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
    if observation == "hosted":
        with pytest.raises(RuntimeError):
            remote.mod.validate_delegation_evidence(task / "kanban.json", raw, {"requiredChecks": ["CI"]}, {})
    elif observation in {"review", "pause", "stop", "guardrail"}:
        with pytest.raises(RuntimeError):
            remote.mod.validate_delegation_authority(raw)


@pytest.mark.parametrize("authorized,actor", [(False, "tester"), (True, "foreign")])
def test_real_ownership_refusals_do_not_mutate_lifecycle_or_monitoring(tmp_path, authorized, actor):
    task, _, _ = fixture(tmp_path, failed_scheduler=True)
    before = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
    result = lifecycle.mod.finalize(lifecycle.mod.resolve_context(task), close_authorized=authorized, current_owner=actor)
    assert result.outcome in {"blocked", "needs-operator"}
    assert before == {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
