from pathlib import Path
import unittest
from unittest.mock import patch

import remote_ci_observation as observation
from remote_ci_fixture import make_base_request, replacement_runs
from remote_ci_receipt_compat import run_id, run_sort_key


TASK = Path("/workspace/epics/E0007-repohub-gui/T0679-async-task-linked-remote-ci-hygiene")


class RemoteCiObservationTests(unittest.TestCase):
    def test_candidate_runs_keep_the_full_branch_name(self):
        request = {"targetRef": "refs/heads/release/foo", "targetBranch": None,
                   "repository": {"owner": "example", "name": "source"}, "workflow": {"name": "CI"}}
        with patch.object(observation, "gh_json", return_value=[]) as provider:
            observation.candidate_runs(request)
        args = provider.call_args.args[0]
        self.assertEqual(args[args.index("--branch") + 1], "release/foo")

    def test_pending_replacement_refuses_unproven_or_independently_failed_evidence(self):
        cases = ("behind", "diverged", "compare-error", "wrong-branch", "wrong-workflow", "wrong-repo",
                 "missing-order", "equal-order", "older", "same-run", "failed-job", "old-failed-job",
                 "failure", "timed_out", "action_required", "changed-contract", "no-replacement")
        for case in cases:
            with self.subTest(case=case):
                request = make_base_request(TASK, required_checks=["Lint / Format / TS Build"])
                runs = replacement_runs("main")
                if case in ("failure", "timed_out", "action_required"): runs[0]["conclusion"] = case
                elif case == "wrong-branch": runs[1]["headBranch"] = "other"
                elif case == "wrong-workflow": runs[1]["workflowName"] = "Other"
                elif case == "wrong-repo": runs[1]["url"] = "https://github.com/foreign/repo/actions/runs/101"
                elif case == "missing-order": runs[1].pop("createdAt")
                elif case == "equal-order": runs[1]["createdAt"] = runs[0]["createdAt"]
                elif case == "older": runs[1]["createdAt"] = "2026-07-22T11:55:00Z"
                elif case == "same-run": runs[1].update(databaseId=100, url=runs[0]["url"])
                elif case == "changed-contract": request["requiredChecks"] = ["Changed check"]
                elif case == "no-replacement": runs = runs[:1]
                def checks(_repository, run, _required):
                    failing_id = 101 if case == "failed-job" else 100 if case == "old-failed-job" else -1
                    return [{"name": "Lint / Format / TS Build", "status": "completed", "conclusion": "failure", "detailsUrl": None}] if run["databaseId"] == failing_id else []
                def covered(_repo, required, head):
                    if head == required: return True
                    if case == "compare-error": raise RuntimeError("compare unavailable")
                    return case not in ("behind", "diverged")
                with patch.object(observation, "candidate_runs", return_value=runs), patch.object(observation, "base_sha_covered", side_effect=covered), patch.object(observation, "relevant_checks", side_effect=checks):
                    _, updated, _ = observation.observe_request(request)
                self.assertEqual(updated["state"], "failed")

    def test_evicted_failure_same_run_retry_and_jobs_unavailable_remain_gated(self):
        for case in ("evicted", "same-run-retry", "jobs-error"):
            with self.subTest(case=case):
                request = make_base_request(TASK, required_checks=["Lint / Format / TS Build"])
                runs = replacement_runs("main")
                request["lastObservation"] = observation.observation_from_run(request, runs[0], [])
                if case == "evicted": runs = runs[1:]
                elif case == "same-run-retry":
                    runs = runs[1:]
                    runs[0].update(databaseId=100, url=request["lastObservation"]["runUrl"])
                with patch.object(observation, "candidate_runs", return_value=runs), patch.object(observation, "gh_json", side_effect=RuntimeError("historical witness unavailable")), patch.object(observation, "base_sha_covered", return_value=True), patch.object(observation, "relevant_checks", side_effect=RuntimeError("jobs unavailable") if case == "jobs-error" else None, return_value=[]):
                    _, updated, _ = observation.observe_request(request)
                self.assertEqual(updated["state"], "failed")
                self.assertEqual(updated["lastObservation"]["runId"], 100)

    def test_newer_pending_required_failure_is_not_hidden_by_older_success(self):
        request = make_base_request(TASK, required_checks=["Lint / Format / TS Build"])
        runs = replacement_runs("main", status="in_progress")
        runs[0]["conclusion"] = "success"
        def jobs(_repo, run, _required):
            return [{"name": "Lint / Format / TS Build", "status": "completed", "conclusion": "failure" if run["databaseId"] == 101 else "success", "detailsUrl": None}]
        with patch.object(observation, "candidate_runs", return_value=sorted(runs, key=run_sort_key, reverse=True)), patch.object(observation, "base_sha_covered", return_value=True), patch.object(observation, "relevant_checks", side_effect=jobs):
            action, updated, _ = observation.observe_request(request)
        self.assertEqual(action, "retained")
        self.assertEqual(updated["state"], "failed")
        self.assertEqual(updated["lastObservation"]["runId"], 101)

    def test_successful_replacement_preserves_failure_and_requires_provider_contract(self):
        cases = ("valid", "missing-order", "same-run", "wrong-workflow", "wrong-repo", "wrong-branch",
                 "older", "not-covered", "jobs-error", "failed-job", "pending-job", "evicted")
        for case in cases:
            with self.subTest(case=case):
                request = make_base_request(TASK, required_checks=["CI"])
                runs = replacement_runs("main", status="completed")
                runs[0]["conclusion"], runs[1]["conclusion"] = "failure", "success"
                request["lastObservation"] = observation.observation_from_run(request, runs[0], [])
                if case == "missing-order": runs[1].pop("createdAt")
                elif case == "same-run": runs[1].update(databaseId=100, url=runs[0]["url"])
                elif case == "wrong-workflow": runs[1]["workflowName"] = "Other"
                elif case == "wrong-repo": runs[1]["url"] = "https://github.com/foreign/repo/actions/runs/101"
                elif case == "wrong-branch": runs[1]["headBranch"] = "other"
                elif case == "older": runs[1]["createdAt"] = "2026-07-22T11:00:00Z"
                elif case == "evicted": runs = runs[1:]
                def jobs(_repo, run, _required):
                    if case == "jobs-error": raise RuntimeError("provider jobs unavailable")
                    return [{"name": "CI", "status": "in_progress" if case == "pending-job" else "completed",
                             "conclusion": "failure" if run["databaseId"] == 100 or case == "failed-job" else
                             None if case == "pending-job" else "success", "detailsUrl": None}]
                with patch.object(observation, "candidate_runs", return_value=sorted(runs, key=run_sort_key, reverse=True)), patch.object(observation, "gh_json", side_effect=RuntimeError("historical witness unavailable")), patch.object(observation, "base_sha_covered", side_effect=lambda _repo, required, head: head == required or case != "not-covered"), patch.object(observation, "relevant_checks", side_effect=jobs):
                    action, updated, entries = observation.observe_request(request)
                if case == "valid":
                    self.assertEqual(action, "success-cleared")
                    self.assertIsNone(updated)
                    self.assertEqual([entry["conclusion"] for entry in entries], ["failure", "success"])
                    self.assertTrue(all(entry["requestIds"] == [request["requestId"]] for entry in entries))
                else:
                    self.assertNotEqual(action, "success-cleared")
                    self.assertEqual(updated["state"], "failed")

    def test_candidate_order_ignores_late_cancellation_update(self):
        with patch.object(observation, "gh_json", return_value=replacement_runs("main")):
            request = {"repository": {"owner": "example-org", "name": "repohub-gui"},
                       "workflow": {"path": ".github/workflows/ci.yaml"}, "targetBranch": "main"}
            self.assertEqual([run_id(run) for run in observation.candidate_runs(request)], [101, 100])
