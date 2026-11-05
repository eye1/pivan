#!/usr/bin/env python3
import importlib.util
import hashlib
import fcntl
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SPEC = importlib.util.spec_from_file_location(
    "rh_kanban_remote_ci", HARNESS_ROOT / "runtime" / "agent" / "rh-kanban-remote-ci.py"
)
mod = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = mod
assert SPEC.loader
SPEC.loader.exec_module(mod)


def canonical():
    return {
        "schemaVersion": 1,
        "modeType": "Dispatcher-managed",
        "autonomyLevel": "A3",
        "ownerSession": None,
        "lastUpdated": "2026-07-10T09:00:00Z",
        "allowedActions": [],
        "forbiddenActions": [],
        "timeBudget": None,
        "stopConditions": [],
        "lanePersona": None,
        "hitlGates": {"qaManualSmoke": False, "reviewPr": False, "deployRelease": False},
        "currentLane": "Coding",
        "substate": "Running",
        "returnCount": 0,
        "targetReturnLane": None,
        "repositories": [],
        "guardrails": [],
        "handoffNextAction": "continue",
        "handoffResumePrompt": None,
        "handoffEvidence": "baseline",
        "transitions": [],
        "pushback": None,
        "scheduler": None,
        "warnings": [],
        "historicalExecutionEvidence": [],
    }


class EnvGuard:
    def __init__(self, key, value):
        self.key = key
        self.value = value
        self.previous = os.environ.get(key)

    def __enter__(self):
        os.environ[self.key] = self.value

    def __exit__(self, *_):
        if self.previous is None:
            os.environ.pop(self.key, None)
        else:
            os.environ[self.key] = self.previous


