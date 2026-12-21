import remote_ci_receipt_compat as records
import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path

from harness_kit import (
    AGENT, HARNESS_ROOT, build_task, build_workspace, git, init_repository, isolated_env, load_module,
    recorded_calls, recording_proxy, repository_record, run, seeded_remote_checkout, write_raw,
)

SCRIPT = AGENT / "rh-task-pr.sh"
FIELDS = "number,url,state,mergeStateStatus,headRefName,baseRefName,headRefOid,isDraft,statusCheckRollup"
VIEW_FIELDS = FIELDS + ",mergeCommit,mergedAt"
REPO_URL = "https://github.com/eye1/pivan"
REASON = "workflow identity unavailable and repository is not enrolled"
BRIEF = "Operators see the task brief on top of each new PR."
REFERENCE = "Task: T0961 — task-pr"
STUB_GOAL = "Task stub for `task-pr`. Expand this section with the real task goal before work begins."


def checklist_text(goal, state="finalized"):
    return (f"## Status: 🟡 In progress\n**Task creation state:** {state}\n\n## Goal\n\n{goal}\n\n"
            "## Phases\n\n### Phase 1 — Test\n\n- [ ] Step.\n")


def allocation(name="pivan", branch="task/quoted-path"):
    return repository_record(name, feature=branch)


def seed_source(repo):
    write_raw(repo / "README.md", "fixture\n")


outcomes = load_module(SCRIPT.with_name("rh-task-pr-outcomes.py"), "task_pr_outcomes_test")

