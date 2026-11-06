#!/usr/bin/env python3
"""Repository enrollment and retained explicit legacy proof/control contracts.

Routine task-alarm observation/retrospective tests moved to branch-health owners.
Shared legacy fixtures remain for independently consumed coverage and repair.
"""
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SPEC = importlib.util.spec_from_file_location("rh_kanban_remote_ci", HARNESS_ROOT / "runtime/agent/rh-kanban-remote-ci.py")
mod = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = mod
assert SPEC.loader
SPEC.loader.exec_module(mod)


def canonical():
    return {
        "schemaVersion": 1, "modeType": "Dispatcher-managed", "autonomyLevel": "A3", "ownerSession": None,
        "lastUpdated": "2026-07-10T09:00:00Z", "allowedActions": [], "forbiddenActions": [], "timeBudget": None,
        "stopConditions": [], "lanePersona": None,
        "hitlGates": {"qaManualSmoke": False, "reviewPr": False, "deployRelease": False},
        "currentLane": "Coding", "substate": "Running", "returnCount": 0, "targetReturnLane": None,
        "repositories": [], "guardrails": [], "handoffNextAction": "continue", "handoffResumePrompt": None,
        "handoffEvidence": "baseline", "transitions": [], "pushback": None, "scheduler": None,
        "warnings": [], "historicalExecutionEvidence": [],
    }


class EnvGuard:
    def __init__(self, key, value):
        self.key, self.value = key, value
        self.previous = os.environ.get(key)

    def __enter__(self):
        os.environ[self.key] = self.value

    def __exit__(self, *_):
        if self.previous is None:
            os.environ.pop(self.key, None)
        else:
            os.environ[self.key] = self.previous


