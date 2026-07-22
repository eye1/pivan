#!/usr/bin/env python3
import importlib.util
import json
import os
import sys
import tempfile
import unittest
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
        task = root / "epics" / "E0007-repohub-gui" / "T679-async-task-linked-remote-ci-hygiene"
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
            "--repository", "spletnik/repohub-gui",
            "--workflow-name", "CI",
            "--workflow-path", ".github/workflows/ci.yaml",
            "--required-check", "Lint / Format / TS Build",
            "--target-branch", "feature",
            "--target-ref", "refs/heads/feature",
            "--required-sha", "abc123",
            "--pr-number", "42",
            "--pr-url", "https://github.com/spletnik/repohub-gui/pull/42",
            "--registered-at", "2026-07-22T11:00:00Z",
        ]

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
                        "url": "https://github.com/spletnik/repohub-gui/pull/42",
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
            self.assertEqual({request["kind"] for request in requests}, {"feature", "base"})
            self.assertEqual(
                {request["requiredSha"] for request in requests},
                {"abc123", "def456"},
            )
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
                        "url": "https://github.com/spletnik/repohub-gui/pull/42",
                        "state": "MERGED",
                        "baseRefName": "main",
                        "mergeCommit": {"oid": "def456"},
                        "statusCheckRollup": [],
                    },
                    {
                        "number": 7,
                        "url": "https://github.com/spletnik/km-repo-tasks/pull/7",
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
            self.assertEqual(len(requests), 2)
            self.assertEqual({request["repository"]["name"] for request in requests}, {"repohub-gui"})
            base = next(request for request in requests if request["kind"] == "base")
            self.assertEqual(base["workflow"]["name"], "CI")
            self.assertEqual(base["requiredSha"], "def456")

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
                "    'databaseId': 100, 'url': 'https://github.com/spletnik/repohub-gui/actions/runs/100',\n"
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


if __name__ == "__main__":
    unittest.main()
