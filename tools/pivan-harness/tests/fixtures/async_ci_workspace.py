"""Dependency-free hosted-observation fixture for native and Python consumers."""
import json
import subprocess

from terminal_gate_facts import owner
from .task_completion_workspace import make_workspace


def fixture(root, *, failed_scheduler=False):
    remote = owner("rh-kanban-remote-ci")
    task = make_workspace(root, run_state="failed" if failed_scheduler else "succeeded",
                          substate="CI failed" if failed_scheduler else "Done evidence pending")
    pr = {"number": 12, "url": "https://github.com/example-org/repohub-gui/pull/12",
          "state": "MERGED", "headRefName": "feature", "headRefOid": "abc123", "baseRefName": "main",
          "mergeCommit": {"oid": "merge123"}, "statusCheckRollup": [{"name": "CI", "workflowName": "CI",
          "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/100/job/1"}]}
    request = remote.build_request(kanban_path=task / "kanban.json", owner="example-org", name="repohub-gui",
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
    metadata["remoteCi"] = {"activeRequests": [request], "runHistory": [remote.history_from_observation(request, observation)]}
    (task / "kanban.json").write_text(json.dumps(metadata))
    (root / "pr.json").write_text(json.dumps(pr))
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    subprocess.run(["git", "-C", str(root), "config", "user.name", "tester"], check=True)
    return task, metadata, pr
