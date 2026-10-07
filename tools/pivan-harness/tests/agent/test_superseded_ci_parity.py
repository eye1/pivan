"""T1207-shaped story through canonical public consumers; only GitHub is fake."""
import copy
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
from unittest.mock import patch

import pytest
import test_rh_kanban_remote_ci as remote
import test_rh_kanban_terminal_state as terminal
from incremental_ci_jobs import CHECKS

FIXTURE = remote.HARNESS_ROOT / "tests/fixtures/async_ci_native.py"
spec = importlib.util.spec_from_file_location("parity_native_fixture", FIXTURE)
native = importlib.util.module_from_spec(spec)
spec.loader.exec_module(native)


def test_native_matrix_fixture_needs_no_site_packages(tmp_path):
    (tmp_path / "provider-matrix").touch()
    request = {"version": 1, "id": "stdlib-native", "workspace": str(tmp_path),
               "operation": "remote-ci.observe", "payload": {}}
    result = subprocess.run([sys.executable, "-S", str(FIXTURE), "app"],
        input=json.dumps(request), cwd=tmp_path, capture_output=True, text=True, timeout=45)
    assert result.returncode == 0, result.stdout + result.stderr
    response = json.loads(result.stdout)
    assert response["ok"], response
    assert (response["result"]["active"], response["result"]["failed"]) == (1, 1)
    task = tmp_path / "epics/E9999-fixture/T0999-fixture"
    raw = json.loads((task / "kanban.json").read_text())
    request = raw["remoteCi"]["activeRequests"][0]
    assert request["requiredChecks"] == sorted(CHECKS)
    assert sorted(check["name"] for check in request["lastObservation"]["checks"]) == sorted(CHECKS)


def story(root):
    native.setup(root)
    task = root / "epics/E9999-fixture/T0999-fixture"
    path = task / "kanban.json"
    raw = json.loads(path.read_text())
    raw.update(substate="Done evidence pending")
    raw["handoffEvidence"] += "; registered CI pending"
    raw["scheduler"].update(runState="succeeded", lastOutcome="Local work complete")
    feature = raw["remoteCi"]["activeRequests"][0]
    base = copy.deepcopy(feature)
    base.update(kind="base", requiredSha="merge123", targetBranch="main", targetRef="refs/heads/main", state="pending", lastObservation=None)
    # Canonical finalization may know the workflow name but no checkout path/label.
    base["repository"]["label"] = None
    base["workflow"]["path"] = None
    base["requestId"] = remote.mod.deterministic_request_id(base)
    raw["remoteCi"]["activeRequests"].append(base)
    raw["remoteCi"]["activeRequests"].sort(key=lambda item: item["requestId"])
    raw["repositories"][0]["pullRequests"][0]["ci"] = "registered CI pending"
    correction = json.loads((root / "pr.json").read_text())
    correction.update(number=13, url=correction["url"].replace("/12", "/13"), headRefName="correction",
                      headRefOid="correction-head", mergeCommit={"oid": "correction123"})
    correction["statusCheckRollup"][0]["conclusion"] = "SUCCESS"
    raw["repositories"][0]["pullRequests"].append({"number": 13, "url": correction["url"], "state": "merged",
                                                 "ci": "success", "taskLink": str(task)})
    original = json.loads((root / "pr.json").read_text())
    (root / "prs.json").write_text(json.dumps([original, correction]))
    path.write_text(json.dumps(raw))
    (root / "provider-green").write_text("new base coverage")
    return task, feature, base, original, correction


def public(root, *args):
    return subprocess.run([sys.executable, str(FIXTURE), "--cli", *map(str, args)], cwd=root,
                          env=native.environment(root), text=True, capture_output=True, timeout=60)


def snapshot(task):
    return {path.name: path.read_bytes() for path in task.iterdir() if path.is_file()}


