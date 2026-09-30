#!/usr/bin/env python3
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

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
                        "requestIds": ["base-request"],
                        "epicId": "E0007",
                        "taskId": "T0679",
                        "checks": [],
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

    def test_observe_merge_pending_uses_ordinary_merge_and_registers_base(self):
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
                "if args[:2] == ['pr','view']:\n"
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

    def test_observe_clears_base_exact_success_despite_later_cancelled_descendant(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            request = self.make_base_request(task, required_checks=["Classify changed paths", "Lint / Format / TS Build"])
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
                "     'conclusion': 'success', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:00:00Z'},\n"
                "    {'databaseId': 101, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/101',\n"
                "     'headSha': 'def456', 'headBranch': 'main', 'status': 'completed',\n"
                "     'conclusion': 'cancelled', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:05:00Z'}\n"
                "  ]))\n"
                "elif args[:2] == ['run','view'] and args[2] == '100':\n"
                "  print(json.dumps({'jobs':[\n"
                "    {'name':'Classify changed paths','status':'completed','conclusion':'success','url':'https://example.test/classify'},\n"
                "    {'name':'Lint / Format / TS Build','status':'completed','conclusion':'success','url':'https://example.test/node'}\n"
                "  ]}))\n"
                "elif args[:2] == ['run','view']:\n"
                "  print(json.dumps({'jobs':[\n"
                "    {'name':'Classify changed paths','status':'completed','conclusion':'cancelled','url':'https://example.test/classify'},\n"
                "    {'name':'Lint / Format / TS Build','status':'completed','conclusion':'cancelled','url':'https://example.test/node'}\n"
                "  ]}))\n"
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
            self.assertEqual({row["runId"] for row in metadata["remoteCi"]["runHistory"]}, {100, 101})
            self.assertEqual([row["runId"] for row in result["effectiveHistory"]], [100])

    def test_observe_retains_base_failed_required_job_despite_older_exact_success(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            request = self.make_base_request(task, required_checks=["Classify changed paths", "Lint / Format / TS Build"])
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
                "    {'databaseId': 100, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/100', 'headSha': 'abc123', 'headBranch': 'main', 'status': 'completed', 'conclusion': 'success', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:00:00Z'},\n"
                "    {'databaseId': 101, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/101', 'headSha': 'def456', 'headBranch': 'main', 'status': 'completed', 'conclusion': 'failure', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:05:00Z'}\n"
                "  ]))\n"
                "elif args[:2] == ['run','view'] and args[2] == '100':\n"
                "  print(json.dumps({'jobs':[{'name':'Classify changed paths','status':'completed','conclusion':'success','url':'https://example.test/classify'},{'name':'Lint / Format / TS Build','status':'completed','conclusion':'success','url':'https://example.test/node'}]}))\n"
                "elif args[:2] == ['run','view']:\n"
                "  print(json.dumps({'jobs':[{'name':'Classify changed paths','status':'completed','conclusion':'success','url':'https://example.test/classify'},{'name':'Lint / Format / TS Build','status':'completed','conclusion':'failure','url':'https://example.test/node'}]}))\n"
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
            self.assertEqual(active[0]["state"], "failed")
            self.assertEqual(active[0]["lastObservation"]["runId"], 101)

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
            history = metadata["remoteCi"]["runHistory"]
            self.assertEqual(len(history), 2)
            self.assertEqual({row["runId"] for row in history}, {100, 101})
            self.assertEqual(next(row for row in history if row["runId"] == 100)["conclusion"], "cancelled")
            replacement = next(row for row in history if row["runId"] == 101)
            self.assertEqual(replacement["headSha"], "def456")
            self.assertEqual(replacement["conclusion"], "success")

    def test_observe_preserves_failure_without_replacement_required_check_coverage(self):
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
            # T1058: source ancestry alone cannot substitute for missing required
            # check coverage when suppressing a recorded failure.
            self.assertEqual(result["active"], 1)
            self.assertEqual(result["failed"], 1)
            self.assertEqual(result["resolved"], 0)
            metadata = json.loads((task / "kanban.json").read_text())
            self.assertEqual(metadata["remoteCi"]["activeRequests"][0]["lastObservation"]["runId"], 100)
            self.assertEqual(len(metadata["remoteCi"]["runHistory"]), 2)
            history = next(row for row in metadata["remoteCi"]["runHistory"] if row["runId"] == 101)
            self.assertEqual(history["headSha"], "def456")
            self.assertEqual(history["conclusion"], "success")
            self.assertEqual({check["name"] for check in history["checks"]}, {"Classify changed paths", "Lint / Format / TS Build"})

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
            self.assertEqual(active[0]["lastObservation"]["runId"], 101)
            self.assertEqual(active[0]["lastObservation"]["checks"][0]["conclusion"], "failure")

    def test_observe_workspace_autofinalizes_after_registered_pending_only_success(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = self.make_task(root)
            request = self.make_base_request(task, state="pending", required_checks=["Harness tooling (Linux)"], required_sha="merge123")
            metadata = canonical()
            metadata.update({
                "currentLane": "Review/PR",
                "substate": "Done evidence pending",
                "handoffEvidence": "Local ci:local-full passed; final smoke passed; Release notes: fragment added; PR #739 merged; hosted checks pending as registered async hygiene.",
                "handoffNextAction": "Remote CI pending as app-owned async hygiene.",
                "scheduler": {"runState": "succeeded", "runId": "run-1", "attempt": 1, "controller": "gui-kanban-one-click", "taskPath": str(task), "version": None, "piSession": "session", "piSessionName": "T0679", "piSessionPath": str(root / "session.jsonl"), "continuationOf": None, "executionModel": "test", "sessionCostUsd": None, "started": "2026-07-22T12:00:00Z", "lastHeartbeat": "2026-07-22T12:01:00Z", "pauseRequested": None, "stopRequested": None, "stopReason": None, "lastOutcome": "Local ci:local-full passed; final smoke passed; release-note decision recorded; PR #739 merged; hosted checks pending."},
                "repositories": [{"name": "repohub-gui", "baseBranch": "main", "featureBranch": "feature", "deployTarget": None, "pullRequests": [{"number": 739, "url": "https://github.com/example-org/repohub-gui/pull/739", "state": "MERGED", "ci": "pending", "taskLink": "present"}]}],
                "remoteCi": {"activeRequests": [request], "runHistory": []},
            })
            (task / "kanban.json").write_text(json.dumps(metadata, indent=2) + "\n")
            bin_dir = root / "bin"
            bin_dir.mkdir()
            gh = bin_dir / "gh"
            gh.write_text(
                "#!/usr/bin/env python3\n"
                "import json, sys\n"
                "args=sys.argv[1:]\n"
                "if args[:2] == ['run','list']:\n"
                "  print(json.dumps([{'databaseId': 322, 'url': 'https://github.com/example-org/repohub-gui/actions/runs/322', 'headSha': 'merge123', 'headBranch': 'main', 'status': 'completed', 'conclusion': 'success', 'workflowName': 'CI', 'createdAt': '2026-07-22T12:05:00Z'}]))\n"
                "elif args[:2] == ['run','view']:\n"
                "  print(json.dumps({'jobs':[{'name':'Harness tooling (Linux)','status':'completed','conclusion':'success','url':'https://github.com/example-org/repohub-gui/actions/runs/322/job/1'}]}))\n"
                "else:\n"
                "  print(json.dumps({}))\n"
            )
            gh.chmod(0o755)

            with EnvGuard("PATH", f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"), \
                    unittest.mock.patch.object(mod, "finalize_close_eligible_task", return_value={"outcome": "finalized", "closure": "closed", "acknowledgment": "not-applicable", "terminalResult": "close-eligible", "blockers": [], "nextAction": "Finalization complete."}) as finalize:
                result = mod.observe_workspace_result(root, allow_merge=False)
            self.assertEqual(result["finalized"], 1)
            self.assertEqual(result["items"][0]["autoFinalize"]["outcome"], "finalized")
            finalize.assert_called_once_with(task.resolve())
            metadata = json.loads((task / "kanban.json").read_text())
            self.assertEqual(metadata["remoteCi"]["activeRequests"], [])
            self.assertEqual(metadata["repositories"][0]["pullRequests"][0]["ci"], "task-linked remote CI passed")
            self.assertEqual(metadata["remoteCi"]["runHistory"][0]["runId"], 322)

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
            self.assertTrue(result["changed"])
            self.assertEqual(result["active"], 1)
            self.assertEqual(result["resolved"], 0)
            metadata = json.loads((task / "kanban.json").read_text())
            self.assertEqual(metadata["remoteCi"]["activeRequests"][0]["state"], "pending")
            self.assertEqual(metadata["remoteCi"]["activeRequests"][0]["lastObservation"]["checks"][0]["status"], "in_progress")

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
