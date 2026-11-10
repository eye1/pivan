import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "kanban_session_transition.py"

def canonical_kanban():
    return {
        "schemaVersion": 1,
        "modeType": "Dispatcher-managed",
        "autonomyLevel": "A3",
        "ownerSession": None,
        "lastUpdated": "2026-06-24T10:00:00Z",
        "allowedActions": [],
        "forbiddenActions": [],
        "timeBudget": None,
        "stopConditions": [],
        "lanePersona": None,
        "hitlGates": {"qaManualSmoke": False, "reviewPr": False},
        "currentLane": "Coding",
        "substate": "Running",
        "returnCount": 0,
        "targetReturnLane": None,
        "repositories": [],
        "guardrails": [],
        "handoffNextAction": "Finish.",
        "handoffResumePrompt": None,
        "handoffEvidence": None,
        "transitions": [],
        "pushback": None,
        "scheduler": {
            "runState": "running",
            "runId": "run-1",
            "attempt": 1,
            "controller": "test",
            "taskPath": "/ws/task",
            "version": None,
            "piSession": None,
            "piSessionName": None,
            "piSessionPath": None,
            "continuationOf": None,
            "executionModel": None,
            "sessionCostUsd": None,
            "started": "2026-06-24T10:00:00Z",
            "deadline": None,
            "lastHeartbeat": "2026-06-24T10:00:00Z",
            "pauseRequested": None,
            "stopRequested": None,
            "stopReason": None,
            "lastOutcome": None,
        },
        "warnings": [],
        "historicalExecutionEvidence": [],
    }