def test_exact_release_retirement_survives_finalizer_and_unrelated_main_failure(tmp_path):
    native.setup(tmp_path)
    task = tmp_path / "epics/E9999-fixture/T0999-fixture"
    path = task / "kanban.json"
    raw = json.loads(path.read_text())
    raw.update(currentLane="Review/PR", substate="Done evidence pending")
    raw["scheduler"].update(runState="succeeded", lastOutcome="Local work complete")
    raw["remoteCi"] = {"activeRequests": [], "runHistory": []}
    raw["repositories"][0]["pullRequests"][0]["ci"] = "success"
    path.write_text(json.dumps(raw))
    pr = json.loads((tmp_path / "pr.json").read_text())
    pr["mergeCommit"] = {"oid": "release123"}
    pr["statusCheckRollup"][0]["conclusion"] = "SUCCESS"
    (tmp_path / "pr.json").write_text(json.dumps(pr))
    passed = {"databaseId": 202, "url": "https://github.com/example-org/repohub-gui/actions/runs/202",
        "headSha": "release123", "headBranch": "main", "workflowName": "CI", "status": "completed",
        "conclusion": "success", "createdAt": "2026-10-06T11:00:00Z"}
    later = {**passed, "databaseId": 204, "url": passed["url"].replace("202", "204"),
        "headSha": "unrelated-main-regression", "conclusion": "failure", "createdAt": "2026-10-06T12:00:00Z"}
    (tmp_path / "runs.json").write_text(json.dumps({"main": [passed]}))
    (tmp_path / "later-runs.json").write_text(json.dumps({"main": [later, passed]}))
    (tmp_path / "jobs.json").write_text(json.dumps({"202": [{"name": "CI", "status": "completed", "conclusion": "success", "detailsUrl": None}],
        "204": [{"name": "CI", "status": "completed", "conclusion": "failure", "detailsUrl": None}]}))
    registered = public(tmp_path, "kanban-remote-ci", "register-pr-json", "--task", task, "--kind", "base",
                        "--repo-label", "repohub-gui", "--pr-json", tmp_path / "pr.json")
    assert registered.returncode == 0, registered.stdout + registered.stderr
    observed = public(tmp_path, "kanban-remote-ci", "observe", "--workspace", tmp_path)
    assert observed.returncode == 0 and json.loads(observed.stdout)["active"] == 0, observed.stdout + observed.stderr
    settled = json.loads(path.read_text())["remoteCi"]
    finalized = public(tmp_path, "task-finalize", task, "--close-authorized", "--pr-json", tmp_path / "pr.json")
    assert finalized.returncode == 0 and "RESULT: finalized" in finalized.stdout, finalized.stdout + finalized.stderr
    assert json.loads(path.read_text())["remoteCi"] == settled
    (tmp_path / "provider-later").write_text("unrelated main failure")
    before = snapshot(task)
    for _ in range(2):
        registered = public(tmp_path, "kanban-remote-ci", "register-pr-json", "--task", task, "--kind", "base", "--pr-json", tmp_path / "pr.json")
        assert registered.returncode == 0, registered.stdout + registered.stderr
        restarted = public(tmp_path, "kanban-remote-ci", "observe", "--workspace", tmp_path)
        assert restarted.returncode == 0, restarted.stdout + restarted.stderr
        counts = json.loads(restarted.stdout)
        assert (counts["active"], counts["failed"]) == (0, 0)
        assert snapshot(task) == before


