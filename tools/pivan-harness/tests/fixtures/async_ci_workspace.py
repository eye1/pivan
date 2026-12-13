import json

from harness_kit import pull_request_record, repository_record, write_kanban, write_raw
from remote_ci_receipt_compat import build_request, history_from_observation

from .task_completion_workspace import make_workspace


def fixture(root, *, failed_scheduler=False):
    task = make_workspace(root, run_state="failed" if failed_scheduler else "succeeded",
                          substate="CI failed" if failed_scheduler else "Done evidence pending")
    pr = {"number": 12, "url": "https://github.com/example-org/repohub-gui/pull/12",
          "state": "MERGED", "headRefName": "feature", "headRefOid": "abc123", "baseRefName": "main",
          "mergeCommit": {"oid": "merge123"}, "statusCheckRollup": [{"name": "CI", "workflowName": "CI",
          "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/100/job/1"}]}
    request = build_request(kanban_path=task / "kanban.json", owner="example-org", name="repohub-gui",
        repo_label="repohub-gui", kind="feature", workflow={"name": "CI", "path": ".github/workflows/ci.yaml", "id": None},
        required_checks=["CI"], target_branch="feature", target_ref="refs/heads/feature", required_sha="abc123",
        pull_request={"number": 12, "url": pr["url"]}, registered_at="2026-10-06T12:00:00Z", state="failed")
    observation = {"runId": 100, "runUrl": "https://github.com/example-org/repohub-gui/actions/runs/100",
        "branch": "feature", "headSha": "abc123", "status": "completed", "conclusion": "failure",
        "observedAt": "2026-10-06T12:01:00Z", "error": None,
        "checks": [{"name": "CI", "status": "completed", "conclusion": "failure", "detailsUrl": None}]}
    request["lastObservation"] = observation
    metadata = json.loads((task / "kanban.json").read_text())
    metadata["repositories"] = [repository_record("repohub-gui", feature="feature", pull_requests=[
        pull_request_record(pr["url"], state="merged", ci="hosted CI failed", task=task),
    ])]
    metadata["remoteCi"] = {"activeRequests": [request], "runHistory": [history_from_observation(request, observation)]}
    write_kanban(task, metadata, indent=None)
    write_raw(root / "pr.json", json.dumps(pr))
    return task, metadata, pr
