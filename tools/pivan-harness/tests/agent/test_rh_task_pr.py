"""Tests for the shared cross-repository task PR helper."""
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SCRIPT = HARNESS_ROOT / "runtime" / "agent" / "rh-task-pr.sh"
FIELDS = "number,url,state,mergeStateStatus,headRefName,baseRefName,headRefOid,isDraft,statusCheckRollup"


class TaskPrTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="pivan task pr ")
        self.root = Path(self.tmp.name)
        self.repo = self.root / "source repo with spaces"
        self.repo.mkdir()
        self.git("init", "-b", "main")
        self.git("config", "user.email", "test@example.invalid")
        self.git("config", "user.name", "Pivan Test")
        (self.repo / "README.md").write_text("fixture\n")
        self.git("add", "README.md")
        self.git("commit", "-m", "fixture")
        self.git("switch", "-c", "task/quoted-path")
        self.bin = self.root / "bin"
        self.bin.mkdir()
        self.log = self.root / "gh.log"
        gh = self.bin / "gh"
        gh.write_text(
            "#!/usr/bin/env python3\n"
            "import json, os, sys\n"
            "from pathlib import Path\n"
            "log = Path(os.environ['GH_TEST_LOG'])\n"
            "with log.open('a') as f:\n"
            "    f.write(json.dumps({'cwd': os.getcwd(), 'args': sys.argv[1:]}) + '\\n')\n"
            "created = Path(str(log) + '.created')\n"
            "if sys.argv[1:3] == ['pr', 'view']:\n"
            "    if os.environ.get('GH_EXISTING') == '1' or created.exists():\n"
            "        print(json.dumps({\n"
            "            'number': 42,\n"
            "            'url': os.environ.get('GH_PR_URL', 'https://example.invalid/pr/42'),\n"
            "            'state': 'OPEN',\n"
            "            'headRefName': 'task/quoted-path',\n"
            "            'baseRefName': 'main',\n"
            "            'headRefOid': 'abc123',\n"
            "        }))\n"
            "        raise SystemExit(0)\n"
            "    raise SystemExit(1)\n"
            "if sys.argv[1:3] == ['pr', 'create']:\n"
            "    created.write_text('1')\n"
            "    print('https://example.invalid/pr/42')\n"
        )
        gh.chmod(0o755)
        self.env = {
            **os.environ,
            "PATH": f"{self.bin}{os.pathsep}{os.environ['PATH']}",
            "GH_TEST_LOG": str(self.log),
        }

    def tearDown(self):
        self.tmp.cleanup()

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.repo, check=True, capture_output=True, text=True)

    def run_helper(self, *args, env=None, cwd=None):
        return subprocess.run(
            ["bash", str(SCRIPT), *args],
            text=True,
            capture_output=True,
            env=env or self.env,
            cwd=cwd,
            check=False,
        )

    def calls(self):
        if not self.log.exists():
            return []
        return [json.loads(line) for line in self.log.read_text().splitlines()]

    def test_dry_run_is_repo_explicit_path_safe_and_never_uses_create_json(self):
        body = self.root / "body file.md"
        body.write_text("body\n")
        result = self.run_helper(
            "--repo", str(self.repo), "--dry-run", "--title", "T0150 — Shared helper",
            "--body-file", str(body), "--draft",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(str(self.repo), result.stdout)
        create_line = next(line for line in result.stdout.splitlines() if "gh pr create" in line)
        self.assertNotIn("--json", create_line)
        self.assertIn("--draft", create_line)
        self.assertIn(f"gh pr view 'task/quoted-path' --json {FIELDS}", result.stdout)
        self.assertEqual(self.calls(), [])

    def test_create_runs_in_selected_repo_then_queries_structured_metadata(self):
        result = self.run_helper(
            "--repo", str(self.repo), "--title", "T0150 helper", "--body", "body",
            env={**self.env, "GH_EXISTING": "0"},
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.calls()
        self.assertEqual([call["args"][:2] for call in calls], [["pr", "view"], ["pr", "create"], ["pr", "view"]])
        self.assertTrue(all(call["cwd"] == os.path.realpath(self.repo) for call in calls))
        create = calls[1]["args"]
        self.assertNotIn("--json", create)
        self.assertEqual(calls[2]["args"][-2:], ["--json", FIELDS])

    def test_create_resolves_caller_relative_body_before_repo_change(self):
        caller = self.root / "task caller [review]"
        caller.mkdir()
        body = caller / "PR body (final)!.md"
        body.write_text("caller-relative body\n")
        result = self.run_helper(
            "--repo", str(self.repo), "--title", "T0152 caller-relative helper",
            "--body-file", body.name,
            env={**self.env, "GH_EXISTING": "0"},
            cwd=caller,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.calls()
        self.assertEqual([call["args"][:2] for call in calls], [["pr", "view"], ["pr", "create"], ["pr", "view"]])
        create = calls[1]["args"]
        body_arg = create[create.index("--body-file") + 1]
        self.assertEqual(body_arg, os.path.realpath(body))
        self.assertTrue(Path(body_arg).is_file())
        self.assertEqual(calls[1]["cwd"], os.path.realpath(self.repo))

    def test_existing_pr_is_reported_without_duplicate_creation(self):
        result = self.run_helper("--repo", str(self.repo), "--title", "ignored", env={**self.env, "GH_EXISTING": "1"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Existing PR found", result.stdout)
        self.assertEqual(len(self.calls()), 1)

    def test_existing_pr_non_kanban_registration_warns_successfully_after_metadata(self):
        caller = self.root / "workspace caller"
        task = caller / "epics" / "E0007-repohub-gui" / "T0807-task-pr-remote-ci-scaffold-sync"
        task.mkdir(parents=True)
        result = self.run_helper(
            "--repo", str(self.repo), "--task", "epics/E0007-repohub-gui/T0807-task-pr-remote-ci-scaffold-sync",
            "--title", "ignored",
            env={**self.env, "GH_EXISTING": "1"},
            cwd=caller,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Existing PR found", result.stdout)
        self.assertIn("https://example.invalid/pr/42", result.stdout)
        self.assertIn("WARNING:", result.stderr)
        self.assertIn("remote CI enrollment is Kanban-only", result.stderr)
        self.assertIn(os.path.realpath(task), result.stderr)
        self.assertEqual([call["args"][:2] for call in self.calls()], [["pr", "view"]])

    def test_created_pr_non_kanban_registration_warns_successfully_after_metadata(self):
        task = self.root / "non-kanban task"
        task.mkdir()
        result = self.run_helper(
            "--repo", str(self.repo), "--task", str(task), "--title", "T0807 helper", "--body", "body",
            env={**self.env, "GH_EXISTING": "0"},
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("https://example.invalid/pr/42", result.stdout)
        self.assertIn("WARNING:", result.stderr)
        self.assertIn("remote CI enrollment is Kanban-only", result.stderr)
        self.assertEqual([call["args"][:2] for call in self.calls()], [["pr", "view"], ["pr", "create"], ["pr", "view"]])

    def test_registration_skipped_for_kanban_task_remains_hard_failure(self):
        task = self.root / "epics" / "E0007-repohub-gui" / "T0807-task-pr-remote-ci-scaffold-sync"
        task.mkdir(parents=True)
        (task / "kanban.json").write_text("{}\n")
        (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        result = self.run_helper(
            "--repo", str(self.repo), "--task", str(task), "--title", "ignored",
            env={**self.env, "GH_EXISTING": "1", "GH_PR_URL": "https://github.com/eye1/pivan/pull/42"},
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("feature remote-CI registration was skipped", result.stderr)
        self.assertIn('"skipped": true', result.stdout)
        self.assertEqual([call["args"][:2] for call in self.calls()], [["pr", "view"]])

    def test_view_only_fails_when_pr_does_not_exist(self):
        result = self.run_helper("--repo", str(self.repo), "--view-only")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("no existing PR found", result.stderr)

    def test_rejects_missing_or_non_repository_repo(self):
        missing = self.run_helper("--view-only")
        self.assertIn("--repo is required", missing.stderr)
        not_repo = self.root / "not repo"
        not_repo.mkdir()
        invalid = self.run_helper("--repo", str(not_repo), "--view-only")
        self.assertIn("not a git repository", invalid.stderr)

    def test_rejects_invalid_base_head_and_missing_body_file(self):
        same = self.run_helper("--repo", str(self.repo), "--base", "task/quoted-path", "--view-only")
        self.assertIn("head branch and base branch", same.stderr)
        bad_base = self.run_helper("--repo", str(self.repo), "--base", "missing", "--view-only")
        self.assertIn("base branch was not found", bad_base.stderr)
        bad_head = self.run_helper("--repo", str(self.repo), "--head", "missing", "--view-only")
        self.assertIn("head branch was not found", bad_head.stderr)
        body = self.run_helper(
            "--repo", str(self.repo), "--dry-run", "--title", "title",
            "--body-file", str(self.root / "missing.md"),
        )
        self.assertIn("body file not found", body.stderr)
        self.assertEqual(self.calls(), [])

    def test_missing_or_non_kanban_file_task_path_fails_before_gh(self):
        missing = self.run_helper(
            "--repo", str(self.repo), "--title", "title", "--task", str(self.root / "missing task"),
        )
        self.assertNotEqual(missing.returncode, 0)
        self.assertIn("task path does not exist", missing.stderr)
        note = self.root / "task.txt"
        note.write_text("not kanban\n")
        invalid_file = self.run_helper(
            "--repo", str(self.repo), "--title", "title", "--task", str(note),
        )
        self.assertNotEqual(invalid_file.returncode, 0)
        self.assertIn("task path must be a directory or kanban.json", invalid_file.stderr)
        self.assertEqual(self.calls(), [])

    def test_missing_relative_body_file_fails_before_gh(self):
        caller = self.root / "task caller [missing]"
        caller.mkdir()
        result = self.run_helper(
            "--repo", str(self.repo), "--title", "title",
            "--body-file", "missing body (draft)!.md",
            cwd=caller,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("body file not found: missing body (draft)!.md", result.stderr)
        self.assertEqual(self.calls(), [])


if __name__ == "__main__":
    unittest.main()