class RemoteCiRegistrationTests(unittest.TestCase):
    def make_task(self, root: Path) -> Path:
        task = root / "epics" / "E0007-repohub-gui" / "T0679-async-task-linked-remote-ci-hygiene"
        task.mkdir(parents=True)
        (task / "checklist.md").write_text("# Task\n\n## Status: 🟡 In progress\n")
        (task / "kanban.json").write_text(json.dumps(canonical(), indent=2) + "\n")
        return task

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

    def register_args(self, task: Path):
        return [
            "register",
            "--task", str(task),
            "--kind", "feature",
            "--repo-label", "repohub-gui",
            "--repository", "example-org/repohub-gui",
            "--workflow-name", "CI",
            "--workflow-path", ".github/workflows/ci.yaml",
            "--required-check", "Lint / Format / TS Build",
            "--target-branch", "feature",
            "--target-ref", "refs/heads/feature",
            "--required-sha", "abc123",
            "--pr-number", "42",
            "--pr-url", "https://github.com/example-org/repohub-gui/pull/42",
            "--registered-at", "2026-07-22T11:00:00Z",
        ]

    def make_base_request(
        self,
        task: Path,
        *,
        state: str = "failed",
        required_checks=None,
        required_sha: str = "abc123",
    ) -> dict:
        return mod.build_request(
            kanban_path=task / "kanban.json",
            owner="example-org",
            name="repohub-gui",
            repo_label="repohub-gui",
            kind="base",
            workflow={"name": "CI", "path": ".github/workflows/ci.yaml", "id": None},
            required_checks=required_checks
            if required_checks is not None
            else ["Classify changed paths", "Lint / Format / TS Build", "Rust Build", "Rust Clippy"],
            target_branch="main",
            target_ref="refs/heads/main",
            required_sha=required_sha,
            pull_request={"number": 739, "url": "https://github.com/example-org/repohub-gui/pull/739"},
            registered_at="2026-07-22T11:00:00Z",
            state=state,
        )

    def replacement_runs(self, branch, head="def456", status="queued"):
        return [
            {"databaseId": 100, "url": "https://github.com/example-org/repohub-gui/actions/runs/100",
             "headSha": "abc123", "headBranch": branch, "status": "completed",
             "conclusion": "cancelled", "workflowName": "CI",
             "createdAt": "2026-07-22T12:00:00Z", "updatedAt": "2026-07-22T12:20:00Z"},
            {"databaseId": 101, "url": "https://github.com/example-org/repohub-gui/actions/runs/101",
             "headSha": head, "headBranch": branch, "status": status,
             "conclusion": None, "workflowName": "CI", "createdAt": "2026-07-22T12:05:00Z"},
        ]

    def test_cancelled_then_covering_pending_remains_pending_and_retains_history(self):
        for kind in ("feature", "base"):
            for head in ("abc123", "def456"):
                for status in ("queued", "in_progress"):
                    with self.subTest(kind=kind, head=head, status=status), tempfile.TemporaryDirectory() as tmp:
                        task = self.make_task(Path(tmp))
                        request = self.make_base_request(task, required_checks=["Lint / Format / TS Build"])
                        request["kind"] = kind
                        request["targetBranch"] = "feature" if kind == "feature" else "main"
                        request["targetRef"] = "refs/heads/" + request["targetBranch"]
                        request["requestId"] = mod.deterministic_request_id(request)
                        metadata = canonical()
                        metadata["remoteCi"] = {"activeRequests": [request], "runHistory": []}
                        path = task / "kanban.json"
                        path.write_text(json.dumps(metadata))
                        runs = self.replacement_runs(request["targetBranch"], head, status)
                        with patch.object(mod, "candidate_runs", return_value=runs), patch.object(
                            mod, "base_sha_covered", return_value=True
                        ), patch.object(mod, "relevant_checks", return_value=[]):
                            result = mod.observe_kanban(path)
                        self.assertEqual((result["active"], result["failed"], result["resolved"]), (1, 0, 0))
                        persisted = json.loads(path.read_text())
                        active = persisted["remoteCi"]["activeRequests"][0]
                        self.assertEqual(active["state"], "pending")
                        self.assertEqual(active["lastObservation"]["runId"], 101)
                        self.assertEqual(persisted["remoteCi"]["runHistory"][0]["conclusion"], "cancelled")
                        self.assertEqual(persisted["scheduler"], metadata["scheduler"])
                        mod.load_validator().validate(persisted, profile="active")
                        runs[1].update(status="completed", conclusion="success")
                        jobs = [{"name": "Lint / Format / TS Build", "status": "completed", "conclusion": "success", "detailsUrl": None}]
                        with patch.object(mod, "candidate_runs", return_value=sorted(runs, key=mod.run_sort_key, reverse=True)), patch.object(mod, "base_sha_covered", return_value=True), patch.object(mod, "relevant_checks", return_value=jobs):
                            success = mod.observe_kanban(path)
                        self.assertEqual((success["active"], success["resolved"], success["failed"]), (0, 1, 0))
                        history = json.loads(path.read_text())["remoteCi"]["runHistory"]
                        self.assertEqual({item["conclusion"] for item in history}, {"cancelled", "success"})

    def test_pending_replacement_refuses_unproven_or_independently_failed_evidence(self):
        cases = ("behind", "diverged", "compare-error", "wrong-branch", "wrong-workflow", "wrong-repo",
                 "missing-order", "equal-order", "older", "same-run", "failed-job", "old-failed-job",
                 "failure", "timed_out", "action_required", "changed-contract", "no-replacement")
        for case in cases:
            with self.subTest(case=case), tempfile.TemporaryDirectory() as tmp:
                task = self.make_task(Path(tmp))
                request = self.make_base_request(task, required_checks=["Lint / Format / TS Build"])
                runs = self.replacement_runs("main")
                if case in ("failure", "timed_out", "action_required"):
                    runs[0]["conclusion"] = case
                elif case == "wrong-branch":
                    runs[1]["headBranch"] = "other"
                elif case == "wrong-workflow":
                    runs[1]["workflowName"] = "Other"
                elif case == "wrong-repo":
                    runs[1]["url"] = "https://github.com/foreign/repo/actions/runs/101"
                elif case == "missing-order":
                    runs[1].pop("createdAt")
                elif case == "equal-order":
                    runs[1]["createdAt"] = runs[0]["createdAt"]
                elif case == "older":
                    runs[1]["createdAt"] = "2026-07-22T11:55:00Z"
                elif case == "same-run":
                    runs[1]["databaseId"] = 100
                    runs[1]["url"] = runs[0]["url"]
                elif case == "changed-contract":
                    request["requiredChecks"] = ["Changed check"]
                elif case == "no-replacement":
                    runs = runs[:1]
                def checks(_repository, run, _required):
                    failing_id = 101 if case == "failed-job" else 100 if case == "old-failed-job" else -1
                    return [{"name": "Lint / Format / TS Build", "status": "completed", "conclusion": "failure", "detailsUrl": None}] if run["databaseId"] == failing_id else []
                # Exact cancellation remains covered even if descendant compare is unavailable.
                def covered(_repo, required, head):
                    if head == required:
                        return True
                    if case == "compare-error":
                        raise RuntimeError("compare unavailable")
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
                if case == "evicted":
                    runs = runs[1:]
                elif case == "same-run-retry":
                    runs = runs[1:]
                    runs[0]["databaseId"] = 100
                    runs[0]["url"] = request["lastObservation"]["runUrl"]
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
                runs[0]["conclusion"] = "failure"
                runs[1]["conclusion"] = "success"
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
                with patch.object(mod, "candidate_runs", return_value=sorted(runs, key=mod.run_sort_key, reverse=True)), patch.object(mod, "gh_json", side_effect=RuntimeError("historical witness unavailable")), patch.object(
                    mod, "base_sha_covered", side_effect=lambda _repo, required, head: head == required or case != "not-covered"
                ), patch.object(mod, "relevant_checks", side_effect=jobs):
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

    def test_idle_observation_does_not_allocate_scratch(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            for remote in (None, {"activeRequests": [], "runHistory": []}):
                metadata = canonical()
                if remote is not None:
                    metadata["remoteCi"] = remote
                (task / "kanban.json").write_text(json.dumps(metadata))
                before = (task / "kanban.json").read_bytes()
                result = mod.observe_kanban(task / "kanban.json")
                self.assertEqual(result["active"], 0)
                self.assertFalse(result["changed"])
                self.assertFalse((root / "tmp").exists())
                self.assertEqual((task / "kanban.json").read_bytes(), before)

    def test_malformed_idle_observation_retains_diagnostics_without_scratch(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            (task / "kanban.json").write_text("{broken")
            result = mod.observe_kanban(task / "kanban.json")
            self.assertEqual(result["unavailable"], 1)
            self.assertIn("error", result)
            self.assertFalse((root / "tmp").exists())
            (task / "kanban.json").write_text(json.dumps({"schemaVersion": 99}))
            with self.assertRaises((ValueError, RuntimeError)):
                mod.observe_kanban(task / "kanban.json")
            self.assertFalse((root / "tmp").exists())

    def test_explicit_idle_delegation_still_refuses(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_task(Path(tmp))
            with self.assertRaisesRegex(RuntimeError, "stale delegation"):
                mod.observe_kanban(task / "kanban.json", request_id="stale", expected_head="abc")

    def test_register_is_idempotent_and_preserves_lifecycle_fields(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_task(Path(tmp))
            self.assertEqual(mod.main(self.register_args(task)), 0)
            first = json.loads((task / "kanban.json").read_text())
            self.assertEqual(first["currentLane"], "Coding")
            self.assertEqual(len(first["remoteCi"]["activeRequests"]), 1)
            request_id = first["remoteCi"]["activeRequests"][0]["requestId"]

            self.assertEqual(mod.main(self.register_args(task)), 0)
            second = json.loads((task / "kanban.json").read_text())
            self.assertEqual(len(second["remoteCi"]["activeRequests"]), 1)
            self.assertEqual(second["remoteCi"]["activeRequests"][0]["requestId"], request_id)
            self.assertEqual(second["scheduler"], None)

    def test_register_pr_json_feature_and_base_from_authoritative_pr_metadata(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            repo = root / "repo"
            workflow_dir = repo / ".github" / "workflows"
            workflow_dir.mkdir(parents=True)
            (workflow_dir / "ci.yaml").write_text("name: CI\non: [push]\n")
            pr_json = root / "pr.json"
            pr_json.write_text(
                json.dumps(
                    {
                        "number": 42,
                        "url": "https://github.com/example-org/repohub-gui/pull/42",
                        "state": "MERGED",
                        "headRefName": "feature",
                        "headRefOid": "abc123",
                        "baseRefName": "main",
                        "mergeCommit": {"oid": "def456"},
                        "statusCheckRollup": [
                            {
                                "name": "Lint / Format / TS Build",
                                "workflowName": "CI",
                                "status": "COMPLETED",
                                "conclusion": "SUCCESS",
                            }
                        ],
                    }
                )
                + "\n"
            )

            self.assertEqual(
                mod.main(
                    [
                        "register-pr-json",
                        "--task", str(task),
                        "--pr-json", str(pr_json),
                        "--kind", "feature",
                        "--repo-label", "repohub-gui",
                        "--repo-path", str(repo),
                        "--registered-at", "2026-07-22T11:00:00Z",
                    ]
                ),
                0,
            )
            self.assertEqual(
                mod.main(
                    [
                        "register-pr-json",
                        "--task", str(task),
                        "--pr-json", str(pr_json),
                        "--kind", "base",
                        "--registered-at", "2026-07-22T11:01:00Z",
                    ]
                ),
                0,
            )
            metadata = json.loads((task / "kanban.json").read_text())
            requests = metadata["remoteCi"]["activeRequests"]
            self.assertEqual({request["kind"] for request in requests}, {"base"})
            self.assertEqual({request["requiredSha"] for request in requests}, {"def456"})
            self.assertEqual(requests[0]["requiredChecks"], ["Lint / Format / TS Build"])

    def test_base_registration_reuses_enrolled_contract_and_skips_unconfigured_repo(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            self.assertEqual(mod.main(self.register_args(task)), 0)
            pr_json = root / "merged-prs.json"
            pr_json.write_text(
                json.dumps([
                    {
                        "number": 42,
                        "url": "https://github.com/example-org/repohub-gui/pull/42",
                        "state": "MERGED",
                        "baseRefName": "main",
                        "mergeCommit": {"oid": "def456"},
                        "statusCheckRollup": [],
                    },
                    {
                        "number": 7,
                        "url": "https://github.com/example-org/km-repo-tasks/pull/7",
                        "state": "MERGED",
                        "baseRefName": "main",
                        "mergeCommit": {"oid": "workspace789"},
                        "statusCheckRollup": [],
                    },
                ]) + "\n"
            )

            self.assertEqual(
                mod.main([
                    "register-pr-json",
                    "--task", str(task),
                    "--pr-json", str(pr_json),
                    "--kind", "base",
                    "--registered-at", "2026-07-22T11:02:00Z",
                ]),
                0,
            )
            metadata = json.loads((task / "kanban.json").read_text())
            requests = metadata["remoteCi"]["activeRequests"]
            self.assertEqual(len(requests), 1)
            self.assertEqual({request["repository"]["name"] for request in requests}, {"repohub-gui"})
            base = next(request for request in requests if request["kind"] == "base")
            self.assertEqual(base["workflow"]["name"], "CI")
            self.assertEqual(base["requiredSha"], "def456")

    def test_base_registration_retains_observed_pending_feature_until_success(self):
        for status in ("queued", "in_progress"):
            for cancelled in (False, True):
                with self.subTest(status=status, cancelled=cancelled), tempfile.TemporaryDirectory() as tmp:
                    task = self.make_task(Path(tmp))
                    self.assertEqual(mod.main(self.register_args(task)), 0)
                    path = task / "kanban.json"
                    metadata = json.loads(path.read_text())
                    feature = metadata["remoteCi"]["activeRequests"][0]
                    run = self.replacement_runs("feature", "abc123", status)[1]
                    feature["lastObservation"] = mod.observation_from_run(feature, run, [])
                    history = metadata["remoteCi"]["runHistory"]
                    if cancelled:
                        history.append(mod.history_from_observation(feature, mod.observation_from_run(
                            feature, self.replacement_runs("feature")[0], [])))
                    metadata["futureField"] = {"opaque": ["preserve"]}
                    path.write_text(json.dumps(metadata))
                    base = self.make_base_request(task, state="pending", required_sha="def456",
                                                  required_checks=feature["requiredChecks"])
                    base["pullRequest"] = feature["pullRequest"]
                    base["requestId"] = mod.deterministic_request_id(base)
                    for _ in range(2):
                        mod.upsert_request(path, base)
                        saved = json.loads(path.read_text())
                        self.assertIn(feature, saved["remoteCi"]["activeRequests"])
                        self.assertEqual(len(saved["remoteCi"]["activeRequests"]), 2)
                        self.assertEqual(saved["remoteCi"]["runHistory"], history)
                        self.assertEqual({k: v for k, v in saved.items() if k != "remoteCi"},
                                         {k: v for k, v in metadata.items() if k != "remoteCi"})
                    # Actual observed feature success still retires the contract
                    # and retains its attributed success receipt, not base identity.
                    run.update(status="completed", conclusion="success")
                    jobs = [{"name": feature["requiredChecks"][0], "status": "completed",
                             "conclusion": "success", "detailsUrl": None}]
                    with patch.object(mod, "candidate_runs", side_effect=lambda request: [run] if request["kind"] == "feature" else []), patch.object(mod, "relevant_checks", return_value=jobs):
                        mod.observe_kanban(path)
                    saved = json.loads(path.read_text())["remoteCi"]
                    self.assertNotIn(feature["requestId"], [r["requestId"] for r in saved["activeRequests"]])
                    self.assertTrue(any(feature["requestId"] in e["requestIds"] and e["conclusion"] == "success"
                                        for e in saved["runHistory"]))

    def test_public_registration_reports_only_actual_lock_contention_as_busy(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            path = task / "kanban.json"
            before = path.read_bytes()
            scratch = root / "tmp/E0007/T0679"
            scratch.mkdir(parents=True)
            for name in ("remote-ci-operation.lock", "remote-ci-control.lock"):
                lock = scratch / name
                with lock.open("a+") as holder:
                    fcntl.flock(holder, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    inode = lock.stat().st_ino
                    output = io.StringIO()
                    with redirect_stdout(output):
                        self.assertEqual(mod.main(self.register_args(task)), 2)
                    self.assertEqual(json.loads(output.getvalue()), {
                        "outcome": "busy", "reason": "remote-ci-lock-held",
                        "kanban": str(path.resolve()), "lock": name,
                    })
                    self.assertEqual(path.read_bytes(), before)
                    self.assertEqual(lock.stat().st_ino, inode)
            with patch.object(mod, "upsert_request", side_effect=RuntimeError("provider failure")):
                with self.assertRaisesRegex(RuntimeError, "provider failure"):
                    mod.main(self.register_args(task))
            with patch.object(mod, "upsert_request", side_effect=PermissionError("permission denied")):
                with self.assertRaises(PermissionError):
                    mod.main(self.register_args(task))

    def test_base_registration_removes_matching_feature_active_request(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            repo = root / "repo"
            workflow_dir = repo / ".github" / "workflows"
            workflow_dir.mkdir(parents=True)
            (workflow_dir / "ci.yaml").write_text("name: CI\non: [push]\n")
            pr_json = root / "pr.json"
            pr_json.write_text(
                json.dumps(
                    {
                        "number": 42,
                        "url": "https://github.com/example-org/repohub-gui/pull/42",
                        "state": "MERGED",
                        "headRefName": "feature",
                        "headRefOid": "abc123",
                        "baseRefName": "main",
                        "mergeCommit": {"oid": "def456"},
                        "statusCheckRollup": [
                            {
                                "name": "Lint / Format / TS Build",
                                "workflowName": "CI",
                                "status": "COMPLETED",
                                "conclusion": "SUCCESS",
                            }
                        ],
                    }
                )
                + "\n"
            )

            self.assertEqual(
                mod.main(
                    [
                        "register-pr-json",
                        "--task", str(task),
                        "--pr-json", str(pr_json),
                        "--kind", "feature",
                        "--repo-label", "repohub-gui",
                        "--repo-path", str(repo),
                        "--registered-at", "2026-07-22T11:00:00Z",
                    ]
                ),
                0,
            )
            self.assertEqual(
                mod.main(
                    [
                        "register-pr-json",
                        "--task", str(task),
                        "--pr-json", str(pr_json),
                        "--kind", "base",
                        "--repo-label", "repohub-gui",
                        "--repo-path", str(repo),
                        "--registered-at", "2026-07-22T11:01:00Z",
                    ]
                ),
                0,
            )

            metadata = json.loads((task / "kanban.json").read_text())
            requests = metadata["remoteCi"]["activeRequests"]
            self.assertEqual(len(requests), 1)
            self.assertEqual(requests[0]["kind"], "base")
            self.assertEqual(requests[0]["requiredSha"], "def456")

    def test_workspace_observe_isolates_malformed_kanban_and_keeps_valid_neighbor(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            valid_task = self.make_task(root)
            malformed_task = root / "epics" / "E0001-harness-improvements" / "T0165-terminal-verifier-ci-override-gate"
            malformed_task.mkdir(parents=True)
            malformed_text = '{"schemaVersion":1,"remoteCi":{"runHistory":[{"observedAt":"2026-08-24T11:18:47Z" "requestIds":[]}]}}\n'
            malformed_path = malformed_task / "kanban.json"
            malformed_path.write_text(malformed_text)

            stdout = io.StringIO()
            with redirect_stdout(stdout):
                self.assertEqual(mod.main(["observe", "--workspace", str(root)]), 0)
            summary = json.loads(stdout.getvalue())

            self.assertEqual(summary["tasks"], 2)
            self.assertEqual(summary["changed"], 0)
            self.assertEqual(summary["active"], 0)
            self.assertEqual(summary["resolved"], 0)
            self.assertEqual(summary["failed"], 0)
            self.assertEqual(summary["unavailable"], 1)
            self.assertEqual(summary["mergePending"], 0)
            self.assertEqual(malformed_path.read_text(), malformed_text)

            items = {item["path"]: item for item in summary["items"]}
            malformed = items[str(malformed_path.resolve())]
            self.assertFalse(malformed["changed"])
            self.assertEqual(malformed["active"], 0)
            self.assertEqual(malformed["resolved"], 0)
            self.assertEqual(malformed["failed"], 0)
            self.assertEqual(malformed["unavailable"], 1)
            self.assertEqual(malformed["mergePending"], 0)
            self.assertIn("Failed to parse kanban.json", malformed["error"])
            self.assertIn("Expecting ',' delimiter", malformed["error"])
            valid_path = str((valid_task / "kanban.json").resolve())
            self.assertIn(valid_path, items)
            self.assertEqual(items[valid_path]["unavailable"], 0)

    def test_observe_removes_merged_feature_when_main_history_supersedes_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            metadata = json.loads((task / "kanban.json").read_text())
            metadata["repositories"] = [
                {
                    "name": "repohub-gui",
                    "baseBranch": "main",
                    "featureBranch": "feature",
                    "deployTarget": None,
                    "pullRequests": [
                        {
                            "number": 42,
                            "url": "https://github.com/example-org/repohub-gui/pull/42",
                            "state": "merged",
                            "ci": "remote unavailable; main later passed",
                            "taskLink": "T0679",
                        }
                    ],
                }
            ]
            request = mod.build_request(
                kanban_path=task / "kanban.json",
                owner="example-org",
                name="repohub-gui",
                repo_label="repohub-gui",
                kind="feature",
                workflow={"name": "CI", "path": ".github/workflows/ci.yaml", "id": None},
                required_checks=[],
                target_branch="feature",
                target_ref="refs/heads/feature",
                required_sha="abc123",
                pull_request={"number": 42, "url": "https://github.com/example-org/repohub-gui/pull/42"},
                registered_at="2026-07-22T11:00:00Z",
                state="unavailable",
            )
            request["lastObservation"] = {
                "runId": None,
                "runUrl": None,
                "branch": "feature",
                "headSha": None,
                "status": None,
                "conclusion": None,
                "observedAt": "2026-07-22T12:00:00Z",
                "error": "branch deleted or rate limited",
                "checks": [],
            }
            metadata["remoteCi"] = {
                "activeRequests": [request],
                "runHistory": [
                    {
                        "runId": 100,
                        "attempt": None,
                        "runUrl": "https://github.com/example-org/repohub-gui/actions/runs/100",
                        "repository": {"label": "repohub-gui", "owner": "example-org", "name": "repohub-gui"},
                        "workflow": {"name": "CI", "path": ".github/workflows/ci.yaml", "id": None},
                        "branch": "main",
                        "headSha": "def456",
                        "status": "completed",
                        "conclusion": "success",
                        "observedAt": "2026-07-22T12:05:00Z",
                        "requestIds": ["base-request", request["requestId"]],
                        "epicId": "E0007",
                        "taskId": "T0679",
                        "checks": [{"name": "CI", "status": "completed", "conclusion": "success", "detailsUrl": None}],
                    }
                ],
            }
            (task / "kanban.json").write_text(json.dumps(metadata, indent=2) + "\n")

            result = mod.observe_kanban(task / "kanban.json")
            self.assertTrue(result["changed"])
            self.assertEqual(result["active"], 0)
            self.assertEqual(result["unavailable"], 0)
            self.assertEqual(result["resolved"], 1)
            updated = json.loads((task / "kanban.json").read_text())
            self.assertEqual(updated["remoteCi"]["activeRequests"], [])
            self.assertEqual(len(updated["remoteCi"]["runHistory"]), 1)

    def test_retired_merge_refuses_and_provider_confirmed_merge_registers_base(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            request = mod.build_request(
                kanban_path=task / "kanban.json",
                owner="example-org",
                name="repohub-gui",
                repo_label="repohub-gui",
                kind="feature",
                workflow={"name": "CI", "path": ".github/workflows/ci.yaml", "id": None},
                required_checks=["Lint / Format / TS Build"],
                target_branch="feature",
                target_ref="refs/heads/feature",
                required_sha="abc123",
                pull_request={"number": 42, "url": "https://github.com/example-org/repohub-gui/pull/42"},
                registered_at="2026-07-22T11:00:00Z",
                state="merge-pending",
            )
            metadata = canonical()
            metadata["handoffEvidence"] = "Local validation passed; final smoke passed; Release notes: fragment added."
            metadata["remoteCi"] = {"activeRequests": [request], "runHistory": []}
            (task / "kanban.json").write_text(json.dumps(metadata, indent=2) + "\n")
            bin_dir = root / "bin"
            bin_dir.mkdir()
            gh = bin_dir / "gh"
            gh.write_text(
                "#!/usr/bin/env python3\n"
                "import json, os, sys\n"
                "args=sys.argv[1:]\n"
                "merged=os.path.exists(os.environ['GH_MERGED_MARKER'])\n"
                "if args[0] == 'api':\n"
                "  endpoint=args[1]\n"
                "  if '/rules/branches/' in endpoint: payload=[]\n"
                "  elif '/protection' in endpoint: payload={'url':'https://api.github.com/fixture/protection','required_status_checks':{'contexts':['Lint / Format / TS Build']}}\n"
                "  elif '/branches/' in endpoint: payload={'name':'main','protected':True}\n"
                "  elif '/git/trees/' in endpoint: payload={'truncated':False,'tree':[]}\n"
                "  elif '/check-runs' in endpoint: payload={'total_count':1,'check_runs':[{'id':1,'name':'Lint / Format / TS Build','head_sha':'abc123','app':{'id':1},'status':'completed','conclusion':'success'}]}\n"
                "  elif '/statuses' in endpoint: payload=[]\n"
                "  else: sys.exit('unexpected provider read')\n"
                "  print(json.dumps(payload))\n"
                "elif args[:2] == ['pr','view']:\n"
                "  payload={'number':42,'url':'https://github.com/example-org/repohub-gui/pull/42','headRefName':'feature','headRefOid':'abc123','baseRefName':'main','statusCheckRollup':[{'name':'Lint / Format / TS Build','status':'completed','conclusion':'success'}]}\n"
                "  if merged:\n"
                "    payload.update({'state':'MERGED','mergedAt':'2026-07-22T12:00:00Z','mergeCommit':{'oid':'def456'}})\n"
                "  else:\n"
                "    payload.update({'state':'OPEN','mergedAt':None,'mergeCommit':None})\n"
                "  print(json.dumps(payload))\n"
                "elif args[:2] == ['pr','merge']:\n"
                "  open(os.environ['GH_MERGED_MARKER'],'w').write('1')\n"
                "  print('merged')\n"
                "else:\n"
                "  print(json.dumps({}))\n"
            )
            gh.chmod(0o755)
            with EnvGuard("PATH", f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"), EnvGuard(
                "GH_MERGED_MARKER", str(root / "merged.marker")
            ):
                before = (task / "kanban.json").read_bytes()
                with self.assertRaisesRegex(RuntimeError, "retired"):
                    mod.merge_control(task / "kanban.json", request["requestId"], "grant", request["requiredSha"], "main", 0, "ui")
                with self.assertRaisesRegex(RuntimeError, "retired"):
                    mod.observe_kanban(task / "kanban.json", allow_merge=True, request_id=request["requestId"],
                                       expected_head=request["requiredSha"], expected_generation=1)
                self.assertEqual((task / "kanban.json").read_bytes(), before)
                self.assertFalse((root / "merged.marker").exists())
                # Independent provider confirmation (e.g. foreground delivery),
                # not an unattended effect; observer still bridges base enrollment.
                (root / "merged.marker").write_text("provider fixture already merged")
                result = mod.observe_kanban(task / "kanban.json")
            self.assertTrue(result["changed"])
            self.assertEqual(result["resolved"], 1)
            updated = json.loads((task / "kanban.json").read_text())
            active = updated["remoteCi"]["activeRequests"]
            self.assertEqual(len(active), 1)
            self.assertEqual(active[0]["kind"], "base")
            self.assertEqual(active[0]["requiredSha"], "def456")

    def test_observe_clears_exact_success_and_preserves_history(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            self.assertEqual(mod.main(self.register_args(task)), 0)
            bin_dir = root / "bin"
            bin_dir.mkdir()
            gh = bin_dir / "gh"
            gh.write_text(
                "#!/usr/bin/env python3\n"
                "import json, sys\n"
                "args=sys.argv[1:]\n"
                "if args[:2] == ['run','list']:\n"
                "  print(json.dumps([{\n"
                "    'databaseId': 100, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/100',\n"
                "    'headSha': 'abc123', 'headBranch': 'feature', 'status': 'completed',\n"
                "    'conclusion': 'success', 'workflowName': 'CI'}]))\n"
                "elif args[:2] == ['run','view']:\n"
                "  print(json.dumps({'jobs':[{'name':'Lint / Format / TS Build','status':'completed','conclusion':'success','url':'https://example.test/job'}]}))\n"
                "else:\n"
                "  print(json.dumps({}))\n"
            )
            gh.chmod(0o755)

            with EnvGuard("PATH", f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"):
                self.assertEqual(mod.main(["observe", "--workspace", str(root)]), 0)
            metadata = json.loads((task / "kanban.json").read_text())
            self.assertEqual(metadata["remoteCi"]["activeRequests"], [])
            self.assertEqual(len(metadata["remoteCi"]["runHistory"]), 1)
            self.assertEqual(metadata["remoteCi"]["runHistory"][0]["conclusion"], "success")

    def test_observe_clears_cancelled_exact_run_when_later_success_covers_feature_sha(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            self.assertEqual(mod.main(self.register_args(task)), 0)
            bin_dir = root / "bin"
            bin_dir.mkdir()
            gh = bin_dir / "gh"
            gh.write_text(
                "#!/usr/bin/env python3\n"
                "import json, sys\n"
                "args=sys.argv[1:]\n"
                "if args[:2] == ['run','list']:\n"
                "  print(json.dumps([\n"
                "    {'databaseId': 100, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/100',\n"
                "     'headSha': 'abc123', 'headBranch': 'feature', 'status': 'completed',\n"
                "     'conclusion': 'cancelled', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:00:00Z'},\n"
                "    {'databaseId': 101, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/101',\n"
                "     'headSha': 'def456', 'headBranch': 'feature', 'status': 'completed',\n"
                "     'conclusion': 'success', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:05:00Z'}\n"
                "  ]))\n"
                "elif args[:2] == ['run','view']:\n"
                "  print(json.dumps({'jobs':[{'name':'Lint / Format / TS Build','status':'completed','conclusion':'success','url':'https://example.test/job'}]}))\n"
                "elif args[:1] == ['api'] and args[1].endswith('/compare/abc123...def456'):\n"
                "  print(json.dumps({'status':'ahead'}))\n"
                "else:\n"
                "  print(json.dumps({}))\n"
            )
            gh.chmod(0o755)

            with EnvGuard("PATH", f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"):
                result = mod.observe_kanban(task / "kanban.json")
            self.assertTrue(result["changed"])
            self.assertEqual(result["active"], 0)
            self.assertEqual(result["failed"], 0)
            self.assertEqual(result["resolved"], 1)
            metadata = json.loads((task / "kanban.json").read_text())
            self.assertEqual(metadata["remoteCi"]["activeRequests"], [])
            self.assertEqual(len(metadata["remoteCi"]["runHistory"]), 2)
            self.assertEqual(metadata["remoteCi"]["runHistory"][0]["conclusion"], "cancelled")
            self.assertEqual(metadata["remoteCi"]["runHistory"][1]["runId"], 101)
            self.assertEqual(metadata["remoteCi"]["runHistory"][1]["headSha"], "def456")
            self.assertEqual(metadata["remoteCi"]["runHistory"][1]["conclusion"], "success")

    def test_observe_clears_base_cancelled_exact_run_when_later_path_filtered_main_success_covers_sha(self):
        # Model the real reviewed source tree, not a retired workflow fingerprint.
        # The adjacent input-binding tests separately verify SUPPORTED_INPUTS.
        input_blobs = {}
        for path in ("scripts/ci_path_classifier.py", ".github/workflows/ci.yaml", "scripts/harness_test_batches.py"):
            content = (ROOT / path).read_bytes()
            input_blobs[path] = hashlib.sha1(
                b"blob " + str(len(content)).encode() + b"\0" + content
            ).hexdigest()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            request = self.make_base_request(task)
            metadata = canonical()
            metadata["remoteCi"] = {"activeRequests": [request], "runHistory": []}
            (task / "kanban.json").write_text(json.dumps(metadata, indent=2) + "\n")
            bin_dir = root / "bin"
            bin_dir.mkdir()
            gh = bin_dir / "gh"
            gh.write_text(
                "#!/usr/bin/env python3\n"
                "import json, sys\n"
                "args=sys.argv[1:]\n"
                "if args[:2] == ['run','list']:\n"
                "  print(json.dumps([\n"
                "    {'databaseId': 100, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/100',\n"
                "     'headSha': 'abc123', 'headBranch': 'main', 'status': 'completed',\n"
                "     'conclusion': 'cancelled', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:00:00Z'},\n"
                "    {'databaseId': 101, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/101',\n"
                "     'headSha': 'def456', 'headBranch': 'main', 'status': 'completed',\n"
                "     'conclusion': 'success', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:05:00Z'}\n"
                "  ]))\n"
                "elif args[:2] == ['run','view'] and args[2] == '101':\n"
                "  print(json.dumps({'jobs':[\n"
                "    {'name':'Classify changed paths','status':'completed','conclusion':'success','url':'https://example.test/classify'},\n"
                "    {'name':'Lint / Format / TS Build','status':'completed','conclusion':'success','url':'https://example.test/node'},\n"
                "    {'name':'Release-note fragments','status':'completed','conclusion':'skipped','url':'https://example.test/release'}\n"
                "  ]}))\n"
                "elif args[:2] == ['run','view']:\n"
                "  print(json.dumps({'jobs':[{'name':name,'status':'completed','conclusion':'cancelled' if name == 'Lint / Format / TS Build' else 'success','url':None} for name in ['Classify changed paths','Lint / Format / TS Build','Rust Build','Rust Clippy']]}))\n"
                "elif args[:1] == ['api'] and '/git/trees/' in args[1]:\n"
                f"  inputs = {input_blobs!r}\n"
                "  inputs['src/App.tsx'] = 'old' if 'abc123?' in args[1] else 'new'\n"
                "  print(json.dumps({'truncated':False,'tree':[{'path':p,'sha':s,'type':'blob'} for p,s in inputs.items()]}))\n"
                "elif args[:1] == ['api'] and args[1].endswith('/compare/abc123...def456'):\n"
                "  print(json.dumps({'status':'ahead'}))\n"
                "else:\n"
                "  print(json.dumps({}))\n"
            )
            gh.chmod(0o755)

            with EnvGuard("PATH", f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"):
                result = mod.observe_kanban(task / "kanban.json")
            self.assertTrue(result["changed"])
            self.assertEqual(result["active"], 0)
            self.assertEqual(result["failed"], 0)
            self.assertEqual(result["resolved"], 1)
            metadata = json.loads((task / "kanban.json").read_text())
            self.assertEqual(metadata["remoteCi"]["activeRequests"], [])
            self.assertEqual(len(metadata["remoteCi"]["runHistory"]), 2)
            self.assertEqual(metadata["remoteCi"]["runHistory"][0]["conclusion"], "cancelled")
            history = metadata["remoteCi"]["runHistory"][1]
            self.assertEqual(history["runId"], 101)
            self.assertEqual(history["headSha"], "def456")
            self.assertEqual(history["conclusion"], "success")
            self.assertEqual({check["name"] for check in history["checks"]}, {"Classify changed paths", "Lint / Format / TS Build", "Release-note fragments"})
            self.assertEqual(history["checks"][-1]["conclusion"], "skipped")

    def test_observe_retains_base_request_when_covering_success_returns_failed_required_job(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            request = self.make_base_request(task)
            metadata = canonical()
            metadata["remoteCi"] = {"activeRequests": [request], "runHistory": []}
            (task / "kanban.json").write_text(json.dumps(metadata, indent=2) + "\n")
            bin_dir = root / "bin"
            bin_dir.mkdir()
            gh = bin_dir / "gh"
            gh.write_text(
                "#!/usr/bin/env python3\n"
                "import json, sys\n"
                "args=sys.argv[1:]\n"
                "if args[:2] == ['run','list']:\n"
                "  print(json.dumps([\n"
                "    {'databaseId': 100, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/100', 'headSha': 'abc123', 'headBranch': 'main', 'status': 'completed', 'conclusion': 'cancelled', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:00:00Z'},\n"
                "    {'databaseId': 101, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/101', 'headSha': 'def456', 'headBranch': 'main', 'status': 'completed', 'conclusion': 'success', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:05:00Z'}\n"
                "  ]))\n"
                "elif args[:2] == ['run','view'] and args[2] == '101':\n"
                "  print(json.dumps({'jobs':[{'name':'Rust Build','status':'completed','conclusion':'failure','url':'https://example.test/rust'}]}))\n"
                "elif args[:2] == ['run','view']:\n"
                "  print(json.dumps({'jobs':[{'name':'Classify changed paths','status':'completed','conclusion':'cancelled','url':'https://example.test/job'}]}))\n"
                "elif args[:1] == ['api'] and args[1].endswith('/compare/abc123...def456'):\n"
                "  print(json.dumps({'status':'ahead'}))\n"
                "else:\n"
                "  print(json.dumps({}))\n"
            )
            gh.chmod(0o755)

            with EnvGuard("PATH", f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"):
                result = mod.observe_kanban(task / "kanban.json")
            self.assertTrue(result["changed"])
            self.assertEqual(result["active"], 1)
            self.assertEqual(result["failed"], 1)
            self.assertEqual(result["resolved"], 0)
            metadata = json.loads((task / "kanban.json").read_text())
            active = metadata["remoteCi"]["activeRequests"]
            self.assertEqual(len(active), 1)
            self.assertEqual(active[0]["state"], "failed")
            self.assertEqual(active[0]["lastObservation"]["runId"], 100)

    def test_observe_retains_base_request_when_covering_success_returns_pending_required_job(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            request = self.make_base_request(task, state="pending")
            metadata = canonical()
            metadata["remoteCi"] = {"activeRequests": [request], "runHistory": []}
            (task / "kanban.json").write_text(json.dumps(metadata, indent=2) + "\n")
            bin_dir = root / "bin"
            bin_dir.mkdir()
            gh = bin_dir / "gh"
            gh.write_text(
                "#!/usr/bin/env python3\n"
                "import json, sys\n"
                "args=sys.argv[1:]\n"
                "if args[:2] == ['run','list']:\n"
                "  print(json.dumps([{'databaseId': 101, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/101', 'headSha': 'def456', 'headBranch': 'main', 'status': 'completed', 'conclusion': 'success', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:05:00Z'}]))\n"
                "elif args[:2] == ['run','view']:\n"
                "  print(json.dumps({'jobs':[{'name':'Rust Build','status':'in_progress','conclusion':None,'url':'https://example.test/rust'}]}))\n"
                "elif args[:1] == ['api'] and args[1].endswith('/compare/abc123...def456'):\n"
                "  print(json.dumps({'status':'ahead'}))\n"
                "else:\n"
                "  print(json.dumps({}))\n"
            )
            gh.chmod(0o755)

            with EnvGuard("PATH", f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"):
                result = mod.observe_kanban(task / "kanban.json")
            self.assertFalse(result["changed"])
            self.assertEqual(result["active"], 1)
            self.assertEqual(result["resolved"], 0)
            metadata = json.loads((task / "kanban.json").read_text())
            self.assertEqual(metadata["remoteCi"]["activeRequests"][0]["state"], "pending")

    def test_observe_retains_base_request_when_compare_does_not_cover_required_sha(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            request = self.make_base_request(task, state="pending")
            metadata = canonical()
            metadata["remoteCi"] = {"activeRequests": [request], "runHistory": []}
            (task / "kanban.json").write_text(json.dumps(metadata, indent=2) + "\n")
            bin_dir = root / "bin"
            bin_dir.mkdir()
            gh = bin_dir / "gh"
            gh.write_text(
                "#!/usr/bin/env python3\n"
                "import json, sys\n"
                "args=sys.argv[1:]\n"
                "if args[:2] == ['run','list']:\n"
                "  print(json.dumps([{'databaseId': 101, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/101', 'headSha': 'def456', 'headBranch': 'main', 'status': 'completed', 'conclusion': 'success', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:05:00Z'}]))\n"
                "elif args[:2] == ['run','view']:\n"
                "  print(json.dumps({'jobs':[{'name':'Classify changed paths','status':'completed','conclusion':'success','url':'https://example.test/job'}]}))\n"
                "elif args[:1] == ['api'] and args[1].endswith('/compare/abc123...def456'):\n"
                "  print(json.dumps({'status':'behind'}))\n"
                "else:\n"
                "  print(json.dumps({}))\n"
            )
            gh.chmod(0o755)

            with EnvGuard("PATH", f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"):
                result = mod.observe_kanban(task / "kanban.json")
            self.assertFalse(result["changed"])
            self.assertEqual(result["active"], 1)
            self.assertEqual(result["resolved"], 0)
            metadata = json.loads((task / "kanban.json").read_text())
            self.assertEqual(metadata["remoteCi"]["activeRequests"][0]["state"], "pending")

    def test_observe_retains_cancelled_failure_when_success_coverage_is_unavailable(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            self.assertEqual(mod.main(self.register_args(task)), 0)
            bin_dir = root / "bin"
            bin_dir.mkdir()
            gh = bin_dir / "gh"
            gh.write_text(
                "#!/usr/bin/env python3\n"
                "import json, sys\n"
                "args=sys.argv[1:]\n"
                "if args[:2] == ['run','list']:\n"
                "  print(json.dumps([\n"
                "    {'databaseId': 101, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/101',\n"
                "     'headSha': 'def456', 'headBranch': 'feature', 'status': 'completed',\n"
                "     'conclusion': 'success', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:05:00Z'},\n"
                "    {'databaseId': 100, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/100',\n"
                "     'headSha': 'abc123', 'headBranch': 'feature', 'status': 'completed',\n"
                "     'conclusion': 'cancelled', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:00:00Z'}\n"
                "  ]))\n"
                "elif args[:2] == ['run','view']:\n"
                "  print(json.dumps({'jobs':[{'name':'Lint / Format / TS Build','status':'completed','conclusion':'success','url':'https://example.test/job'}]}))\n"
                "elif args[:1] == ['api'] and args[1].endswith('/compare/abc123...def456'):\n"
                "  print('compare unavailable', file=sys.stderr)\n"
                "  sys.exit(1)\n"
                "else:\n"
                "  print(json.dumps({}))\n"
            )
            gh.chmod(0o755)

            with EnvGuard("PATH", f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"):
                result = mod.observe_kanban(task / "kanban.json")
            self.assertTrue(result["changed"])
            self.assertEqual(result["active"], 1)
            self.assertEqual(result["failed"], 1)
            self.assertEqual(result["resolved"], 0)
            metadata = json.loads((task / "kanban.json").read_text())
            active = metadata["remoteCi"]["activeRequests"]
            self.assertEqual(len(active), 1)
            self.assertEqual(active[0]["state"], "failed")
            self.assertEqual(active[0]["lastObservation"]["runId"], 100)
            self.assertEqual(active[0]["lastObservation"]["conclusion"], "cancelled")
            self.assertEqual(len(metadata["remoteCi"]["runHistory"]), 1)
            self.assertEqual(metadata["remoteCi"]["runHistory"][0]["runId"], 100)


if __name__ == "__main__":
    unittest.main()
