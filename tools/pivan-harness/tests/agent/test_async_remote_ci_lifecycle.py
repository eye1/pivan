"""Connected lifecycle evidence: hosted red is a fact, not default close authority."""
import copy
import json
import subprocess
import unittest
from unittest.mock import patch
from pathlib import Path
from tempfile import TemporaryDirectory

import test_rh_task_finalize as lifecycle
import test_rh_kanban_remote_ci as remote
import test_rh_kanban_terminal_state as terminal


EVIDENCE = "PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment added."


def fixture(root, *, failed_scheduler=False):
    task = lifecycle.make_workspace(root, evidence=EVIDENCE,
        run_state="failed" if failed_scheduler else "succeeded",
        substate="CI failed" if failed_scheduler else "Done evidence pending",
        last_outcome="Hosted CI failed" if failed_scheduler else "Local work complete")
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    subprocess.run(["git", "-C", str(root), "config", "user.name", "tester"], check=True)
    pr = {"number": 12, "url": "https://github.com/example-org/repohub-gui/pull/12",
          "state": "MERGED", "headRefName": "feature", "headRefOid": "abc123",
          "baseRefName": "main", "mergeCommit": {"oid": "merge123"},
          "statusCheckRollup": [{"name": "CI", "workflowName": "CI", "status": "COMPLETED",
              "conclusion": "FAILURE", "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/100/job/1"}]}
    request = remote.mod.build_request(kanban_path=task / "kanban.json", owner="example-org",
        name="repohub-gui", repo_label="repohub-gui", kind="feature",
        workflow={"name": "CI", "path": ".github/workflows/ci.yaml", "id": None},
        required_checks=["CI"], target_branch="feature", target_ref="refs/heads/feature",
        required_sha="abc123", pull_request={"number": 12, "url": pr["url"]},
        registered_at="2026-10-06T12:00:00Z", state="failed")
    observation = {"runId": 100, "runUrl": "https://github.com/example-org/repohub-gui/actions/runs/100",
        "branch": "feature", "headSha": "abc123", "status": "completed", "conclusion": "failure",
        "observedAt": "2026-10-06T12:01:00Z", "error": None,
        "checks": [{"name": "CI", "status": "completed", "conclusion": "failure", "detailsUrl": None}]}
    request["lastObservation"] = observation
    metadata = json.loads((task / "kanban.json").read_text())
    metadata["repositories"] = [{"name": "repohub-gui", "featureBranch": "feature", "baseBranch": "main",
        "deployTarget": None, "pullRequests": [{"number": 12, "url": pr["url"], "state": "merged",
            "ci": "hosted CI failed; registered async hygiene", "taskLink": str(task)}]}]
    metadata["remoteCi"] = {"activeRequests": [request], "runHistory": [remote.mod.history_from_observation(request, observation)]}
    (task / "kanban.json").write_text(json.dumps(metadata))
    pr_path = root / "pr.json"
    pr_path.write_text(json.dumps(pr))
    return task, metadata, pr, pr_path