FAKE_GH = r'''import os, json, sys
from pathlib import Path
args = sys.argv[1:]
root = Path(os.environ['FIXTURE'])
created = root / 'pr-created'
repo = 'https://github.com/eye1/pivan'
def pr(number, state='OPEN'):
    item = dict(number=number, url=f'{repo}/pull/{number}', state=state,
                headRefName='task/quoted-path', baseRefName='main', headRefOid=os.environ.get('PR_SHA', 'a' * 40),
                isDraft=False, mergeStateStatus='CLEAN', statusCheckRollup=[])
    if args[-1].endswith(',mergeCommit,mergedAt'):
        item.update(mergeCommit={'oid': 'b' * 40} if state == 'MERGED' else None,
                    mergedAt='2026-12-15T10:00:00Z' if state == 'MERGED' else None)
    return item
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
    if '--body' in args:
        (root / 'created-body').write_text(args[args.index('--body') + 1])
    elif '--body-file' in args:
        (root / 'created-body').write_text(Path(args[args.index('--body-file') + 1]).read_text())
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
    elif args[2].isdigit():
        print(json.dumps(pr(int(args[2]), os.environ.get('GH_PR_STATE', 'OPEN'))))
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
        self.root = Path(self.tmp.name)
        self.workspace = init_repository(self.root / "workspace")
        self.epic = build_workspace(self.workspace, "E0007-fixture")
        self.repo, _ = seeded_remote_checkout(self.root, "source repo with spaces", seed_source)
        self.git("switch", "-c", "task/quoted-path")
        self.git("push", "-q", "origin", "task/quoted-path")
        self.bin = self.root / "bin"
        self.log = self.root / "gh.log"
        write_raw(self.root / "provider.py", FAKE_GH)
        recording_proxy(self.bin, "gh", 'exec python3 "$FIXTURE/provider.py" "$@"', self.log, ("PWD",))
        self.env = isolated_env({"FIXTURE": str(self.root)}, workspace=self.workspace,
                                bin_dir=self.bin, drop_prefixes=("GIT_", "GH_"))
        self.script = SCRIPT

    def tearDown(self):
        self.tmp.cleanup()

    def git(self, *args):
        return git(self.repo, *args)

    def run_helper(self, *args, env=None, cwd=None):
        return run(["bash", str(self.script), *args], env=env or self.env, cwd=cwd)

    def calls(self):
        return recorded_calls(self.log, ("PWD",))

    def pr_calls(self):
        return [call for call in self.calls() if call["args"][0] == "pr"]

    def create_count(self):
        return sum(call["args"][:2] == ["pr", "create"] for call in self.calls())

    def task(self, metadata=None, *, status="🟡 In progress", goal=STUB_GOAL, **checklist):
        return build_task(self.epic / "T0961-task-pr", status=status, goal=goal,
                          metadata={"repositories": [allocation()], **(metadata or {})}, **checklist)

    def pr(self, **overrides):
        return dict(number=42, url=f"{REPO_URL}/pull/42", state="OPEN", headRefName="task/quoted-path",
                    baseRefName="main", headRefOid="a" * 40, **overrides)

    def fake_registrar(self, output, status=0):
        package = self.root / "harness"
        if not package.exists():
            shutil.copytree(HARNESS_ROOT / "runtime", package / "runtime")
            shutil.copy2(HARNESS_ROOT / "managed_tools.py", package)
        self.script = package / "runtime" / "agent" / SCRIPT.name
        self.script.with_name("rh-kanban-remote-ci.py").write_text(
            "import sys\n"
            "from pathlib import Path\n"
            "if __name__ == '__main__':\n"
            f"    Path({str(self.root / 'registrar-called')!r}).touch()\n"
            f"    print({output!r})\n"
            f"    sys.exit({status})\n"
            "else:\n"
            "    raise AssertionError('PR outcomes must not import the registrar shell')\n"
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
        self.assertTrue(all(c["PWD"] == os.path.realpath(self.repo) for c in self.calls()))
        self.assertNotIn("--json", calls[1]["args"])
        self.assertEqual(calls[2]["args"][2], f"{REPO_URL}/pull/42")
        self.assertEqual(calls[2]["args"][-2:], ["--json", FIELDS])
        for flag, value in [("--repo", REPO_URL), ("--head", "task/quoted-path"), ("--base", "main")]:
            self.assertEqual(calls[0]["args"][calls[0]["args"].index(flag) + 1], value)

    def test_publication_does_not_require_hosted_completion_or_full_local_certificate(self):
        metadata = self.pr(isDraft=False, mergeStateStatus="UNSTABLE", statusCheckRollup=[
            {"name": "Required CI", "status": "IN_PROGRESS", "conclusion": None}])
        result = self.run_helper("--repo", str(self.repo), "--title", "targeted local evidence",
                                 "--body", "Targeted checks and current smoke passed; hosted CI pending.",
                                 env={**self.env, "GH_VIEW_RAW": json.dumps(metadata)})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.create_count(), 1)
        receipt = next(json.loads(line) for line in result.stdout.splitlines() if line.startswith('{'))
        self.assertEqual(receipt['statusCheckRollup'], metadata['statusCheckRollup'])
        self.assertFalse(any(call["args"][:2] == ["pr", "merge"] for call in self.calls()))

    def test_caller_relative_body_task_and_kanban_file(self):
        task = self.task()
        body = self.root / "PR body (final)!.md"
        body.write_text(f"## Pivan task\n- Task folder: {task.relative_to(self.root)}\n")
        for task_arg in [[], ["--task", str((task / "kanban.json").relative_to(self.root))]]:
            result = self.run_helper("--repo", str(self.repo), "--title", "helper", "--body-file", body.name,
                                     *task_arg, cwd=self.root)
            self.assertEqual(result.returncode, 0, result.stderr)
            receipts = [json.loads(line) for line in result.stdout.splitlines() if line.startswith('{')]
            self.assertEqual(receipts[-1]['monitoring'], 'protected-branches')
        create = next(c["args"] for c in self.calls() if c["args"][:2] == ["pr", "create"])
        self.assertEqual(create[create.index("--body-file") + 1], str(body.resolve()))
        self.assertEqual(self.create_count(), 1)
        self.assertEqual((self.root / "created-body").read_bytes(), body.read_bytes())

    def test_open_pr_idempotence_without_title(self):
        task = self.task()
        kanban = task / "kanban.json"
        store = self.workspace / ".git/pivan-branch-health/state.json"
        head = self.git("rev-parse", "HEAD").stdout.strip()
        env = {**self.env, "GH_EXISTING": "1", "PR_SHA": head}
        repo_args = ("--repo", str(self.repo), "--task", str(task))
        before = kanban.read_bytes()
        viewed = self.run_helper(*repo_args, "--view-only", "--pr", "42", env=env)
        self.assertEqual(viewed.returncode, 0, viewed.stderr)
        expected = next(json.loads(line) for line in viewed.stdout.splitlines() if line.startswith("{"))
        self.assertEqual((expected["url"], expected["state"], expected["headRefOid"], expected["baseRefName"]),
                         (f"{REPO_URL}/pull/42", "OPEN", head, "main"))
        self.assertEqual(kanban.read_bytes(), before)
        self.assertFalse(store.exists())
        for _ in range(2):
            result = self.run_helper(*repo_args, "--head", expected["headRefName"], "--base", "main", env=env)
            self.assertEqual(result.returncode, 0, result.stderr)
            receipts = [json.loads(line) for line in result.stdout.splitlines() if line.startswith("{")]
            self.assertEqual(receipts[0], {key: value for key, value in expected.items()
                                           if key not in ("mergeCommit", "mergedAt")})
            saved = json.loads(kanban.read_text())["repositories"][0]["pullRequests"]
            self.assertEqual([(pr["url"], pr["ci"]) for pr in saved], [(expected["url"], "pending")])
            associations = json.loads(store.read_text())["tasks"]
            association = associations[receipts[1]["associationId"]]
            self.assertEqual(len(associations), 1)
            self.assertEqual((association["taskPath"], association["prUrl"]), (str(task.resolve()), expected["url"]))
        self.assertEqual([call["args"][1] for call in self.pr_calls()], ["view", "list", "list"])

    def test_merged_predecessor_creates_followup_then_reuses_it(self):
        task = self.task()
        for _ in range(2):
            result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "follow-up",
                                     env={**self.env, "GH_EXISTING": "1", "GH_PR_STATE": "MERGED"})
            self.assertEqual(result.returncode, 0, result.stderr)
            receipt = next(json.loads(line) for line in result.stdout.splitlines() if line.startswith('{'))
            self.assertEqual(receipt['url'], f'{REPO_URL}/pull/43')
        self.assertEqual(self.create_count(), 1)
        self.assertEqual(self.pr_calls()[2]["args"][2], f"{REPO_URL}/pull/43")

    def test_read_only_modes_never_write_or_register(self):
        task = self.task()
        kanban = task / "kanban.json"
        before = kanban.read_bytes()
        self.fake_registrar("should not be called", 7)
        for state in ["OPEN", "MERGED", "CLOSED"]:
            result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--view-only",
                                     env={**self.env, "GH_EXISTING": "1", "GH_PR_STATE": state})
            self.assertEqual(result.returncode, 0, result.stderr)
            receipt = next(json.loads(line) for line in result.stdout.splitlines() if line.startswith('{'))
            self.assertEqual(receipt['state'], state)
            self.assertFalse((self.root / 'registrar-called').exists())
        calls = self.calls()
        result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper", "--dry-run")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(kanban.read_bytes(), before)
        self.assertEqual(self.calls(), calls)
        self.assertEqual(self.create_count(), 0)

    def test_view_only_open_and_absent(self):
        result = self.run_helper("--repo", str(self.repo), "--view-only", env={**self.env, "GH_EXISTING": "1"})
        self.assertEqual(result.returncode, 0, result.stderr)
        result = self.run_helper("--repo", str(self.repo), "--view-only")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.create_count(), 0)

    def test_head_view_returns_open_pr_facts(self):
        result = self.run_helper("--repo", str(self.repo), "--view-only", "--head", "task/quoted-path",
                                 env={**self.env, "GH_EXISTING": "1"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.pr_calls()[0]["args"], ["pr", "view", "task/quoted-path", "--repo", REPO_URL,
                                                      "--json", VIEW_FIELDS])
        lines = result.stdout.splitlines()
        metadata = next(json.loads(line) for line in lines if line.startswith("{"))
        self.assertEqual(metadata["number"], 42)
        self.assertIsNone(metadata["mergeCommit"])
        self.assertIsNone(metadata["mergedAt"])
        self.assertEqual((metadata['state'], metadata['headRefOid'], metadata['baseRefName']), ('OPEN', 'a' * 40, 'main'))
        self.assertFalse((self.workspace / "scratch.noindex").exists())

    def test_numbered_snapshots_preserve_previous_bytes_and_do_not_record_or_enroll(self):
        write_raw(self.workspace / ".gitignore", "/scratch.noindex/\n")
        task = self.task()
        kanban = task / "kanban.json"
        before = kanban.read_bytes()
        self.fake_registrar("should not be called", 7)
        self.git("switch", "main")
        self.git("branch", "-D", "task/quoted-path")
        args = ("--repo", str(self.repo), "--view-only", "--pr", "41", "--save",
                "--task", str(kanban.relative_to(self.root)))
        env = {**self.env, "GH_PR_STATE": "MERGED"}
        dry = self.run_helper(*args, "--dry-run", cwd=self.root, env=env)
        self.assertEqual(dry.returncode, 0, dry.stderr)
        self.assertEqual(self.calls(), [])
        self.assertFalse((self.workspace / "scratch.noindex").exists())
        expected_dir = self.workspace.resolve() / "scratch.noindex/E0007/T0961/evidence"
        snapshots = {}
        for check_rollup in ([], [{"conclusion": "SUCCESS"}]):
            if snapshots:
                previous = json.loads(next(iter(snapshots.values())))
                env = {**env, "GH_VIEW_RAW": json.dumps({**previous, "statusCheckRollup": check_rollup})}
            result = self.run_helper(*args, cwd=self.root, env=env)
            self.assertEqual(result.returncode, 0, result.stderr)
            lines = result.stdout.splitlines()
            metadata = next(json.loads(line) for line in lines if line.startswith("{"))
            self.assertEqual(metadata["number"], 41)
            self.assertEqual(metadata["mergeCommit"], {"oid": "b" * 40})
            self.assertEqual(metadata["mergedAt"], "2026-12-15T10:00:00Z")
            self.assertEqual((metadata['state'], metadata['headRefOid'], metadata['baseRefName']), ('MERGED', 'a' * 40, 'main'))
            saved, = set(expected_dir.glob("*.json")) - snapshots.keys()
            self.assertRegex(saved.name, r"^pr-41-merged-[0-9a-f]+\.json$")
            self.assertEqual(json.loads(saved.read_text()), metadata)
            self.assertNotIn(saved, snapshots)
            snapshots[saved] = saved.read_bytes()
        self.assertEqual({path: path.read_bytes() for path in expected_dir.glob("*.json")}, snapshots)
        self.assertEqual(len(set(snapshots.values())), 2)
        self.assertEqual(kanban.read_bytes(), before)
        self.assertFalse((self.workspace / ".git/pivan-branch-health/state.json").exists())
        self.assertEqual([call["args"] for call in self.pr_calls()],
                         [["pr", "view", "41", "--repo", REPO_URL, "--json", VIEW_FIELDS]] * 2)

    def test_view_save_refusals_do_not_create_evidence(self):
        task = self.task()
        noncanonical = self.workspace / "other-task"
        write_raw(noncanonical / "checklist.md", (task / "checklist.md").read_text())
        alias = self.epic / "T0999-task-alias"
        alias.symlink_to(task, target_is_directory=True)
        cases = [(["--save", "--task", str(task)], {}), (["--pr", "41"], {}),
                 (["--view-only", "--save"], {}), (["--view-only", "--pr", "--save"], {}),
                 (["--view-only", "--pr", "41", "--head", "task/quoted-path"], {}),
                 (["--view-only", "--pr", "41", "--base", "main"], {})]
        view = ["--view-only", "--pr", "41", "--save", "--task"]
        cases += [(view + [str(path)], {}) for path in (noncanonical, alias)]
        cases += [(view + [str(task)], {}),
                  (view + [str(task)], {"GH_VIEW_RAW": json.dumps(self.pr())}),
                  (view + [str(task)], {"GH_VIEW_ERROR": "1"})]
        for args, env in cases:
            with self.subTest(args=args, env=env):
                result = self.run_helper("--repo", str(self.repo), *args, env={**self.env, **env})
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse((self.workspace / "scratch.noindex").exists())
        self.assertEqual(self.create_count(), 0)

    def test_selection_rejects_unsafe_results_and_query_errors(self):
        base = self.pr()
        invalid = ["not json", "{}", "null", json.dumps([base, base]), json.dumps([base] * 100)]
        for key, value in [("state", "CLOSED"), ("state", "UNKNOWN"), ("state", None),
                           ("headRefName", "wrong"), ("baseRefName", "wrong"),
                           ("url", "https://github.com/other/repo/pull/42"), ("number", 44)]:
            invalid.append(json.dumps([{**base, key: value}]))
        for raw in invalid:
            with self.subTest(raw=raw[:100]), self.assertRaises(ValueError):
                outcomes.select_open(json.loads(raw), REPO_URL, "task/quoted-path", "main")
        result = self.run_helper("--repo", str(self.repo), "--title", "helper",
                                 env={**self.env, "GH_LIST_RAW": json.dumps([base, base])})
        self.assertNotEqual(result.returncode, 0)
        for key in ["GH_QUERY_ERROR", "GH_REPO_ERROR"]:
            with self.subTest(key=key):
                self.log.unlink(missing_ok=True)
                result = self.run_helper("--repo", str(self.repo), "--title", "helper", env={**self.env, key: "1"})
                self.assertNotEqual(result.returncode, 0)
                self.assertTrue(self.calls())
                self.assertNotIn("create", [call["args"][1] for call in self.pr_calls()])
        self.assertEqual(self.create_count(), 0)

    def test_open_wins_over_closed_or_merged_history(self):
        for state in ["CLOSED", "MERGED"]:
            items = [{**self.pr(), "number": 41, "url": f"{REPO_URL}/pull/41", "state": state}, self.pr()]
            result = self.run_helper("--repo", str(self.repo), env={**self.env, "GH_LIST_RAW": json.dumps(items)})
            self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.create_count(), 0)

    def test_creation_uncertainty_never_retries(self):
        task = self.task()
        kanban = task / "kanban.json"
        original = kanban.read_bytes()
        self.fake_registrar("should not be called", 7)
        for controls in [{"GH_CREATE_ERROR": "1"}, {"GH_VIEW_ERROR": "1"}, {"GH_VIEW_RAW": "{}"},
                         {"GH_CREATE_OUTPUT": "unrecognized response"},
                         {"GH_VIEW_RAW": json.dumps({**self.pr(), "state": "MERGED"})}]:
            with self.subTest(controls=controls):
                (self.root / "pr-created").unlink(missing_ok=True)
                before = self.create_count()
                result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper",
                                         env={**self.env, **controls})
                self.assertEqual(result.returncode, 1)
                self.assertEqual(self.create_count(), before + 1)
                self.assertEqual(kanban.read_bytes(), original)
                self.assertFalse((self.root / "registrar-called").exists())
                if "GH_VIEW_ERROR" in controls or "GH_VIEW_RAW" in controls:
                    self.assertIn(f"{REPO_URL}/pull/42", result.stderr)

    def test_create_and_reuse_record_only_the_branch_matched_row(self):
        first = allocation("pivan", "other-branch")
        second = allocation("local-label")
        task = self.task({"repositories": [first, second]})
        path = task / "kanban.json"
        baseline = json.loads(path.read_text())
        args = ("--repo", str(self.repo), "--task", str(task), "--title", "helper")
        result = self.run_helper(*args)
        self.assertEqual(result.returncode, 0, result.stderr)
        metadata = json.loads(path.read_text())
        expected = dict(number=42, url=f"{REPO_URL}/pull/42", state="OPEN", ci="pending", taskLink=str(task.resolve()))
        self.assertEqual(metadata, {**baseline, "repositories": [first, {**second, "pullRequests": [expected]}]})
        metadata["repositories"][1]["pullRequests"][0].update(ci="success", futureField={"kept": True})
        path.write_text(json.dumps(metadata))
        before = path.read_bytes()
        result = self.run_helper(*args)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(path.read_bytes(), before)
        self.assertEqual(self.create_count(), 1)

    def test_matches_repository_name_then_sole_row(self):
        for rows, selected in [([allocation("different", "old"), allocation("eye1/pivan", None)], 1),
                               ([allocation("local-label", "old")], 0)]:
            with self.subTest(rows=rows):
                task = self.task({"repositories": rows})
                result = self.run_helper("--repo", str(self.repo), "--task", str(task),
                                         env={**self.env, "GH_EXISTING": "1"})
                self.assertEqual(result.returncode, 0, result.stderr)
                saved = json.loads((task / "kanban.json").read_text())["repositories"]
                self.assertEqual([len(row["pullRequests"]) for row in saved],
                                 [int(i == selected) for i in range(len(rows))])

    def test_shared_branch_rows_resolve_by_the_pr_url_repository_name(self):
        rows = [allocation("eye1/pivan-workspace"), allocation("eye1/pivan")]
        task = self.task({"repositories": rows})
        result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper")
        self.assertEqual(result.returncode, 0, result.stderr)
        saved = json.loads((task / "kanban.json").read_text())["repositories"]
        self.assertEqual([len(row["pullRequests"]) for row in saved], [0, 1])
        self.assertEqual(saved[1]["pullRequests"][0]["url"], f"{REPO_URL}/pull/42")

    def test_unsafe_match_and_identity_refuse_preserving_pr_and_kanban(self):
        conflicting = allocation()
        conflicting["pullRequests"] = [dict(number=42, url="https://github.com/other/pivan/pull/42",
                                            state="OPEN", ci=None, taskLink=None)]
        self.fake_registrar("should not be called", 7)
        for kind, rows in [("missing", []), ("multiple-exact", [allocation(), allocation()]),
                           ("multiple-fallback", [allocation("other"), allocation("another")]),
                           ("conflicting-identity", [conflicting])]:
            with self.subTest(kind=kind):
                task = self.task({"repositories": rows})
                path = task / "kanban.json"
                before = path.read_bytes()
                result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper")
                self.assertEqual(result.returncode, 3, result.stderr)
                pr = next(json.loads(line) for line in result.stdout.splitlines() if line.startswith("{"))
                self.assertEqual((pr["url"], pr["number"], pr["state"]), (f"{REPO_URL}/pull/42", 42, "OPEN"))
                self.assertEqual(path.read_bytes(), before)
                self.assertFalse((self.root / "registrar-called").exists())
        self.assertEqual(self.create_count(), 1)

    def test_non_kanban_warns_but_ordinary_activity_enrolls_after_pr_metadata(self):
        for existing in ["0", "1"]:
            for kanban in [False, True]:
                task = self.task()
                if not kanban:
                    (task / "kanban.json").unlink()
                result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper",
                                         env={**self.env, "GH_EXISTING": existing})
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(f"{REPO_URL}/pull/42", result.stdout)
                if kanban:
                    receipts = [json.loads(line) for line in result.stdout.splitlines() if line.startswith('{')]
                    self.assertEqual(receipts[-1]['monitoring'], 'protected-branches')
                    self.assertNotIn('remoteCi', json.loads((task / 'kanban.json').read_text()))
                else:
                    self.assertIn('Kanban-only', result.stderr)
                (self.root / "pr-created").unlink(missing_ok=True)

    def test_reported_pr_prints_advisory_checklist_reminder_last(self):
        cases = [("🟡 In progress", " ", ["CHECKLIST", "WARN"]),
                 ("🟡 In progress", "x", ["CHECKLIST"]),
                 ("🟡 Not started", " ", [])]
        for status, box, expected in cases:
            for existing in ["0", "1"]:
                with self.subTest(status=status, box=box, existing=existing):
                    task = self.task(status=status, items=((box, "Ship it"),))
                    checklist = task / "checklist.md"
                    before = checklist.read_bytes()
                    result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper",
                                             env={**self.env, "GH_EXISTING": existing})
                    self.assertEqual(result.returncode, 0, result.stderr)
                    receipts = [json.loads(line) for line in result.stdout.splitlines() if line.startswith('{')]
                    self.assertEqual(receipts[-1]['monitoring'], 'protected-branches')
                    lines = result.stdout.splitlines()
                    advisory = [line for line in lines if line.startswith(("CHECKLIST:", "WARN:"))]
                    self.assertEqual(advisory, lines[len(lines) - len(advisory):])
                    self.assertEqual([line.split(":", 1)[0] for line in advisory], expected)
                    if advisory:
                        count = advisory[0].split(":", 1)[1].split()[0]
                        self.assertEqual(tuple(map(int, count.split("/"))), (int(box == "x"), 1))
                    self.assertEqual(checklist.read_bytes(), before)
                    (self.root / "pr-created").unlink(missing_ok=True)
        dry = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper", "--dry-run")
        self.assertEqual(dry.returncode, 0, dry.stderr)
        self.assertNotIn("CHECKLIST:", dry.stdout)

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
        for raw in bad:
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                outcomes.registration_result(json.loads(raw), self.pr(), task, self.repo)
        for output, status in [(bad[0], 0)] + failures:
            with self.subTest(output=output, status=status):
                self.fake_registrar(output, status)
                result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper")
                self.assertNotEqual(result.returncode, 0)
                receipt = next(json.loads(line) for line in result.stdout.splitlines() if line.startswith('{'))
                self.assertEqual(receipt['url'], f'{REPO_URL}/pull/42')
                saved = json.loads((task / "kanban.json").read_text())["repositories"][0]["pullRequests"]
                self.assertEqual(saved[0]["ci"], "pending")
        self.assertEqual(self.create_count(), 1)

    def test_explicit_gate_failure_keeps_durable_monitoring_and_pr_record(self):
        task = self.task({"stopConditions": ["hosted-ci"]})
        result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper")
        self.assertEqual(result.returncode, 1, result.stdout)
        board = json.loads((task / "kanban.json").read_text())
        pr = board["repositories"][0]["pullRequests"][0]
        state = json.loads((self.workspace / ".git/pivan-branch-health/state.json").read_text())
        association, = state["tasks"].values()
        self.assertEqual((pr["url"], pr["ci"]), (f"{REPO_URL}/pull/42", "pending"))
        self.assertEqual((association["taskPath"], association["prUrl"]), (str(task.resolve()), pr["url"]))
        self.assertIsNone(board.get("remoteCi"))
        self.assertEqual([call["args"][1] for call in self.pr_calls()], ["list", "create", "view"])

    def test_singleton_skip_list_and_explicit_hosted_gate(self):
        task = self.task()
        skip = dict(changed=False, kanban=str(task / "kanban.json"), repository="eye1/pivan", skipped=True, reason=REASON)
        self.fake_registrar(json.dumps([skip]))
        result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper")
        self.assertEqual(result.returncode, 0, result.stderr)
        for metadata in [{"stopConditions": ["hosted-ci"]},
                         {"guardrails": [dict(label="hosted ci gate", status="not-started", checked=False,
                                              command=None, evidence=None, group=None, reason=None)]}]:
            self.task(metadata)
            result = self.run_helper("--repo", str(self.repo), "--task", str(task))
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("explicit hosted-CI gate", result.stderr)

    def test_real_durable_enrollment_and_receipt_survive_workflow_file_removal(self):
        task = self.task({"handoffNextAction": "continue", "handoffEvidence": "fixture"})
        workflow = self.repo / ".github" / "workflows" / "ci.yaml"
        workflow.parent.mkdir(parents=True)
        workflow.write_text("name: CI\non: push\n")
        env = {**self.env, "GH_EXISTING": "1", "GH_PR_STATE": "MERGED"}
        original = json.loads((task / 'kanban.json').read_text())
        original["repositories"][0]["pullRequests"] = [dict(number=43, url=f"{REPO_URL}/pull/43",
                                                              state="OPEN", ci="pending", taskLink=str(task.resolve()))]
        keys = None
        for _ in range(2):
            result = self.run_helper("--repo", str(self.repo), "--task", str(task), "--title", "helper", env=env)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads((task / 'kanban.json').read_text()), original)
            state = json.loads((self.workspace / '.git/pivan-branch-health/state.json').read_text())
            self.assertEqual(list(state['repositories']), ['eye1/pivan'])
            contexts = list(state['tasks'].values())
            self.assertEqual(len(contexts), 1)
            self.assertEqual(contexts[0]['pr'], 43)
            self.assertIsNone(contexts[0]['result'])
            if keys is not None: self.assertEqual(list(state['tasks']), keys)
            keys = list(state['tasks'])
            workflow.unlink(missing_ok=True)
        success = dict(schemaVersion=1, monitoring='protected-branches', repository='eye1/pivan',
                       associationId=keys[0], generation=state['generation'], changed=False,
                       kanban=str(task / 'kanban.json'))
        self.fake_registrar(json.dumps([success]))
        result = self.run_helper("--repo", str(self.repo), "--task", str(task), env=env)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_legacy_receipt_still_requires_authoritative_pr_identity(self):
        task = self.task()
        request = records.build_request(kanban_path=task / 'kanban.json', owner='eye1', name='pivan',
            repo_label='pivan', kind='feature', workflow={'name':'CI','path':'.github/workflows/ci.yaml','id':None},
            required_checks=[], target_branch='task/quoted-path', target_ref='refs/heads/task/quoted-path',
            required_sha='a' * 40, pull_request={'number':43,'url':f'{REPO_URL}/pull/43'},
            registered_at='2026-09-21T09:00:00Z', state='pending')
        metadata = json.loads((task / 'kanban.json').read_text())
        metadata['remoteCi'] = {'activeRequests':[request], 'runHistory':[]}
        (task / 'kanban.json').write_text(json.dumps(metadata))
        requests = metadata['remoteCi']['activeRequests']
        success = dict(changed=False, kanban=str(task / 'kanban.json'), requestId=request['requestId'])
        env = {**self.env, 'GH_EXISTING':'1', 'GH_PR_STATE':'MERGED'}
        self.fake_registrar(json.dumps([success]))
        authoritative = {**self.pr(), 'number':43, 'url':f'{REPO_URL}/pull/43', 'headRefOid':'a' * 40}
        self.assertIsNone(outcomes.registration_result([success], authoritative, task, self.repo))
        (self.root / "pr-created").write_text('43')
        original = dict(requests[0])
        for field, wrong in [("requiredSha", "wrong"), ("kind", "base"), ("targetBranch", "other"),
                             ("pullRequest", {"number": 42, "url": f"{REPO_URL}/pull/42"}),
                             ("repository", {"owner": "other", "name": "repo"}), ("workflow", {})]:
            requests[0] = {**original, field: wrong}
            (task / "kanban.json").write_text(json.dumps(metadata))
            with self.subTest(field=field), self.assertRaises(ValueError):
                outcomes.registration_result([success], authoritative, task, self.repo)
            if field == "requiredSha":
                result = self.run_helper("--repo", str(self.repo), "--task", str(task), env=env)
                self.assertEqual(result.returncode, 1, result.stderr)
                pr = next(json.loads(line) for line in result.stdout.splitlines() if line.startswith("{"))
                self.assertEqual((pr["number"], pr["headRefOid"]), (43, authoritative["headRefOid"]))
                self.assertEqual(json.loads((task / "kanban.json").read_text())["remoteCi"], metadata["remoteCi"])
        requests[0] = original
        (task / "kanban.json").write_text(json.dumps(metadata))
        skip = dict(changed=False, kanban=str(task / "kanban.json"), repository="eye1/pivan", skipped=True, reason=REASON)
        self.fake_registrar(json.dumps(skip))
        result = self.run_helper("--repo", str(self.repo), "--task", str(task))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("enrollment/workflow contract", result.stderr)

    def test_operator_wording(self):
        target = ("--repo", str(self.repo))
        not_repo = self.root / "not repo"
        not_repo.mkdir()
        note = self.root / "task.txt"
        note.write_text("not kanban")
        cases = (
            (("--view-only",), "--repo is required"),
            (("--repo", str(not_repo), "--view-only"), "not a git repository"),
            ((*target, "--base", "task/quoted-path"), "head branch and base branch"),
            ((*target, "--base", "missing"), "base branch was not found"),
            ((*target, "--head", "missing"), "head branch was not found"),
            ((*target, "--head", "bad branch"), "invalid head branch"),
            ((*target, "--body-file", "missing body.md"), "body file not found"),
            ((*target, "--task", str(self.root / "missing task")), "task path does not exist"),
            ((*target, "--task", str(note)), "task path must be a directory or kanban.json"),
        )
        for args, action in cases:
            with self.subTest(action=action):
                result = self.run_helper(*args, cwd=self.root)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(action, result.stderr)
                self.assertEqual(self.calls(), [])
        result = self.run_helper(*target)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("--title is required", result.stderr)
        self.assertEqual([call["args"][1] for call in self.pr_calls()], ["list"])
        self.log.unlink()

        task = self.task({"repositories": []})
        partial = self.run_helper(*target, "--task", str(task), "--title", "helper")
        self.assertEqual(partial.returncode, 3, partial.stderr)
        for action in ("no recorded repository allocation", "pivan-harness kanban-pr-record",
                       f"--pr-url {REPO_URL}/pull/42 --pr-state OPEN", "kanban-pr-record corrects metadata only",
                       "did not reach monitoring registration"):
            self.assertIn(action, partial.stderr)
        self.assertNotIn("kanban-transition", partial.stderr)
        self.log.unlink()

        (self.repo / "later.txt").write_text("not pushed\n")
        self.git("add", "later.txt")
        self.git("commit", "-m", "local only")
        publish = (*target, "--title", "T", "--body", "b")
        for branch, action in ((None, "push your branch first"), ("task/never-pushed", "is not on origin")):
            with self.subTest(action=action):
                if branch is not None:
                    self.git("switch", "-c", branch)
                result = self.run_helper(*publish)
                self.assertEqual(result.returncode, 1)
                self.assertIn(action, result.stderr)
                self.assertEqual(self.pr_calls(), [])

    def test_operator_wording_for_pr_outcomes(self):
        target = ("--repo", str(self.repo))
        absent = self.run_helper(*target, "--view-only")
        self.assertNotEqual(absent.returncode, 0)
        self.assertIn("no existing PR found", absent.stderr)
        self.log.unlink(missing_ok=True)
        uncertain = self.run_helper(*target, "--task", str(self.task()), "--title", "helper",
                                    env={**self.env, "GH_CREATE_ERROR": "1"})
        self.assertEqual(uncertain.returncode, 1)
        self.assertIn("recording and monitoring registration were not reached", uncertain.stderr)
        (self.root / "pr-created").unlink(missing_ok=True)
        self.fake_registrar("not JSON", 0)
        failed = self.run_helper(*target, "--task", str(self.task()), "--title", "helper")
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn("PR exists", failed.stderr)
        self.assertIn("could not verify the feature remote-CI registration receipt", failed.stderr)

    def task_with_checklist(self, text):
        task = self.task()
        write_raw(task / "checklist.md", text)
        return task

    def created_body(self, *args):
        self.log.unlink(missing_ok=True)
        (self.root / "created-body").unlink(missing_ok=True)
        (self.root / "pr-created").unlink(missing_ok=True)
        result = self.run_helper("--repo", str(self.repo), "--title", "T0961 brief", *args)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.create_count(), 1)
        return (self.root / "created-body").read_text()

    def test_new_pr_body_starts_with_goal_for_inline_file_and_default_bodies(self):
        task = self.task(goal=BRIEF)
        self.assertEqual(self.created_body("--task", str(task), "--body", "What changed\n\nWorker body."),
                         f"{BRIEF}\n\nWhat changed\n\nWorker body.\n\n{REFERENCE}\n")
        worker = self.root / "worker body.md"
        worker.write_text(f"## What changed\n- one\n\n{REFERENCE}\n")
        self.assertEqual(self.created_body("--task", str(task / "kanban.json"), "--body-file", str(worker)),
                         f"{BRIEF}\n\n## What changed\n- one\n\n{REFERENCE}\n")
        self.assertEqual(worker.read_text(), f"## What changed\n- one\n\n{REFERENCE}\n")
        self.assertEqual(self.created_body("--task", str(task)), f"{BRIEF}\n\nPivan task PR\n\n{REFERENCE}\n")

    def test_goal_links_reduce_to_labels_and_lines_collapse(self):
        goal = "Operators see the [task brief](plan.md)\non top of each new PR."
        task = self.task(goal=goal)
        self.assertEqual(self.created_body("--task", str(task), "--body", "Body"),
                         f"{BRIEF}\n\nBody\n\n{REFERENCE}\n")

    def test_reference_is_independent_of_brief_availability(self):
        self.assertEqual(self.created_body("--body", "Plain body"), "Plain body")
        cases = {
            "no goal section": "## Status: 🟡 In progress\n**Task creation state:** finalized\n\n## Phases\n\n- [ ] Step.\n",
            "empty goal": checklist_text(""),
            "creation not finalized": checklist_text(STUB_GOAL, state="creating"),
        }
        for name, text in cases.items():
            with self.subTest(name):
                task = self.task_with_checklist(text)
                self.assertEqual(self.created_body("--task", str(task), "--body", "Plain body"),
                                 f"Plain body\n\n{REFERENCE}\n")

    def test_existing_brief_is_not_added_twice(self):
        task = self.task(goal=BRIEF)
        body = f"{BRIEF}\n\nWorker body."
        self.assertEqual(self.created_body("--task", str(task), "--body", body), f"{body}\n\n{REFERENCE}\n")

    def test_conflicting_reference_warns_in_preview_and_creation_without_replacement(self):
        task = self.task(goal=BRIEF)
        body = "Body.\n\nTask: T2222 — different-task\n"
        args = ("--repo", str(self.repo), "--title", "Reference test", "--task", str(task), "--body", body)
        preview = self.run_helper(*args, "--dry-run")
        self.assertEqual(preview.returncode, 0, preview.stderr)
        self.assertIn(f"expected {REFERENCE}", preview.stderr)
        self.assertEqual(self.calls(), [])
        result = self.run_helper(*args)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"expected {REFERENCE}", result.stderr)
        self.assertEqual((self.root / "created-body").read_text(), f"{BRIEF}\n\n{body}")

    def test_dry_run_states_brief_without_github_calls(self):
        task = self.task(goal=BRIEF)
        result = self.run_helper("--repo", str(self.repo), "--title", "T0961 brief", "--task", str(task),
                                 "--body", "Body", "--dry-run")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(BRIEF, result.stdout)
        self.assertIn(REFERENCE, result.stdout)
        self.assertEqual(self.calls(), [])

    def test_reused_open_pr_is_neither_recreated_nor_edited(self):
        self.task(goal=BRIEF)
        result = self.run_helper("--repo", str(self.repo), "--title", "T0961 brief", "--body", "Body",
                                 env={**self.env, "GH_EXISTING": "1"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.create_count(), 0)
        self.assertFalse(any(call["args"][:2] == ["pr", "edit"] for call in self.calls()))


if __name__ == "__main__":
    unittest.main()
