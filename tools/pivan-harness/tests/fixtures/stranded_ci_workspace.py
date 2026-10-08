"""History-only incident contracts; no active base enrollment or invented attribution."""
import copy
import json

from terminal_gate_facts import owner
from .async_ci_workspace import fixture


def stranded(root, scenario):
    from incremental_ci_jobs import CHECKS, CONDITIONAL, FRONTEND, RUST, job
    remote = owner("rh-kanban-remote-ci")
    task, metadata, pr = fixture(root, failed_scheduler=True)
    feature = metadata["remoteCi"]["activeRequests"][0]
    feature["requiredChecks"] = sorted(CHECKS)
    feature["requestId"] = remote.deterministic_request_id(feature)
    cancelled = scenario != "repair"
    original = [job(name, ("cancelled" if cancelled else "failure") if name in RUST[:3] else "success")
                for name in CHECKS]
    feature["lastObservation"].update(conclusion="cancelled" if cancelled else "failure", checks=original)
    if scenario == "old-head":
        pr["headRefOid"] = "final123"
    # A repair run belongs to a different PR. Inclusion is proved from the
    # original PR merge, never by equating its PR number with the repair's.
    sha = "correction123" if scenario == "repair" else "merge123"
    replacement = ([job(name) for name in CHECKS if name not in {*FRONTEND, *CONDITIONAL}]
                   + [job(name, "skipped") for name in CONDITIONAL]) if scenario == "repair" else [job(name) for name in CHECKS]
    base = copy.deepcopy(feature)
    base.update(kind="base", targetBranch="main", targetRef="refs/heads/main", requiredSha=sha)
    if scenario == "repair":
        base["pullRequest"] = {"number": 13, "url": "https://github.com/example-org/repohub-gui/pull/13"}
    if scenario == "release":
        base["requiredChecks"] = ["Classify changed paths"]  # Different retired enrollment scope.
    base["requestId"] = remote.deterministic_request_id(base)
    runs = {
        "feature": [dict(databaseId=100, url="https://github.com/example-org/repohub-gui/actions/runs/100",
                         headSha="abc123", headBranch="feature", workflowName="CI", status="completed",
                         conclusion=feature["lastObservation"]["conclusion"], createdAt="2026-10-06T12:00:00Z")],
        "main": [dict(databaseId=201, url="https://github.com/example-org/repohub-gui/actions/runs/201",
                      headSha=sha, headBranch="main", workflowName="CI", status="completed",
                      conclusion="success", createdAt="2026-10-06T12:05:00Z")],
    }
    success = remote.history_from_observation(base, remote.observation_from_run(base, runs["main"][0], replacement))
    metadata["remoteCi"]["runHistory"] = [remote.history_from_observation(feature, feature["lastObservation"]), success]
    (root / "enrolled-feature.json").write_text(json.dumps(feature))
    (task / "kanban.json").write_text(json.dumps(metadata))
    (root / "pr.json").write_text(json.dumps(pr))
    (root / "runs.json").write_text(json.dumps(runs))
    (root / "jobs.json").write_text(json.dumps({"100": original, "201": replacement}))
    from incremental_ci_coverage import SUPPORTED_INPUTS
    trees = {}
    for revision in ("abc123", "final123", "merge123", "correction123"):
        files = {**SUPPORTED_INPUTS, "src/App.tsx": "unchanged",
                 "src-tauri/src/measurement_storage.rs": revision,
                 "release-notes/unreleased/T1245.md": revision}
        trees[revision] = {"truncated": False, "tree": [{"path": path, "type": "blob", "sha": blob}
                           for path, blob in files.items()]}
    (root / "trees.json").write_text(json.dumps(trees))
    (root / "comparisons.json").write_text(json.dumps({"abc123...final123": "ahead", "merge123...correction123": "ahead"}))
    return task, metadata, pr, runs
