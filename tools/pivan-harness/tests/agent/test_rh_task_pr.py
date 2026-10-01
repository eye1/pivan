"""Disposable Git/gh/registrar boundary tests for the actual task-pr entrypoint."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SCRIPT = HARNESS_ROOT / "runtime" / "agent" / "rh-task-pr.sh"
FIELDS = "number,url,state,mergeStateStatus,headRefName,baseRefName,headRefOid,isDraft,statusCheckRollup"
REPO_URL = "https://github.com/eye1/pivan"
REASON = "workflow identity unavailable and repository is not enrolled"

FAKE_GH = r'''#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
args = sys.argv[1:]
log = Path(os.environ['GH_TEST_LOG'])
with log.open('a') as f:
    f.write(json.dumps({'cwd': os.getcwd(), 'args': args}) + '\n')
created = Path(str(log) + '.created')
repo = 'https://github.com/eye1/pivan'
def pr(number, state='OPEN'):
    return dict(number=number, url=f'{repo}/pull/{number}', state=state,
                headRefName='task/quoted-path', baseRefName='main', headRefOid='a' * 40,
                isDraft=False, mergeStateStatus='CLEAN', statusCheckRollup=[])
if args[:2] == ['repo', 'view']:
    if os.environ.get('GH_REPO'):
        sys.exit('inherited repository routing was not cleared')
    if os.environ.get('GH_REPO_ERROR'):
        sys.exit('repository authentication failed')
    print(repo)
    sys.exit(0)
if args[:2] == ['pr', 'create']:
    if os.environ.get('GH_CREATE_ERROR'):
        sys.exit('create transport failure; outcome uncertain')
    number = 43 if os.environ.get('GH_PR_STATE') == 'MERGED' else 42
    created.write_text(str(number))
    print(os.environ.get('GH_CREATE_OUTPUT', f'{repo}/pull/{number}'))
    sys.exit(0)
if args[:2] == ['pr', 'list']:
    if os.environ.get('GH_QUERY_ERROR'):
        sys.exit('authentication/network query failure')
    if 'GH_LIST_RAW' in os.environ:
        print(os.environ['GH_LIST_RAW'])
    else:
        items = [pr(42, os.environ.get('GH_PR_STATE', 'OPEN'))] if os.environ.get('GH_EXISTING') == '1' else []
        if created.exists():
            items = [item for item in items if item['number'] != int(created.read_text())]
            items.append(pr(int(created.read_text())))
        print(json.dumps(items))
    sys.exit(0)
if args[:2] == ['pr', 'view']:
    if os.environ.get('GH_VIEW_ERROR'):
        sys.exit('metadata transport failure')
    if 'GH_VIEW_RAW' in os.environ:
        print(os.environ['GH_VIEW_RAW'])
    elif args[2].startswith(repo + '/pull/'):
        print(json.dumps(pr(int(args[2].rsplit('/', 1)[1]))))
    elif os.environ.get('GH_EXISTING') == '1':
        # Deliberately return old history for branch lookup, even after create.
        print(json.dumps(pr(42, os.environ.get('GH_PR_STATE', 'OPEN'))))
    elif created.exists():
        print(json.dumps(pr(int(created.read_text()))))
    else:
        sys.exit('no pull requests found')
    sys.exit(0)
sys.exit('unsupported fake gh command')
'''


class TaskPrTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="pivan task pr ")
        self.root = Path(self.tmp.name).resolve()
        self.repo = self.root / "source repo with spaces"
        self.repo.mkdir()
        self.git("init", "-b", "main")
        self.git("config", "user.email", "test@example.invalid")
        self.git("config", "user.name", "Pivan Test")
        (self.repo / "README.md").write_text("fixture\n")
        self.git("add", "README.md")
        self.git("commit", "-m", "fixture")
        self.git("switch", "-c", "task/quoted-path")
        self.git("remote", "add", "origin", REPO_URL + ".git")
        self.git("update-ref", "refs/remotes/origin/main", "main")
        self.bin = self.root / "bin"
        self.bin.mkdir()
        self.log = self.root / "gh.log"
        gh = self.bin / "gh"
        gh.write_text(FAKE_GH)
        gh.chmod(0o755)
        self.env = {**os.environ, "PATH": f"{self.bin}{os.pathsep}{os.environ['PATH']}",
                    "GH_TEST_LOG": str(self.log)}
        # Nested Bash must not reload the GUI session and replace fake boundaries.
        self.env.pop("BASH_ENV", None)
        self.env.pop("PI_SESSION_FILE", None)
        for key in list(self.env):
            if key.startswith("PIVAN_"):
                self.env.pop(key)
        self.script = SCRIPT

    def tearDown(self):
        self.tmp.cleanup()

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.repo, check=True, capture_output=True, text=True)

    def run_helper(self, *args, env=None, cwd=None):
        return subprocess.run(["bash", str(self.script), *args], text=True, capture_output=True,
                              env=env or self.env, cwd=cwd, check=False)

    def calls(self):
        return [json.loads(line) for line in self.log.read_text().splitlines()] if self.log.exists() else []

    def pr_calls(self):
        return [call for call in self.calls() if call["args"][0] == "pr"]

    def create_count(self):
        return sum(call["args"][:2] == ["pr", "create"] for call in self.calls())

    def task(self, metadata=None):
        task = self.root / "epics" / "E0007-fixture" / "T0961-task-pr"
        task.mkdir(parents=True, exist_ok=True)
        from kanban_transition import empty_metadata
        value = empty_metadata()
        value.update(metadata or {})
        value.update(schemaVersion=3, phaseDeclaredAt=None, currentLane="Coding", substate="Working",
                     localValidation={"version":2,"legacyFailure":None,"requirements":[],"observations":[]},
                     repositories=[{"name":"pivan","baseBranch":"main","featureBranch":"task/quoted-path","deployTarget":None,"pullRequests":[]}])
        value["scheduler"] = None
        for guard in value['guardrails']:
            for key, default in {'checked':False, 'group':None, 'reason':None, 'evidence':None, 'command':None}.items():
                guard.setdefault(key, default)
        (self.root / "AGENTS.md").write_text("Fixture workspace\n")
        (self.root / "README.md").write_text("# Fixture workspace\n")
        (task / "kanban.json").write_text(json.dumps(value) + "\n")
        (task / "checklist.md").write_text("# Task T0961 — PR fixture\n\n## Status: 🟡 In progress\n**Epic:** E0007-fixture\n\n## Phases\n- [ ] PR transport\n")
        alias = self.root / "tmp/E0007/T0961/source-worktrees/pivan"
        alias.parent.mkdir(parents=True, exist_ok=True)
        if not alias.exists():
            alias.symlink_to(self.repo, target_is_directory=True)
        self.qualify_task(task)
        return task

    def qualify_task(self, task):
        cli = [sys.executable, str(HARNESS_ROOT / "cli.py"), "--workspace", str(self.root)]
        for kind in ("final-validation", "smoke"):
            result = subprocess.run(cli + ["task-evidence", "run", str(task), "--repository", "pivan", "--kind", kind,
                "--", sys.executable, "-c", "from pathlib import Path; assert Path('README.md').read_text() == 'fixture\\n'"],
                env=self.env, capture_output=True, text=True, timeout=30)
            self.assertEqual(result.returncode, 0, result.stderr)
        from task_delivery import identity
        revision = self.git("rev-parse", "HEAD").stdout.strip()
        # Explicit fixture declarations; actual local check commands ran above.
        (task / "delivery-facts.json").write_text(json.dumps({"version":1,"taskIdentity":identity(task),"noSource":None,
            "repositories":{"pivan":{"revision":revision,
                "releaseNotes":{"decision":"not-required","ref":"disposable PR transport fixture","rationale":"No shipped source change"},
                "visualSmoke":{"decision":"not-applicable","ref":"actual smoke helper log","rationale":"Nonvisual disposable CLI boundary"}}}}))

    def pr(self, **overrides):
        return dict(number=42, url=f"{REPO_URL}/pull/42", state="OPEN", headRefName="task/quoted-path",
                    baseRefName="main", headRefOid="a" * 40, **overrides)

    def fake_registrar(self, output, status=0):
        # Copy the real runtime; only the registrar subprocess boundary is replaced.
        runtime = self.root / "runtime"
        if not runtime.exists():
            shutil.copytree(SCRIPT.parent, runtime)
        self.script = runtime / SCRIPT.name
        (runtime / "rh-kanban-remote-ci.py").write_text(
            "import sys\n"
            "if __name__ == '__main__':\n"
            f"    print({output!r})\n"
            f"    sys.exit({status})\n"
            "else:\n"
            f"    exec(compile(open({str(SCRIPT.parent / 'rh-kanban-remote-ci.py')!r}).read(), __file__, 'exec'))\n"
        )

    def test_dry_run_and_view_dry_run_never_call_gh(self):
        body = self.root / "body file.md"
        body.write_text("body\n")
        result = self.run_helper("--repo", str(self.repo), "--dry-run", "--title", "T0961 — helper",
                                 "--body-file", str(body), "--draft")
        self.assertEqual(result.returncode, 0, result.stderr)
        create_line = next(line for line in result.stdout.splitlines() if "gh pr create" in line)
        self.assertNotIn("--json", create_line)
        self.assertIn("--draft", create_line)
        self.assertIn("MERGED", result.stdout)
        result = self.run_helper("--repo", str(self.repo), "--dry-run", "--view-only")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("gh pr create", result.stdout)
        self.assertEqual(self.calls(), [])

    def test_create_runs_in_selected_repo_and_queries_created_url(self):
        result = self.run_helper("--repo", str(self.repo), "--title", "T0961 helper", "--body", "body",
                                 env={**self.env, "GH_REPO": "unrelated/repo"})
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.pr_calls()
        self.assertEqual([c["args"][1] for c in calls], ["list", "create", "view"])
        self.assertTrue(all(c["cwd"] == os.path.realpath(self.repo) for c in self.calls()))
        self.assertNotIn("--json", calls[1]["args"])
        self.assertEqual(calls[2]["args"][2], f"{REPO_URL}/pull/42")
        self.assertEqual(calls[2]["args"][-2:], ["--json", FIELDS])
        for flag, value in [("--repo", REPO_URL), ("--head", "task/quoted-path"), ("--base", "main")]:
            self.assertEqual(calls[0]["args"][calls[0]["args"].index(flag) + 1], value)

    def test_caller_relative_body_task_and_kanban_file(self):
        task = self.task()
        body = self.root / "PR body (final)!.md"
        body.write_text(f"## Pivan task\n- Task folder: {task.relative_to(self.root)}\n")
        for task_arg in [[], ["--task", str((task / "kanban.json").relative_to(self.root))]]:
            result = self.run_helper("--repo", str(self.repo), "--title", "helper", "--body-file", body.name,
                                     *task_arg, cwd=self.root)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("WARNING:", result.stderr)
        create = next(c["args"] for c in self.calls() if c["args"][:2] == ["pr", "create"])
        self.assertEqual(create[create.index("--body-file") + 1], str(body.resolve()))
        self.assertEqual(self.create_count(), 1)

    def test_open_pr_idempotence_without_title(self):
        for _ in range(2):
            result = self.run_helper("--repo", str(self.repo), env={**self.env, "GH_EXISTING": "1"})
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("Existing PR found", result.stdout)
        self.assertEqual(self.create_count(), 0)

    def test_merged_predecessor_creates_followup_then_reuses_it(self):
        task = self.task()
        for _ in range(2):
            result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "follow-up",
                                     env={**self.env, "GH_EXISTING": "1", "GH_PR_STATE": "MERGED"})
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn(f"{REPO_URL}/pull/43", result.stdout)
            self.assertNotIn(f"{REPO_URL}/pull/42", result.stdout)
        self.assertEqual(self.create_count(), 1)
        self.assertEqual(self.pr_calls()[2]["args"][2], f"{REPO_URL}/pull/43")

    def test_view_only_history_never_registers_or_creates(self):
        task = self.task()
        self.fake_registrar("should not be called", 7)
        for state in ["MERGED", "CLOSED"]:
            result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--view-only",
                                     env={**self.env, "GH_EXISTING": "1", "GH_PR_STATE": state})
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn(state, result.stdout)
            self.assertNotIn("Registering", result.stdout)
        self.assertEqual(self.create_count(), 0)

    def test_view_only_open_and_absent(self):
        result = self.run_helper("--repo", str(self.repo), "--view-only", env={**self.env, "GH_EXISTING": "1"})
        self.assertEqual(result.returncode, 0, result.stderr)
        result = self.run_helper("--repo", str(self.repo), "--view-only")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("no existing PR found", result.stderr)
        self.assertEqual(self.create_count(), 0)

    def test_selection_rejects_unsafe_results_and_query_errors(self):
        base = self.pr()
        invalid = ["not json", "{}", "null", json.dumps([base, base]), json.dumps([base] * 100)]
        for key, value in [("state", "CLOSED"), ("state", "UNKNOWN"), ("state", None),
                           ("headRefName", "wrong"), ("baseRefName", "wrong"),
                           ("url", "https://github.com/other/repo/pull/42"), ("number", 44)]:
            invalid.append(json.dumps([{**base, key: value}]))
        for raw in invalid:
            with self.subTest(raw=raw[:100]):
                result = self.run_helper("--repo", str(self.repo), "--title", "helper",
                                         env={**self.env, "GH_LIST_RAW": raw})
                self.assertNotEqual(result.returncode, 0)
        for key in ["GH_QUERY_ERROR", "GH_REPO_ERROR"]:
            result = self.run_helper("--repo", str(self.repo), "--title", "helper", env={**self.env, key: "1"})
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("failed", result.stderr)
        self.assertEqual(self.create_count(), 0)

    def test_open_wins_over_closed_or_merged_history(self):
        for state in ["CLOSED", "MERGED"]:
            items = [{**self.pr(), "number": 41, "url": f"{REPO_URL}/pull/41", "state": state}, self.pr()]
            result = self.run_helper("--repo", str(self.repo), env={**self.env, "GH_LIST_RAW": json.dumps(items)})
            self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.create_count(), 0)

    def test_creation_uncertainty_never_retries(self):
        for controls in [{"GH_CREATE_ERROR": "1"}, {"GH_VIEW_ERROR": "1"}, {"GH_VIEW_RAW": "{}"},
                         {"GH_CREATE_OUTPUT": "unrecognized response"},
                         {"GH_VIEW_RAW": json.dumps({**self.pr(), "state": "MERGED"})}]:
            with self.subTest(controls=controls):
                Path(str(self.log) + ".created").unlink(missing_ok=True)
                before = self.create_count()
                result = self.run_helper("--repo", str(self.repo), "--title", "helper", env={**self.env, **controls})
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(self.create_count(), before + 1)
                self.assertRegex(result.stderr, "inspect|Inspect")

    def test_non_kanban_and_recognized_skip_warn_after_existing_or_created_metadata(self):
        for existing in ["0", "1"]:
            for kanban in [False, True]:
                task = self.task()
                if not kanban:
                    (task / "kanban.json").unlink()
                result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper",
                                         env={**self.env, "GH_EXISTING": existing})
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(f"{REPO_URL}/pull/42", result.stdout)
                self.assertIn("WARNING:", result.stderr)
                self.assertIn("not enrolled/unavailable" if kanban else "Kanban-only", result.stderr)
                Path(str(self.log) + ".created").unlink(missing_ok=True)

    def test_registration_bad_outputs_and_nonzero_remain_partial_failure(self):
        task = self.task()
        skip = dict(changed=False, kanban=str(task / "kanban.json"), repository="eye1/pivan", skipped=True, reason=REASON)
        bad = ["", "not JSON", "{}", "[]", "null", json.dumps([skip, {"error": "failed"}]),
               json.dumps({**skip, "reason": "unknown skip"}), json.dumps({**skip, "skipped": "true"}),
               json.dumps({**skip, "repository": "other/repo"}), json.dumps({**skip, "kanban": "/wrong"}),
               json.dumps({**skip, "error": "failed"}), json.dumps({**skip, "changed": True}),
               json.dumps(dict(changed=True, kanban=str(task / "kanban.json"), requestId="missing"))]
        failures = [(json.dumps(skip), 7),
                    ("missing existing kanban.json under fixture; remote CI enrollment is Kanban-only", 7)]
        for output, status in [(raw, 0) for raw in bad] + failures:
            with self.subTest(output=output, status=status):
                self.fake_registrar(output, status)
                result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper")
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("PR exists", result.stderr)
                self.assertIn("registration failed", result.stderr)
                self.assertIn(f"{REPO_URL}/pull/42", result.stdout)
        self.assertEqual(self.create_count(), 1)

    def test_singleton_skip_list_and_explicit_hosted_gate(self):
        task = self.task()
        skip = dict(changed=False, kanban=str(task / "kanban.json"), repository="eye1/pivan", skipped=True, reason=REASON)
        self.fake_registrar(json.dumps([skip]))
        result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper")
        self.assertEqual(result.returncode, 0, result.stderr)
        for metadata in [{"stopConditions": ["hosted-ci"]},
                         {"guardrails": [{"label": "hosted ci gate", "status": "not-started"}]}]:
            self.task(metadata)
            result = self.run_helper("--repo", str(self.repo), "--task", str(task))
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("explicit hosted-CI gate", result.stderr)

    def test_real_enrolled_registration_and_existing_contract_are_preserved(self):
        task = self.task({
            "schemaVersion": 3, "modeType": "Dispatcher-managed", "autonomyLevel": "A3",
            "ownerSession": None, "lastUpdated": "2026-09-21T09:00:00Z",
            "allowedActions": [], "forbiddenActions": [], "timeBudget": None, "stopConditions": [],
            "lanePersona": None, "hitlGates": {"qaManualSmoke": False, "reviewPr": False, "deployRelease": False},
            "currentLane": "Coding", "substate": "Running", "returnCount": 0, "targetReturnLane": None,
            "repositories": [], "guardrails": [], "handoffNextAction": "continue", "handoffResumePrompt": None,
            "handoffEvidence": "fixture", "transitions": [], "pushback": None, "scheduler": None,
            "warnings": [], "historicalExecutionEvidence": [],
        })
        workflow = self.repo / ".github" / "workflows" / "ci.yaml"
        workflow.parent.mkdir(parents=True)
        workflow.write_text("name: CI\non: push\n")
        self.git("add", ".github/workflows/ci.yaml")
        self.git("commit", "-m", "fixture CI enrollment")
        self.qualify_task(task)
        env = {**self.env, "GH_EXISTING": "1", "GH_PR_STATE": "MERGED"}
        for _ in range(2):
            result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper", env=env)
            self.assertEqual(result.returncode, 0, result.stderr)
            metadata = json.loads((task / "kanban.json").read_text())
            requests = metadata["remoteCi"]["activeRequests"]
            self.assertEqual(len(requests), 1)
            self.assertEqual(requests[0]["pullRequest"]["number"], 43)
            workflow.unlink(missing_ok=True)
        success = dict(changed=False, kanban=str(task / "kanban.json"), requestId=requests[0]["requestId"])
        self.fake_registrar(json.dumps([success]))
        result = self.run_helper("--repo", str(self.repo), "--task", str(task), env=env)
        self.assertEqual(result.returncode, 0, result.stderr)
        original = dict(requests[0])
        for field, wrong in [("requiredSha", "wrong"), ("kind", "base"), ("targetBranch", "other"),
                             ("pullRequest", {"number": 42, "url": f"{REPO_URL}/pull/42"}),
                             ("repository", {"owner": "other", "name": "repo"}), ("workflow", {})]:
            requests[0] = {**original, field: wrong}
            (task / "kanban.json").write_text(json.dumps(metadata))
            result = self.run_helper("--repo", str(self.repo), "--task", str(task), env=env)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("does not match the authoritative PR", result.stderr)
        requests[0] = original
        (task / "kanban.json").write_text(json.dumps(metadata))
        skip = dict(changed=False, kanban=str(task / "kanban.json"), repository="eye1/pivan", skipped=True, reason=REASON)
        self.fake_registrar(json.dumps(skip))
        result = self.run_helper("--repo", str(self.repo), "--task", str(task))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("enrollment/workflow contract", result.stderr)

    def test_preflight_paths_branches_and_missing_title(self):
        missing = self.run_helper("--view-only")
        self.assertIn("--repo is required", missing.stderr)
        not_repo = self.root / "not repo"
        not_repo.mkdir()
        self.assertIn("not a git repository", self.run_helper("--repo", str(not_repo), "--view-only").stderr)
        for args, message in [(["--base", "task/quoted-path"], "head branch and base branch"),
                              (["--base", "missing"], "base branch was not found"),
                              (["--head", "missing"], "head branch was not found"),
                              (["--head", "bad branch"], "invalid head branch"),
                              (["--body-file", "missing body.md"], "body file not found"),
                              (["--task", str(self.root / "missing task")], "task path does not exist")]:
            result = self.run_helper("--repo", str(self.repo), *args, cwd=self.root)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(message, result.stderr)
        note = self.root / "task.txt"
        note.write_text("not kanban")
        result = self.run_helper("--repo", str(self.repo), "--task", str(note))
        self.assertIn("task path must be a directory or kanban.json", result.stderr)
        self.assertEqual(self.calls(), [])
        result = self.run_helper("--repo", str(self.repo))
        self.assertIn("--title is required", result.stderr)
        self.assertEqual(self.create_count(), 0)


if __name__ == "__main__":
    unittest.main()