def test_incremental_matrix_story_remains_settled_after_finalizer_and_restart(tmp_path):
    native.setup(tmp_path, matrix=True)
    task, feature, _, original, correction = story(tmp_path)
    repair = json.loads((tmp_path / "jobs.json").read_text())["201"]
    correction["statusCheckRollup"] = [{**check, "workflowName": "CI", "status": "COMPLETED",
        "conclusion": check["conclusion"].upper()} for check in repair]
    correction_path = tmp_path / "correction.json"
    correction_path.write_text(json.dumps(correction))
    (tmp_path / "prs.json").write_text(json.dumps([original, correction]))
    # A genuinely new correction contract enrolls separately; it must be
    # observed before finalization, not borrowed from the original PR's history.
    registered = public(tmp_path, "kanban-remote-ci", "register-pr-json", "--task", task,
                        "--kind", "base", "--pr-json", correction_path)
    assert registered.returncode == 0, registered.stdout + registered.stderr
    observed = public(tmp_path, "kanban-remote-ci", "observe", "--workspace", tmp_path)
    assert observed.returncode == 0, observed.stdout + observed.stderr
    assert (json.loads(observed.stdout)["active"], json.loads(observed.stdout)["failed"]) == (0, 0)
    raw = json.loads((task / "kanban.json").read_text())
    history = raw["remoteCi"]["runHistory"]
    assert any(run["runId"] == 100 and run["conclusion"] == "failure" for run in history)
    assert any(run["runId"] == 201 and feature["requestId"] in run["requestIds"] for run in history)
    assert all(run["checks"] == repair for run in history if run["runId"] == 201)
    before = snapshot(task)
    for supplied in (False, True):
        args = ["kanban-terminal-state", task]
        if supplied: args += ["--pr-json", tmp_path / "prs.json"]
        result = public(tmp_path, *args)
        assert result.returncode == 0 and "RESULT: close-eligible" in result.stdout, result.stdout + result.stderr
        assert snapshot(task) == before
    scoped = public(tmp_path, "kanban-json-validate", tmp_path, "--scope", task)
    assert scoped.returncode == 0, scoped.stdout + scoped.stderr
    assert snapshot(task) == before
    finalized = public(tmp_path, "task-finalize", task, "--close-authorized", "--pr-json", tmp_path / "prs.json")
    assert finalized.returncode == 0 and "RESULT: finalized" in finalized.stdout, finalized.stdout + finalized.stderr
    remote_after = json.loads((task / "kanban.json").read_text())["remoteCi"]
    assert remote_after == {"activeRequests": [], "runHistory": history}
    # Fresh subprocesses provide the restart boundary. Re-registration and
    # later observation must preserve raw failure/skip history without alarms.
    before = snapshot(task)
    reregister = public(tmp_path, "kanban-remote-ci", "register-pr-json", "--task", task,
                        "--kind", "base", "--pr-json", tmp_path / "prs.json")
    assert reregister.returncode == 0, reregister.stdout + reregister.stderr
    assert snapshot(task) == before
    original_path = tmp_path / "original.json"
    original_path.write_text(json.dumps(original))
    feature_again = public(tmp_path, "kanban-remote-ci", "register-pr-json", "--task", task,
                           "--kind", "feature", "--pr-json", original_path)
    assert feature_again.returncode == 0, feature_again.stdout + feature_again.stderr
    assert snapshot(task) == before
    restarted = public(tmp_path, "kanban-remote-ci", "observe", "--workspace", tmp_path)
    assert restarted.returncode == 0, restarted.stdout + restarted.stderr
    assert (json.loads(restarted.stdout)["active"], json.loads(restarted.stdout)["failed"]) == (0, 0)
    assert snapshot(task) == before


def test_observer_terminal_scoped_validator_and_finalizer_share_coverage(tmp_path):
    task, feature, _, _, _ = story(tmp_path)
    observed = public(tmp_path, "kanban-remote-ci", "observe", "--workspace", tmp_path)
    assert observed.returncode == 0, observed.stdout + observed.stderr
    counts = json.loads(observed.stdout)
    assert (counts["active"], counts["failed"]) == (0, 0)
    raw = json.loads((task / "kanban.json").read_text())
    history = raw["remoteCi"]["runHistory"]
    assert any(run["runId"] == 100 and run["conclusion"] == "failure" for run in history)
    assert any(run["runId"] == 201 and feature["requestId"] in run["requestIds"] for run in history)
    before = snapshot(task)
    for supplied in (False, True):
        args = ["kanban-terminal-state", task]
        if supplied:
            args += ["--pr-json", tmp_path / "prs.json"]
        result = public(tmp_path, *args)
        assert result.returncode == 0 and "RESULT: close-eligible" in result.stdout, result.stdout + result.stderr
        assert snapshot(task) == before
    scoped = public(tmp_path, "kanban-json-validate", tmp_path, "--scope", task)
    assert scoped.returncode == 0 and "close-eligible task lock" in scoped.stdout, scoped.stdout + scoped.stderr
    assert snapshot(task) == before
    repeated = public(tmp_path, "kanban-remote-ci", "observe", "--workspace", tmp_path)
    assert repeated.returncode == 0 and json.loads(repeated.stdout)["changed"] == 0
    assert snapshot(task) == before
    result = public(tmp_path, "task-finalize", task, "--close-authorized", "--pr-json", tmp_path / "prs.json")
    assert result.returncode == 0 and "RESULT: finalized" in result.stdout, result.stdout + result.stderr
    assert json.loads((task / "kanban.json").read_text())["remoteCi"]["runHistory"] == history


