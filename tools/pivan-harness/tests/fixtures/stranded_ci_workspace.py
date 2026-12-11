from remote_ci_observation import observation_from_run
from remote_ci_receipt_compat import history_from_observation
from remote_ci_receipt_compat import deterministic_request_id
import copy
import json

from .async_ci_workspace import fixture


def stranded(root, scenario):
    from incremental_ci_jobs import CHECKS, CONDITIONAL, FRONTEND, RUST, job
    task, metadata, pr = fixture(root, failed_scheduler=True)
    feature = metadata["remoteCi"]["activeRequests"][0]
    feature["requiredChecks"] = sorted(CHECKS)
    feature["requestId"] = deterministic_request_id(feature)
    cancelled = scenario != "repair"
    original = [job(name, ("cancelled" if cancelled else "failure") if name in RUST[:3] else "success")
                for name in CHECKS]
    feature["lastObservation"].update(conclusion="cancelled" if cancelled else "failure", checks=original)
    if scenario == "old-head":
        pr["headRefOid"] = "final123"
    sha = "correction123" if scenario == "repair" else "merge123"
    replacement = ([job(name) for name in CHECKS if name not in {*FRONTEND, *CONDITIONAL}]
                   + [job(name, "skipped") for name in CONDITIONAL]) if scenario == "repair" else [job(name) for name in CHECKS]
    base = copy.deepcopy(feature)
    base.update(kind="base", targetBranch="main", targetRef="refs/heads/main", requiredSha=sha)
    if scenario == "repair":
        base["pullRequest"] = {"number": 13, "url": "https://github.com/example-org/repohub-gui/pull/13"}
    if scenario == "release":
        base["requiredChecks"] = ["Classify changed paths"]
    base["requestId"] = deterministic_request_id(base)
    runs = {
        "feature": [dict(databaseId=100, url="https://github.com/example-org/repohub-gui/actions/runs/100",
                         headSha="abc123", headBranch="feature", workflowName="CI", status="completed",
                         conclusion=feature["lastObservation"]["conclusion"], createdAt="2026-10-06T12:00:00Z")],
        "main": [dict(databaseId=201, url="https://github.com/example-org/repohub-gui/actions/runs/201",
                      headSha=sha, headBranch="main", workflowName="CI", status="completed",
                      conclusion="success", createdAt="2026-10-06T12:05:00Z")],
    }
    success = history_from_observation(base, observation_from_run(base, runs["main"][0], replacement))
    metadata["remoteCi"]["runHistory"] = [history_from_observation(feature, feature["lastObservation"]), success]
    (root / "enrolled-feature.json").write_text(json.dumps(feature))
    (task / "kanban.json").write_text(json.dumps(metadata))
    (root / "pr.json").write_text(json.dumps(pr))
    (root / "runs.json").write_text(json.dumps(runs))
    (root / "jobs.json").write_text(json.dumps({"100": original, "201": replacement}))
    (root / "comparisons.json").write_text(json.dumps({"abc123...final123": "ahead", "merge123...correction123": "ahead"}))
    return task, metadata, pr, runs