class AsyncFailureLifecycle(unittest.TestCase):
    def verify(self, task, pr):
        return terminal.mod.verify(task / "kanban.json", task / "checklist.md", [terminal.mod.parse_pr_item(pr)])

    def test_registered_remote_red_is_nonblocking_and_read_only(self):
        for failed_scheduler in (False, True):
            with self.subTest(failed_scheduler=failed_scheduler), TemporaryDirectory() as tmp:
                task, metadata, pr, _ = fixture(Path(tmp), failed_scheduler=failed_scheduler)
                before = (task / "kanban.json").read_bytes()
                result = self.verify(task, pr)
                self.assertEqual(result.outcome, "close-eligible", result.findings)
                self.assertTrue(any("asynchronous" in finding.message for finding in result.findings))
                self.assertEqual(before, (task / "kanban.json").read_bytes())
                self.assertEqual(metadata["remoteCi"]["activeRequests"][0]["state"], "failed")

    def test_canonical_finalizer_retains_red_obligations_and_failure_receipt(self):
        with TemporaryDirectory() as tmp:
            task, before, pr, pr_path = fixture(Path(tmp), failed_scheduler=True)
            result = lifecycle.mod.finalize(lifecycle.mod.resolve_context(task), close_authorized=True,
                                           pr_json=pr_path, current_owner="tester")
            self.assertEqual(result.outcome, "finalized", result.blockers)
            after = json.loads((task / "kanban.json").read_text())
            self.assertEqual(after["scheduler"]["runState"], "succeeded")
            self.assertEqual(after["remoteCi"]["runHistory"], before["remoteCi"]["runHistory"])
            self.assertTrue(any(item["state"] == "failed" for item in after["remoteCi"]["activeRequests"]))
            self.assertTrue(any("CI failed" in json.dumps(item) for item in after["historicalExecutionEvidence"]))
            self.assertFalse((task / ".lock").exists())
            self.assertEqual(self.verify(task, pr).outcome, "close-eligible")
            lifecycle.validate_mod.validate(after, profile="terminal")

    def test_independent_gates_and_unattributed_failures_remain_blocking(self):
        for fault in ("hosted", "review", "pause", "stop", "local", "no-smoke", "no-note", "bypass",
                      "unregistered", "foreign-task", "wrong-repo", "changed-contract", "wrong-head",
                      "wrong-check", "wrong-run", "open", "draft", "unrelated-failure", "guardrail", "rpc", "busy-history", "question", "other-scheduler"):
            with self.subTest(fault=fault), TemporaryDirectory() as tmp:
                task, metadata, pr, _ = fixture(Path(tmp), failed_scheduler=True)
                request = metadata["remoteCi"]["activeRequests"][0]
                if fault == "hosted": metadata["stopConditions"] = ["hosted-ci"]
                elif fault == "review": metadata["hitlGates"]["reviewPr"] = True
                elif fault in ("pause", "stop"): metadata["scheduler"][fault + "Requested"] = True
                elif fault == "local": metadata["handoffEvidence"] += "; local validation failed"
                elif fault == "no-smoke": metadata["handoffEvidence"] = "Local validation passed; Release notes: fragment added"
                elif fault == "no-note": metadata["handoffEvidence"] = "Local validation passed; final canonical smoke passed"
                elif fault == "bypass": metadata["handoffEvidence"] += "; admin bypass performed"
                elif fault == "guardrail": metadata["guardrails"] = [{"label": "local-check", "status": "failed", "evidence": "Independent failure"}]
                elif fault == "rpc": metadata["scheduler"]["stopReason"] = "RPC failure"
                elif fault == "busy-history": metadata["scheduler"]["stopReason"] = "history is busy"
                elif fault == "question": metadata["scheduler"]["stopReason"] = "question unanswered"
                elif fault == "unregistered": metadata.pop("remoteCi")
                elif fault == "foreign-task": request["taskId"] = "T0998"
                elif fault == "wrong-repo": request["repository"]["owner"] = "foreign"
                elif fault == "changed-contract": request["requestId"] = "unverified"
                elif fault == "wrong-head": request["requiredSha"] = "other"
                elif fault == "wrong-check": request["requiredChecks"] = ["Other check"]
                elif fault == "wrong-run": pr["statusCheckRollup"][0]["detailsUrl"] = "https://github.com/example-org/repohub-gui/actions/runs/999/job/1"
                elif fault == "open": pr.update(state="OPEN", mergeCommit=None)
                elif fault == "draft": pr["isDraft"] = True
                elif fault == "unrelated-failure":
                    other = copy.deepcopy(request)
                    other["taskId"] = "T0998"
                    metadata["remoteCi"]["activeRequests"].append(other)
                else: metadata["substate"] = "Validation failed"
                (task / "kanban.json").write_text(json.dumps(metadata))
                self.assertNotEqual(self.verify(task, pr).outcome, "close-eligible")

    def test_success_receipts_resolve_stale_red_without_unrelated_history(self):
        for fault in (None, "pending", "same-run", "foreign-task", "foreign-workflow", "wrong-job", "old-success", "unattributed"):
            with self.subTest(fault=fault), TemporaryDirectory() as tmp:
                task, metadata, pr, _ = fixture(Path(tmp))
                failed = metadata["remoteCi"]["runHistory"][0]
                success = copy.deepcopy(failed)
                success.update(runId=101, conclusion="success", observedAt="2026-10-06T12:02:00Z")
                success["checks"][0]["conclusion"] = "success"
                metadata["remoteCi"]["activeRequests"] = []
                metadata["remoteCi"]["runHistory"].append(success)
                if fault == "pending": success.update(status="in_progress", conclusion=None)
                elif fault == "same-run": success["runId"] = failed["runId"]
                elif fault == "foreign-task": success["taskId"] = "T0998"
                elif fault == "foreign-workflow": success["workflow"]["name"] = "Other"
                elif fault == "wrong-job": success["checks"][0]["name"] = "Other"
                elif fault == "old-success": metadata["remoteCi"]["runHistory"].reverse()
                elif fault == "unattributed": success["requestIds"] = ["unrelated"]
                (task / "kanban.json").write_text(json.dumps(metadata))
                self.assertEqual(self.verify(task, pr).outcome, "close-eligible" if fault is None else "failed")
                metadata["stopConditions"] = ["hosted-ci"]
                (task / "kanban.json").write_text(json.dumps(metadata))
                self.assertEqual(self.verify(task, pr).outcome, "close-eligible" if fault is None else "failed")

    def test_cleared_supersession_uses_provider_identity_without_caller_json(self):
        for summary in ("registered CI pending", "hosted CI failed"):
            with self.subTest(summary=summary), TemporaryDirectory() as tmp:
                task, metadata, pr, _ = fixture(Path(tmp))
                failed = metadata["remoteCi"]["runHistory"][0]
                success = copy.deepcopy(failed)
                success.update(runId=201, branch="main", headSha="correction123", conclusion="success")
                success["checks"][0]["conclusion"] = "success"
                metadata["remoteCi"] = {"activeRequests": [], "runHistory": [failed, success]}
                metadata["repositories"][0]["pullRequests"][0]["ci"] = summary
                (task / "kanban.json").write_text(json.dumps(metadata))
                before = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
                with patch.object(terminal.mod, "current_pr_metadata", return_value=terminal.mod.parse_pr_item(pr)) as provider:
                    result = terminal.mod.verify(task / "kanban.json", task / "checklist.md")
                self.assertEqual(result.outcome, "close-eligible", result.findings)
                provider.assert_called_once()
                self.assertEqual(before, {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()})

    def test_stale_provider_pending_uses_same_ordered_replacement_as_failure(self):
        with TemporaryDirectory() as tmp:
            task, metadata, pr, _ = fixture(Path(tmp))
            failed = metadata["remoteCi"]["runHistory"][0]
            success = copy.deepcopy(failed)
            success.update(runId=201, branch="main", headSha="correction123", conclusion="success")
            success["checks"][0]["conclusion"] = "success"
            metadata["remoteCi"] = {"activeRequests": [], "runHistory": [failed, success]}
            metadata["stopConditions"] = ["hosted-ci"]
            pr["statusCheckRollup"][0].update(status="IN_PROGRESS", conclusion=None)
            (task / "kanban.json").write_text(json.dumps(metadata))
            self.assertEqual(self.verify(task, pr).outcome, "close-eligible")

    def test_initial_workflow_enrollment_requires_observed_check_attribution(self):
        for attributed in (True, False):
            with self.subTest(attributed=attributed), TemporaryDirectory() as tmp:
                task, metadata, pr, _ = fixture(Path(tmp))
                request = metadata["remoteCi"]["activeRequests"][0]
                request["requiredChecks"] = []  # PR publication may precede check enumeration.
                request["requestId"] = remote.mod.deterministic_request_id(request)
                if not attributed:
                    request["lastObservation"]["checks"] = []
                metadata["remoteCi"]["runHistory"] = [remote.mod.history_from_observation(request, request["lastObservation"])]
                (task / "kanban.json").write_text(json.dumps(metadata))
                self.assertEqual(self.verify(task, pr).outcome, "close-eligible" if attributed else "failed")

    def test_base_red_after_close_stays_independent_of_lifecycle(self):
        with TemporaryDirectory() as tmp:
            task, metadata, pr, _ = fixture(Path(tmp))
            request = metadata["remoteCi"]["activeRequests"][0]
            request.update(kind="base", targetBranch="main", targetRef="refs/heads/main", requiredSha="merge123")
            request["requestId"] = remote.mod.deterministic_request_id(request)
            request["lastObservation"].update(branch="main", headSha="merge123")
            metadata["remoteCi"]["runHistory"] = [remote.mod.history_from_observation(request, request["lastObservation"])]
            pr["statusCheckRollup"][0]["conclusion"] = "SUCCESS"
            metadata["currentLane"] = "Done"
            metadata["substate"] = "Complete"
            (task / "checklist.md").write_text((task / "checklist.md").read_text().replace("🟡 In progress", "✅ Done"))
            (task / "kanban.json").write_text(json.dumps(metadata))
            self.assertEqual(self.verify(task, pr).outcome, "close-eligible")
            self.assertEqual(json.loads((task / "kanban.json").read_text())["remoteCi"]["activeRequests"][0]["state"], "failed")

    def test_finalizer_still_requires_close_authority_and_owned_lock(self):
        for authorized, owner in ((False, "tester"), (True, "foreign")):
            with self.subTest(authorized=authorized, owner=owner), TemporaryDirectory() as tmp:
                task, _, _, pr_path = fixture(Path(tmp), failed_scheduler=True)
                result = lifecycle.mod.finalize(lifecycle.mod.resolve_context(task), close_authorized=authorized,
                                               pr_json=pr_path, current_owner=owner)
                self.assertNotEqual(result.outcome, "finalized")
                self.assertTrue((task / ".lock").exists())
                self.assertIn("In progress", (task / "checklist.md").read_text())