@pytest.mark.parametrize("fault", ["old-success", "same-run", "evicted", "wrong-workflow", "foreign-repo", "wrong-branch", "missing-order", "wrong-check", "conflicting-workflow", "unlisted-failed-job"])
def test_base_attribution_refuses_unproven_order_identity_and_checks(tmp_path, fault):
    task, feature, base, _, _ = story(tmp_path)
    raw = json.loads((task / "kanban.json").read_text())
    entry = remote.mod.history_from_observation(base, {"runId": 201, "runUrl": "https://github.com/example-org/repohub-gui/actions/runs/201",
        "branch": "main", "headSha": "correction123", "status": "completed", "conclusion": "success", "observedAt": "2026-10-06T12:05:00Z",
        "checks": [{"name": "CI", "status": "completed", "conclusion": "success"}]})
    failed = {"databaseId": 100, "url": "https://github.com/example-org/repohub-gui/actions/runs/100", "headSha": "abc123",
              "headBranch": "feature", "workflowName": "CI", "status": "completed", "conclusion": "failure", "createdAt": "2026-10-06T12:00:00Z"}
    success = {**failed, "databaseId": 201, "url": entry["runUrl"], "headSha": "correction123", "headBranch": "main",
               "conclusion": "success", "createdAt": "2026-10-06T12:05:00Z"}
    if fault == "old-success": success["createdAt"] = "2026-10-06T11:00:00Z"
    elif fault == "same-run": success.update(databaseId=100, url=failed["url"]); entry["runId"] = 100
    elif fault == "wrong-workflow": success["workflowName"] = "Other"
    elif fault == "foreign-repo": success["url"] = success["url"].replace("example-org", "foreign")
    elif fault == "wrong-branch": success["headBranch"] = "other"
    elif fault == "missing-order": success.pop("createdAt")
    elif fault == "wrong-check": entry["checks"][0]["name"] = "Other"
    elif fault == "conflicting-workflow": base["workflow"]["path"] = ".github/workflows/other.yaml"
    elif fault == "unlisted-failed-job":
        feature["requiredChecks"] = []
        feature["requestId"] = remote.mod.deterministic_request_id(feature)
        entry["checks"] = []
    with patch.object(remote.mod, "candidate_runs", side_effect=lambda request: [success] if request["kind"] == "base" else ([] if fault == "evicted" else [failed])):
        assert not remote.mod.base_success_covers_feature(feature, base, entry, raw["remoteCi"]["runHistory"])