class TestKanbanSessionTransition(unittest.TestCase):
    def test_creator_bookkeeping_preserves_null_scheduler(self):
        with tempfile.TemporaryDirectory() as root:
            task = self.make_workspace(Path(root))
            record = canonical_kanban()
            record.update(currentLane="Intake", substate="Ready", scheduler=None)
            path = task / "kanban.json"
            path.write_text(json.dumps(record))
            (task / "checklist.md").write_text("## Status: 🟡 Not started\n")
            result = subprocess.run(
                [sys.executable, str(SCRIPT), str(task), "--bookkeeping",
                 "--lane", "Intake", "--substate", "Ready", "--next-action", "Create packet.",
                 "--evidence", "Packet read.", "--timestamp", "2026-06-24T10:05:00Z"],
                capture_output=True, text=True,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            saved = json.loads(path.read_text())
            changed = {key for key in saved if saved[key] != record[key]}
            self.assertEqual(changed, {"lastUpdated", "handoffNextAction", "handoffEvidence", "transitions"})
            self.assertEqual(saved["transitions"][-1]["fromLane"], "Intake")
            self.assertEqual(saved["transitions"][-1]["toLane"], "Intake")

    def test_done_bookkeeping_preserves_attribution_and_independent_state(self):
        for worker in (None, "running", "failed"):
            with self.subTest(worker=worker), tempfile.TemporaryDirectory() as root:
                task = self.make_workspace(Path(root))
                record = canonical_kanban()
                record.update(currentLane="Done", substate="Complete", ownerSession="retained-owner")
                if worker is None:
                    record["scheduler"] = None
                else:
                    record["scheduler"].update(runState=worker, pauseRequested=True, stopRequested=True,
                                               sessionCostUsd=0.4, lastOutcome="Original observation")
                record["handoffEvidence"] = "Original multiline\nTask completion accepted by tester."
                record["transitions"] = [{"at": "2026-06-24T10:00:00Z", "fromLane": "Review/PR",
                    "toLane": "Done", "reason": "finalize helper — task closed", "evidence": "tester accepted"}]
                path = task / "kanban.json"
                path.write_text(json.dumps(record))
                protected = {p: p.read_bytes() for p in (task / "checklist.md", task.parent / "INDEX.md")}
                for flags in ([], ["--lane", "Done", "--substate", "Complete"]):
                    before = json.loads(path.read_text())
                    result = subprocess.run([sys.executable, str(SCRIPT), str(task), "--bookkeeping",
                        "--next-action", "Native settlement only.", "--evidence", "Descriptive update.",
                        "--timestamp", "2026-06-24T10:05:00Z", *flags], capture_output=True, text=True)
                    self.assertEqual(result.returncode, 0, result.stderr)
                    saved = json.loads(path.read_text())
                    self.assertEqual({k: v for k, v in saved.items() if k not in
                        {"lastUpdated", "handoffNextAction", "handoffEvidence", "transitions"}},
                        {k: v for k, v in before.items() if k not in
                        {"lastUpdated", "handoffNextAction", "handoffEvidence", "transitions"}})
                    self.assertEqual(saved["transitions"][:-1], before["transitions"])
                    self.assertTrue(saved["handoffEvidence"].startswith(before["handoffEvidence"]))
                    self.assertEqual(saved["transitions"][-1]["reason"], "bookkeeping — Descriptive update.")
                    self.assertEqual(saved["transitions"][-1]["fromLane"], "Done")
                    self.assertEqual(saved["transitions"][-1]["toLane"], "Done")
                    self.assertFalse((task / ".lock").exists())
                    self.assertEqual({p: p.read_bytes() for p in protected}, protected)

    def test_invalid_candidate_refuses_before_invalidation_callback(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("transition_under_test", SCRIPT.parents[1] / "tools/pivan-harness/runtime/agent/kanban_transition.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
        with tempfile.TemporaryDirectory() as root:
            task = self.make_workspace(Path(root))
            path = task / "kanban.json"
            before = path.read_bytes()
            args = module.build_parser().parse_args([
                str(task), "--phase", "qa", "--next-action", "Continue.", "--evidence", "Read.",
                "--repository-json", json.dumps({"name": "fixture", "baseBranch": "main",
                    "featureBranch": "feature", "deployTarget": None, "pullRequests": [
                        {"number": 1, "url": None, "state": "open", "ci": {"invalid": True}, "taskLink": None}]}),
            ])
            invalidations = []
            with self.assertRaises(SystemExit):
                module.apply_transition(args, path, before_write=lambda: invalidations.append(True))
            self.assertEqual(invalidations, [])
            self.assertEqual(path.read_bytes(), before)

    def test_invalid_pr_identity_refuses_before_invalidation_callback(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("identity_transition_under_test", SCRIPT.parents[1] / "tools/pivan-harness/runtime/agent/kanban_transition.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
        for flags in (["--pr-ci", "success"], ["--pr-state", "merged"],
                      ["--pr-state", "merged", "--pr-ci", "success"],
                      ["--pr-number", "1", "--pr-url", "https://github.com/o/r/pull/2"]):
            with self.subTest(flags=flags), tempfile.TemporaryDirectory() as root:
                task = self.make_workspace(Path(root))
                path = task / "kanban.json"
                before = path.read_bytes()
                args = module.build_parser().parse_args([
                    str(task), "--phase", "qa", "--next-action", "Continue.", "--evidence", "Read.",
                    "--repo", "fixture", *flags,
                ])
                invalidations = []
                with self.assertRaisesRegex(SystemExit, "identity"):
                    module.apply_transition(args, path, before_write=lambda: invalidations.append(True))
                self.assertEqual(invalidations, [])
                self.assertEqual(path.read_bytes(), before)

    def test_newer_records_refuse_without_field_loss(self):
        for version in (2, 3):
            with self.subTest(version=version), tempfile.TemporaryDirectory() as root:
                task = self.make_workspace(Path(root))
                record = canonical_kanban()
                record.update(schemaVersion=version, phaseDeclaredAt=None,
                              localValidation={"version": 2, "requirements": [], "observations": []},
                              retainedFutureField={"preserve": True})
                record["hitlGates"] = {"qaManualSmoke": True, "reviewPr": True, "deployRelease": True}
                record["scheduler"]["stopRequested"] = "2026-10-04T10:00:00Z"
                path = task / "kanban.json"
                path.write_text(json.dumps(record, indent=2) + "\n")
                before = {p.name: p.read_bytes() for p in task.iterdir()}
                result = self.run_transition(task, "qa")
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("not schemaVersion 1", result.stderr)
                self.assertEqual({p.name: p.read_bytes() for p in task.iterdir()}, before)

    def test_same_lane_reaffirmation_preserves_independent_safeguards(self):
        with tempfile.TemporaryDirectory() as root:
            task = self.make_workspace(Path(root))
            record = canonical_kanban()
            record["currentLane"] = "QA"
            record["hitlGates"] = {"qaManualSmoke": True, "reviewPr": True, "deployRelease": True}
            record["guardrails"] = [{"label": "Smoke", "checked": False, "status": "failed",
                                     "group": "validation", "evidence": None, "reason": None, "command": None}]
            record["scheduler"]["stopRequested"] = True
            path = task / "kanban.json"
            path.write_text(json.dumps(record))
            result = self.run_transition(task, "qa")
            self.assertEqual(result.returncode, 0, result.stderr)
            saved = json.loads(path.read_text())
            self.assertEqual(saved["currentLane"], "QA")
            self.assertEqual(saved["handoffNextAction"], "Continue.")
            self.assertEqual(saved["hitlGates"], record["hitlGates"])
            self.assertEqual(saved["guardrails"], record["guardrails"])
            self.assertEqual(saved["scheduler"]["stopRequested"], record["scheduler"]["stopRequested"])

    def remote_request(self, kind):
        return {
            "requestId": kind, "epicId": "E9999", "epicPath": "epics/E9999-fixture",
            "taskId": "T0999", "taskPath": "epics/E9999-fixture/T0999-fixture",
            "repository": {"label": "fixture", "owner": "example", "name": "fixture"},
            "kind": kind, "workflow": {"name": "CI", "path": None, "id": None},
            "requiredChecks": [], "targetBranch": "main", "targetRef": "main", "requiredSha": "abc",
            "pullRequest": None, "registeredAt": "2026-06-24T10:00:00Z", "state": "pending",
            "lastObservation": None,
        }

    def make_workspace(self, root: Path) -> Path:
        (root / "AGENTS.md").write_text("# Fixture policy\n")
        (root / "README.md").write_text("# Fixture workspace\n")
        epic = root / "epics" / "E9999-fixture"
        task = epic / "T0999-fixture"
        task.mkdir(parents=True)
        (epic / "INDEX.md").write_text(
            "# Fixture\n\n"
            "| # | Slug | Checklist | Progress | Status |\n"
            "|---|---|---|---|---|\n"
            "| T0999 | [fixture](T0999-fixture/checklist.md) | root | □□□□□□□□□□   0% | 🟡 Not started |\n"
        )
        (task / "checklist.md").write_text(
            "# Task T0999 — Fixture\n\n## Status: ✅ Done\n**Progress:** ██████████ 100%\n"
        )
        (task / "kanban.json").write_text(json.dumps(canonical_kanban(), indent=2) + "\n")
        return task

    def run_transition(self, v1: Path, phase: str, *extra: str):
        return subprocess.run(
            [
                sys.executable,
                str(SCRIPT),
                str(v1),
                "--phase",
                phase,
                "--next-action",
                "Continue.",
                "--evidence",
                f"{phase} evidence recorded.",
                "--timestamp",
                "2026-06-24T10:05:00Z",
                *extra,
            ],
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=False,
        )


    def test_stage_aliases_and_operational_updates_preserve_controls_and_history(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_workspace(Path(tmp))
            record = canonical_kanban()
            record.update(ownerSession="retained-owner", targetReturnLane="Integrate", future={"opaque": [1, 2]})
            record["hitlGates"].update(qaManualSmoke=True, reviewPr=True, deployRelease=True)
            record["scheduler"].update(pauseRequested=True, stopRequested=True)
            (task / "kanban.json").write_text(json.dumps(record))
            for phase, lane in (("validation", "QA"), ("delivery", "Review/PR"), ("qa", "QA"), ("review-pr", "Review/PR"), ("implementation", "Coding")):
                result = self.run_transition(task, phase)
                self.assertEqual(result.returncode, 0, result.stderr)
                saved = json.loads((task / "kanban.json").read_text())
                self.assertEqual(saved["currentLane"], lane)
                self.assertEqual(saved["transitions"][-1]["toLane"], lane)
            for lane in ("Intake", "Coding", "QA", "Review/PR", "Integrate"):
                saved["currentLane"] = lane
                (task / "kanban.json").write_text(json.dumps(saved))
                for phase in ("blocked", "needs-operator", "ci-failed", "validation-failed", "runner-merge-pending", "done"):
                    before = json.loads((task / "kanban.json").read_text())
                    result = self.run_transition(task, phase)
                    self.assertEqual(result.returncode, 0, result.stderr)
                    after = json.loads((task / "kanban.json").read_text())
                    self.assertEqual(after["currentLane"], lane)
                    self.assertEqual(after["transitions"][:-1], before["transitions"])
                    self.assertEqual(after["transitions"][-1]["fromLane"], lane)
                    self.assertEqual(after["transitions"][-1]["toLane"], lane)
                    for key in ("hitlGates", "ownerSession", "targetReturnLane", "future", "repositories", "guardrails"):
                        self.assertEqual(after[key], before[key])
                    self.assertTrue(after["scheduler"]["stopRequested"])
                    self.assertTrue(after["scheduler"]["pauseRequested"])

    def test_implementation_phase_alias_writes_canonical_coding(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            result = self.run_transition(v1, "implementation")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("Implementation -> Implementation", result.stdout)
            kanban = json.loads((v1 / "kanban.json").read_text())
            self.assertEqual(kanban["currentLane"], "Coding")
            self.assertEqual(kanban["substate"], "Running")
            self.assertEqual(kanban["scheduler"]["runState"], "running")
            self.assertEqual(kanban["transitions"][-1]["toLane"], "Coding")
            self.assertEqual(kanban["implementationStartedAt"], "2026-06-24T10:05:00Z")

    def test_single_start_field_preserved_across_retries_and_non_start_updates(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_workspace(Path(tmp))
            path = task / "kanban.json"
            metadata = canonical_kanban()
            metadata["transitions"] = [{"at": "2026-06-24T09:00:00Z", "fromLane": "Intake", "toLane": "Coding", "reason": "Started"}]
            path.write_text(json.dumps(metadata))
            for phase in ("implementation", "qa", "implementation", "needs-operator"):
                result = self.run_transition(task, phase)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(json.loads(path.read_text())["implementationStartedAt"], "2026-06-24T09:00:00Z")

    def test_reopen_only_history_is_not_an_original_start(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_workspace(Path(tmp))
            path = task / "kanban.json"
            metadata = canonical_kanban()
            metadata["transitions"] = [
                {"at": "2026-06-24T08:00:00Z", "fromLane": "Review/PR", "toLane": "Done", "reason": "Closed"},
                {"at": "2026-06-24T09:00:00Z", "fromLane": "Done", "toLane": "Coding", "reason": "Operator reopened"},
            ]
            path.write_text(json.dumps(metadata))
            before = path.read_bytes()
            result = self.run_transition(task, "implementation")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("original", result.stderr)
            self.assertEqual(path.read_bytes(), before)

    def test_zero_duration_original_and_reordered_reopen_preserve_first_start(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_workspace(Path(tmp))
            path = task / "kanban.json"
            metadata = canonical_kanban()
            metadata["transitions"] = [
                {"at": "2026-06-24T09:00:00Z", "fromLane": "Done", "toLane": "Coding", "reason": "Reopened"},
                {"at": "2026-06-24T08:00:00Z", "fromLane": "Done", "toLane": "Done", "reason": "Closed"},
                {"at": "2026-06-24T08:00:00Z", "phase": "implementation", "toLane": "Coding"},
            ]
            path.write_text(json.dumps(metadata))
            result = self.run_transition(task, "implementation")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(path.read_text())["implementationStartedAt"], "2026-06-24T08:00:00Z")

    def test_new_repository_sentinels_rejected_without_writes(self):
        for field, flag in (("baseBranch", "--base-branch"), ("featureBranch", "--feature-branch"), ("deployTarget", "--deploy-target")):
            for value in ("none", " N/A ", "pending", "unknown", ""):
                for json_input in (False, True):
                    with self.subTest(field=field, value=value, json_input=json_input), tempfile.TemporaryDirectory() as tmp:
                        task = self.make_workspace(Path(tmp))
                        before = (task / "kanban.json").read_bytes()
                        repo = {"name": "fixture", "baseBranch": "main", "featureBranch": "feature", "deployTarget": None, "pullRequests": []}
                        repo[field] = value
                        flags = ("--repository-json", json.dumps(repo)) if json_input else ("--repo", "fixture", flag, value)
                        result = self.run_transition(task, "implementation", *flags)
                        self.assertNotEqual(result.returncode, 0)
                        self.assertIn("null", result.stderr)
                        self.assertEqual((task / "kanban.json").read_bytes(), before)

    def test_repository_identifiers_and_json_null_preserved(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_workspace(Path(tmp))
            repo = {"name": "fixture", "baseBranch": "main", "featureBranch": "feature/none", "deployTarget": None, "pullRequests": []}
            result = self.run_transition(task, "implementation", "--repository-json", json.dumps(repo))
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads((task / "kanban.json").read_text())["repositories"], [repo])

    def test_legacy_non_start_update_does_not_invent_start(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = self.make_workspace(Path(tmp))
            result = self.run_transition(task, "needs-operator")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertNotIn("implementationStartedAt", json.loads((task / "kanban.json").read_text()))

    def test_new_start_rejects_timezone_less_and_invalid_instants(self):
        for at in ("2026-06-24 10:00", "2026-02-30T10:00:00Z"):
            with tempfile.TemporaryDirectory() as tmp:
                task = self.make_workspace(Path(tmp))
                before = (task / "kanban.json").read_bytes()
                result = self.run_transition(task, "implementation", "--timestamp", at)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual((task / "kanban.json").read_bytes(), before)

    def test_legacy_deadline_round_trip_omits_only_obsolete_field(self):
        fixture = json.loads((SCRIPT.parents[1] / "src/__tests__/fixtures/task-run-legacy.json").read_text())
        for value in (None, "2000-01-01T00:00:00Z", "2099-01-01T00:00:00Z", "bad", 42, {"invalid": True}):
            with self.subTest(value=value), tempfile.TemporaryDirectory() as tmp:
                task = self.make_workspace(Path(tmp))
                data = json.loads(json.dumps(fixture))
                data["scheduler"]["deadline"] = value
                (task / "kanban.json").write_text(json.dumps(data))
                result = self.run_transition(task, "needs-operator")
                self.assertEqual(result.returncode, 0, result.stderr)
                output = json.loads((task / "kanban.json").read_text())
                self.assertNotIn("deadline", output["scheduler"])
                for key in ("hitlGates", "repositories", "historicalExecutionEvidence", "forbiddenActions"):
                    self.assertEqual(output[key], fixture[key])
                # New-format writes remain valid on the next normal update.
                result = self.run_transition(task, "needs-operator")
                self.assertEqual(result.returncode, 0, result.stderr)

    def test_transition_preserves_optional_planning_session_cost(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            kanban_path = v1 / "kanban.json"
            metadata = json.loads(kanban_path.read_text())
            metadata["planningSessionCostUsd"] = 0.012345
            kanban_path.write_text(json.dumps(metadata, indent=2) + "\n")

            result = self.run_transition(v1, "implementation")

            self.assertEqual(result.returncode, 0, result.stderr)
            kanban = json.loads(kanban_path.read_text())
            self.assertEqual(kanban["planningSessionCostUsd"], 0.012345)

    def test_review_pr_transition_keeps_autonomous_run_running(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            result = self.run_transition(v1, "review-pr")
            self.assertEqual(result.returncode, 0, result.stderr)
            kanban = json.loads((v1 / "kanban.json").read_text())
            self.assertEqual(kanban["currentLane"], "Review/PR")
            self.assertEqual(kanban["substate"], "PR open")
            self.assertEqual(kanban["scheduler"]["runState"], "running")
            self.assertEqual(kanban["transitions"][-1]["fromLane"], "Coding")

    def test_runner_merge_pending_preserves_stage_and_is_non_operator_state(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            kanban_path = v1 / "kanban.json"
            metadata = json.loads(kanban_path.read_text())
            metadata["remoteCi"] = {
                "activeRequests": [
                    self.remote_request("feature"),
                    self.remote_request("base"),
                ],
                "runHistory": [],
            }
            kanban_path.write_text(json.dumps(metadata, indent=2) + "\n")
            result = self.run_transition(v1, "runner-merge-pending")
            self.assertEqual(result.returncode, 0, result.stderr)
            kanban = json.loads((v1 / "kanban.json").read_text())
            self.assertEqual(kanban["currentLane"], "Coding")
            self.assertEqual(kanban["substate"], "Runner merge pending")
            self.assertEqual(kanban["scheduler"]["runState"], "running")
            self.assertEqual(kanban["remoteCi"]["activeRequests"][0]["state"], "merge-pending")
            self.assertEqual(kanban["remoteCi"]["activeRequests"][1]["state"], "pending")

    def test_needs_operator_transition_remains_explicit_human_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            result = self.run_transition(v1, "needs-operator")
            self.assertEqual(result.returncode, 0, result.stderr)
            kanban = json.loads((v1 / "kanban.json").read_text())
            self.assertEqual(kanban["substate"], "Needs operator")
            self.assertEqual(kanban["scheduler"]["runState"], "needs-operator")

    def test_multi_repo_and_multi_pr_updates_preserve_relationships(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            repo = json.dumps({
                "name": "repohub-gui",
                "baseBranch": "main",
                "featureBranch": "e0007-t0542",
                "deployTarget": None,
                "pullRequests": [],
            })
            pr_one = json.dumps({
                "repository": "repohub-gui",
                "number": 410,
                "url": "https://github.com/example-org/repohub-gui/pull/410",
                "state": "open",
                "ci": "pending",
                "taskLink": "checklist.md",
            })
            pr_two = json.dumps({
                "repository": "repohub-gui",
                "number": 411,
                "url": "https://github.com/example-org/repohub-gui/pull/411",
                "state": "merged",
                "ci": "passed",
                "taskLink": None,
            })
            result = self.run_transition(
                v1,
                "review-pr",
                "--repository-json",
                repo,
                "--pull-request-json",
                pr_one,
                "--pull-request-json",
                pr_two,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            kanban = json.loads((v1 / "kanban.json").read_text())
            repository = kanban["repositories"][0]
            self.assertEqual(repository["featureBranch"], "e0007-t0542")
            self.assertEqual([pr["number"] for pr in repository["pullRequests"]], [410, 411])

    def test_done_handoff_leaves_lifecycle_and_index_for_finalizer(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_workspace(root)
            checklist = task / "checklist.md"
            checklist.write_text("# Task T0999 — Fixture\n\n## Status: 🟡 In progress\n**Progress:** ███████░░░ 70%\n")
            index = root / "epics" / "E9999-fixture" / "INDEX.md"
            original_index = index.read_text()
            original_checklist = checklist.read_text()
            for _ in range(2):
                result = self.run_transition(task, "done")
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn("Implementation / Done evidence pending (succeeded)", result.stdout)
                metadata = json.loads((task / "kanban.json").read_text())
                self.assertEqual(metadata["currentLane"], "Coding")
                self.assertEqual(metadata["substate"], "Done evidence pending")
                self.assertEqual(metadata["scheduler"]["runState"], "succeeded")
                self.assertEqual(index.read_text(), original_index)
                self.assertEqual(checklist.read_text(), original_checklist)

    def test_rejects_legacy_json_shape(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = self.make_workspace(Path(tmp))
            (v1 / "kanban.json").write_text(json.dumps({"currentLane": "Coding"}))
            result = self.run_transition(v1, "coding")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("pivan-harness kanban-json-validate", result.stderr)


if __name__ == "__main__":
    unittest.main()