class RemoteCiRegistrationTests(unittest.TestCase):
    def make_task(self, root: Path, *, hosted_gate=False) -> Path:
        root.mkdir(parents=True, exist_ok=True)
        subprocess.run(["git", "init", "-q", str(root)], check=True)
        task = root / "epics/E0007-repohub-gui/T0679-async-task-linked-remote-ci-hygiene"
        task.mkdir(parents=True)
        (task / "checklist.md").write_text("# Task\n\n## Status: 🟡 In progress\n")
        metadata = canonical()
        if hosted_gate:
            metadata["stopConditions"] = ["hosted-ci"]
        (task / "kanban.json").write_text(json.dumps(metadata, indent=2) + "\n")
        return task

    def register_args(self, task: Path):
        return ["register", "--task", str(task), "--kind", "feature", "--repo-label", "repohub-gui",
                "--repository", "example-org/repohub-gui", "--workflow-name", "CI",
                "--workflow-path", ".github/workflows/ci.yaml", "--required-check", "Lint / Format / TS Build",
                "--target-branch", "feature", "--target-ref", "refs/heads/feature", "--required-sha", "abc123",
                "--pr-number", "42", "--pr-url", "https://github.com/example-org/repohub-gui/pull/42",
                "--registered-at", "2026-07-22T11:00:00Z"]

    def make_base_request(self, task: Path, *, state="failed", required_checks=None, required_sha="abc123"):
        return mod.build_request(kanban_path=task / "kanban.json", owner="example-org", name="repohub-gui",
            repo_label="repohub-gui", kind="base", workflow={"name": "CI", "path": ".github/workflows/ci.yaml", "id": None},
            required_checks=required_checks if required_checks is not None else
                ["Classify changed paths", "Lint / Format / TS Build", "Rust Build", "Rust Clippy"],
            target_branch="main", target_ref="refs/heads/main", required_sha=required_sha,
            pull_request={"number": 739, "url": "https://github.com/example-org/repohub-gui/pull/739"},
            registered_at="2026-07-22T11:00:00Z", state=state)

    def replacement_runs(self, branch, head="def456", status="queued"):
        return [
            {"databaseId": 100, "url": "https://github.com/example-org/repohub-gui/actions/runs/100",
             "headSha": "abc123", "headBranch": branch, "status": "completed", "conclusion": "cancelled",
             "workflowName": "CI", "createdAt": "2026-07-22T12:00:00Z", "updatedAt": "2026-07-22T12:20:00Z"},
            {"databaseId": 101, "url": "https://github.com/example-org/repohub-gui/actions/runs/101",
             "headSha": head, "headBranch": branch, "status": status, "conclusion": None,
             "workflowName": "CI", "createdAt": "2026-07-22T12:05:00Z"},
        ]

    def test_default_registration_is_idempotent_and_keeps_packet_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_task(Path(tmp))
            path = task / "kanban.json"
            before = path.read_bytes()
            results = []
            for _ in range(2):
                output = io.StringIO()
                with redirect_stdout(output):
                    self.assertEqual(mod.main(self.register_args(task)), 0)
                results.append(json.loads(output.getvalue()))
            self.assertTrue(results[0]["changed"])
            self.assertFalse(results[1]["changed"])
            self.assertEqual(results[0]["associationId"], results[1]["associationId"])
            self.assertEqual(path.read_bytes(), before)
            from branch_health_store import Store
            value = Store(Path(tmp)).load()
            self.assertEqual(list(value["repositories"]), ["example-org/repohub-gui"])
            self.assertEqual(len(value["tasks"]), 1)
            self.assertIsNone(next(iter(value["tasks"].values()))["result"])

    def test_default_enrollment_needs_no_guessed_workflow(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_task(Path(tmp))
            args = self.register_args(task)
            for flag in ("--workflow-name", "--workflow-path", "--required-check"):
                index = args.index(flag)
                del args[index:index + 2]
            with redirect_stdout(io.StringIO()):
                self.assertEqual(mod.main(args), 0)
            self.assertNotIn("remoteCi", json.loads((task / "kanban.json").read_text()))

    def test_explicit_hosted_gate_keeps_separate_legacy_coverage_contract(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_task(Path(tmp), hosted_gate=True)
            with redirect_stdout(io.StringIO()):
                self.assertEqual(mod.main(self.register_args(task)), 0)
            metadata = json.loads((task / "kanban.json").read_text())
            self.assertEqual(metadata["stopConditions"], ["hosted-ci"])
            self.assertEqual(len(metadata["remoteCi"]["activeRequests"]), 1)
            self.assertFalse(mod.retained_contract_passed(metadata, metadata["remoteCi"]["activeRequests"][0], require_job_coverage=True))

    def test_monitoring_enrollment_cannot_substitute_for_explicit_workflow_coverage(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_task(Path(tmp), hosted_gate=True)
            pr = {"number": 42, "url": "https://github.com/example-org/repohub-gui/pull/42",
                  "headRefName": "feature", "headRefOid": "a" * 40, "baseRefName": "main"}
            path = Path(tmp) / "pr.json"
            path.write_text(json.dumps(pr))
            with patch.object(mod, "workflow_from_pr", return_value={"name": None, "path": None, "id": None}), self.assertRaisesRegex(SystemExit, "explicit hosted-CI gate"):
                mod.main(["register-pr-json", "--task", str(task), "--pr-json", str(path), "--kind", "feature"])
            self.assertEqual(json.loads((task / "kanban.json").read_text())["stopConditions"], ["hosted-ci"])
            from branch_health_store import Store
            self.assertIn("example-org/repohub-gui", Store(Path(tmp)).load()["repositories"])

    def test_retired_observer_and_executor_are_not_compatibility_backdoors(self):
        for symbol in ("observe_kanban", "retrospective_feature_success", "process_merge_pending_request", "request_diagnostics"):
            self.assertFalse(hasattr(mod, symbol), symbol)

    def test_release_path_is_not_truncated_for_explicit_coverage(self):
        self.assertEqual(mod.request_target_branch({"targetRef": "refs/heads/release/foo"}), "release/foo")
        request = {"targetRef": "refs/heads/release/foo", "targetBranch": None,
                   "repository": {"owner": "example", "name": "source"}, "workflow": {"name": "CI"}}
        with patch.object(mod, "gh_json", return_value=[]) as provider:
            mod.candidate_runs(request)
        args = provider.call_args.args[0]
        self.assertEqual(args[args.index("--branch") + 1], "release/foo")

    def test_delegated_merge_does_not_parse_lifecycle_evidence(self):
        fixtures = json.loads((HARNESS_ROOT / "tests/fixtures/t1197-recorded-evidence.json").read_text())
        grant = {"requiredSha": "abc123", "mergeDelegation": {"state": "granted", "headSha": "abc123", "generation": 1, "executionStartedAt": None}}
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_task(Path(tmp))
            (task / "terminal-readiness.json").write_text("malformed optional selector")
            before = {p.name: p.read_bytes() for p in task.iterdir()}
            for evidence in [*fixtures.values(), "Final smoke failed.", "Local validation failed.", "Runtime error.", "Admin bypass used.", ""]:
                with self.subTest(evidence=evidence):
                    mod.validate_delegation_authority({**canonical(), "handoffEvidence": evidence}, grant, 1)
            self.assertEqual(before, {p.name: p.read_bytes() for p in task.iterdir()})

    def test_delegated_action_keeps_stop_pause_without_report_admission(self):
        grant = {"requiredSha": "abc123", "mergeDelegation": {"state": "granted", "headSha": "abc123", "generation": 1, "executionStartedAt": None}}
        for gate in [{"stopRequested": True}, {"pauseRequested": True}]:
            with self.subTest(gate=gate), self.assertRaises(RuntimeError):
                mod.validate_delegation_authority({"scheduler": gate}, grant, 1)
        with self.assertRaisesRegex(RuntimeError, "explicit grant"):
            mod.validate_delegation_authority(canonical(), {"requiredSha": "abc123"})

    def test_pending_replacement_refuses_unproven_or_independently_failed_evidence(self):
        cases = ("behind", "diverged", "compare-error", "wrong-branch", "wrong-workflow", "wrong-repo",
                 "missing-order", "equal-order", "older", "same-run", "failed-job", "old-failed-job",
                 "failure", "timed_out", "action_required", "changed-contract", "no-replacement")
        for case in cases:
            with self.subTest(case=case), tempfile.TemporaryDirectory() as tmp:
                task = self.make_task(Path(tmp))
                request = self.make_base_request(task, required_checks=["Lint / Format / TS Build"])
                runs = self.replacement_runs("main")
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
                with patch.object(mod, "candidate_runs", return_value=runs), patch.object(mod, "base_sha_covered", side_effect=covered), patch.object(mod, "relevant_checks", side_effect=checks):
                    _, updated, _ = mod.observe_request(request)
                self.assertEqual(updated["state"], "failed")

    def test_evicted_failure_same_run_retry_and_jobs_unavailable_remain_gated(self):
        for case in ("evicted", "same-run-retry", "jobs-error"):
            with self.subTest(case=case), tempfile.TemporaryDirectory() as tmp:
                request = self.make_base_request(self.make_task(Path(tmp)), required_checks=["Lint / Format / TS Build"])
                runs = self.replacement_runs("main")
                request["lastObservation"] = mod.observation_from_run(request, runs[0], [])
                if case == "evicted": runs = runs[1:]
                elif case == "same-run-retry":
                    runs = runs[1:]
                    runs[0].update(databaseId=100, url=request["lastObservation"]["runUrl"])
                with patch.object(mod, "candidate_runs", return_value=runs), patch.object(mod, "gh_json", side_effect=RuntimeError("historical witness unavailable")), patch.object(mod, "base_sha_covered", return_value=True), patch.object(mod, "relevant_checks", side_effect=RuntimeError("jobs unavailable") if case == "jobs-error" else None, return_value=[]):
                    _, updated, _ = mod.observe_request(request)
                self.assertEqual(updated["state"], "failed")
                self.assertEqual(updated["lastObservation"]["runId"], 100)

    def test_newer_pending_required_failure_is_not_hidden_by_older_success(self):
        with tempfile.TemporaryDirectory() as tmp:
            request = self.make_base_request(self.make_task(Path(tmp)), required_checks=["Lint / Format / TS Build"])
            runs = self.replacement_runs("main", status="in_progress")
            runs[0]["conclusion"] = "success"
            def jobs(_repo, run, _required):
                return [{"name": "Lint / Format / TS Build", "status": "completed", "conclusion": "failure" if run["databaseId"] == 101 else "success", "detailsUrl": None}]
            with patch.object(mod, "candidate_runs", return_value=sorted(runs, key=mod.run_sort_key, reverse=True)), patch.object(mod, "base_sha_covered", return_value=True), patch.object(mod, "relevant_checks", side_effect=jobs):
                action, updated, _ = mod.observe_request(request)
            self.assertEqual(action, "retained")
            self.assertEqual(updated["state"], "failed")
            self.assertEqual(updated["lastObservation"]["runId"], 101)

    def test_successful_replacement_preserves_failure_and_requires_provider_contract(self):
        cases = ("valid", "missing-order", "same-run", "wrong-workflow", "wrong-repo", "wrong-branch",
                 "older", "not-covered", "jobs-error", "failed-job", "pending-job", "evicted")
        for case in cases:
            with self.subTest(case=case), tempfile.TemporaryDirectory() as tmp:
                request = self.make_base_request(self.make_task(Path(tmp)), required_checks=["CI"])
                runs = self.replacement_runs("main", status="completed")
                runs[0]["conclusion"], runs[1]["conclusion"] = "failure", "success"
                request["lastObservation"] = mod.observation_from_run(request, runs[0], [])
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
                with patch.object(mod, "candidate_runs", return_value=sorted(runs, key=mod.run_sort_key, reverse=True)), patch.object(mod, "gh_json", side_effect=RuntimeError("historical witness unavailable")), patch.object(mod, "base_sha_covered", side_effect=lambda _repo, required, head: head == required or case != "not-covered"), patch.object(mod, "relevant_checks", side_effect=jobs):
                    action, updated, entries = mod.observe_request(request)
                if case == "valid":
                    self.assertEqual(action, "success-cleared")
                    self.assertIsNone(updated)
                    self.assertEqual([entry["conclusion"] for entry in entries], ["failure", "success"])
                    self.assertTrue(all(entry["requestIds"] == [request["requestId"]] for entry in entries))
                else:
                    self.assertNotEqual(action, "success-cleared")
                    self.assertEqual(updated["state"], "failed")

    def test_candidate_order_ignores_late_cancellation_update(self):
        with patch.object(mod, "gh_json", return_value=self.replacement_runs("main")):
            request = {"repository": {"owner": "example-org", "name": "repohub-gui"},
                       "workflow": {"path": ".github/workflows/ci.yaml"}, "targetBranch": "main"}
            self.assertEqual([mod.run_id(run) for run in mod.candidate_runs(request)], [101, 100])