@pytest.mark.parametrize("fault", ["unavailable", "provider-mismatch", "unattributed", "wrong-workflow", "wrong-check", "old-success", "same-run", "mixed", "pause", "guardrail", "local", "open", "draft", "review"])
def test_supplied_and_missing_provider_paths_preserve_refusals(tmp_path, fault):
    task, _, _, pr, _ = story(tmp_path)
    raw = json.loads((task / "kanban.json").read_text())
    failed = raw["remoteCi"]["runHistory"][0]
    success = copy.deepcopy(failed)
    success.update(runId=201, branch="main", headSha="correction123", conclusion="success")
    success["checks"][0]["conclusion"] = "success"
    raw["remoteCi"] = {"activeRequests": [], "runHistory": [failed, success]}
    if fault == "unattributed": success["requestIds"] = []
    elif fault == "wrong-workflow": success["workflow"]["name"] = "Other"
    elif fault == "wrong-check": success["checks"][0]["name"] = "Other"
    elif fault == "old-success": raw["remoteCi"]["runHistory"].reverse()
    elif fault == "same-run": success["runId"] = failed["runId"]
    elif fault == "mixed": pr["statusCheckRollup"].append({**pr["statusCheckRollup"][0], "name": "Uncovered"})
    elif fault == "pause": raw["scheduler"]["pauseRequested"] = True
    elif fault == "guardrail": raw["guardrails"] = [{"label": "local", "status": "failed", "evidence": "Independent failure"}]
    elif fault == "local": raw["handoffEvidence"] += "; local validation failed"
    elif fault == "open": pr.update(state="OPEN", mergeCommit=None)
    elif fault == "draft": pr["isDraft"] = True
    elif fault == "review": pr["reviewDecision"] = "REVIEW_REQUIRED"
    elif fault == "provider-mismatch": pr["headRefOid"] = "foreign-head"
    (task / "kanban.json").write_text(json.dumps(raw))
    before = snapshot(task)
    for supplied in (False, True):
        with patch.object(terminal.mod, "current_pr_metadata", side_effect=RuntimeError("provider unavailable") if fault == "unavailable" else None,
                          return_value=terminal.mod.parse_pr_item(pr)):
            result = terminal.mod.verify(task / "kanban.json", task / "checklist.md",
                [terminal.mod.parse_pr_item(pr)] if supplied and fault != "unavailable" else None)
        assert result.outcome != "close-eligible", (fault, supplied, result.findings)
        assert snapshot(task) == before


@pytest.mark.parametrize("fault", [None, "foreign-number", "foreign-url", "missing-head", "missing-checks", "malformed-checks", "timeout"])
def test_current_provider_adapter_is_bounded_and_refuses_missing_identity(tmp_path, fault):
    task, _, _, pr, _ = story(tmp_path)
    raw = json.loads((task / "kanban.json").read_text())
    raw["remoteCi"]["activeRequests"] = []
    (task / "kanban.json").write_text(json.dumps(raw))
    saved = terminal.mod.load_kanban_pr_metadata(task / "kanban.json")[0]
    if fault == "foreign-number": pr["number"] = 999
    elif fault == "foreign-url": pr["url"] = pr["url"].replace("example-org", "foreign")
    elif fault == "missing-head": pr.pop("headRefOid")
    elif fault == "missing-checks": pr["statusCheckRollup"] = []
    elif fault == "malformed-checks": pr["statusCheckRollup"] = "unknown"
    response = subprocess.CompletedProcess([], 0, json.dumps(pr), "")
    with patch.object(terminal.mod.subprocess, "run", return_value=response,
                      side_effect=subprocess.TimeoutExpired("gh", 30) if fault == "timeout" else None) as query:
        if fault:
            with pytest.raises(RuntimeError): terminal.mod.current_pr_metadata(saved)
        else:
            assert terminal.mod.current_pr_metadata(saved).head_ref_oid == pr["headRefOid"]
        query.assert_called_once()
        assert query.call_args.kwargs["timeout"] == 30
        assert query.call_args.args[0][:3] == ["gh", "pr", "view"]


def test_active_scan_never_acquires_provider_and_late_failure_cannot_borrow_success(tmp_path):
    task, feature, _, _, _ = story(tmp_path)
    raw = json.loads((task / "kanban.json").read_text())
    failed = raw["remoteCi"]["runHistory"][0]
    success = copy.deepcopy(failed)
    success.update(runId=201, branch="main", headSha="correction123", conclusion="success")
    success["checks"][0]["conclusion"] = "success"
    raw["remoteCi"]["runHistory"] = [success, failed]
    assert not remote.mod.success_history_supersedes_feature(raw, feature, raw["remoteCi"]["runHistory"])
    raw.update(substate="Running", currentLane="Coding")
    raw["scheduler"]["runState"] = "running"
    (task / "kanban.json").write_text(json.dumps(raw))
    with patch.object(terminal.mod, "current_pr_metadata") as query:
        terminal.mod.verify(task / "kanban.json", task / "checklist.md")
        query.assert_not_called()
