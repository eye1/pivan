"""Integration tests for scripts/agent/rh-create-task-stub.py."""

import importlib.util
import json
import os
import shutil
import shlex
import subprocess
import sys
import tempfile
import textwrap
import time
import unittest
import pytest
from unittest import mock
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SCRIPT_NAMES = [
    "rh-create-task-stub.py",
    "rh-reserve-task-id.py",
    "task_ids.py",
    "checklist_progress.py",
    "checklist_dependencies.py",
    "rh-checklist.py",
    "rh-sync-progress.py",
    "pr_delivery_feedback.py",
]


def run(args, cwd=None, check=False, env=None):
    return subprocess.run(args, cwd=cwd, text=True, capture_output=True, check=check, env=env)


def create_stub(ws: Path, *, env=None, epic="E9999-test-epic", status=None):
    return run(
        [sys.executable, "scripts/agent/rh-create-task-stub.py", f"epics/{epic}",
         "new-task", "--title", "New Task", "--json"] +
        ([] if status is None else ["--status", status]),
        cwd=ws, env=env,
    )


def git(cwd: Path, *args: str, check: bool = True):
    return run(["git", *args], cwd=cwd, check=check)


def write_workspace_skeleton(ws: Path, epic_slug="E9999-test-epic") -> None:
    scripts = ws / "scripts" / "agent"
    scripts.mkdir(parents=True)
    for name in SCRIPT_NAMES:
        shutil.copy2(HARNESS_ROOT / "runtime" / "agent" / name, scripts / name)

    epic = ws / "epics" / epic_slug
    epic.mkdir(parents=True)
    (epic / "INDEX.md").write_text(
        "← [README](../../README.md)\n\n"
        f"# {epic_slug} — Task Index\n\n"
        "| # | Slug | Progress | Status |\n"
        "|---|---|---|---|\n"
    )
    (epic / "epic.md").write_text(f"# {epic_slug}\n\n**Status:** 🟡 In progress\n")
    (ws / "README.md").write_text(
        "# Pivan\n\n"
        "## Ongoing\n\n"
        "| Epic | Tasks |\n"
        "|---|---|\n"
        f"| [{epic_slug}](epics/{epic_slug}/INDEX.md) | 0 done |\n"
    )


def init_repo_with_remote(tmp: Path, epic_slug="E9999-test-epic") -> tuple[Path, Path]:
    remote = tmp / "remote.git"
    git(tmp, "init", "--bare", str(remote))
    # Keep receive-pack housekeeping inside the disposable fixture's lifetime:
    # detached maintenance can recreate objects/pack during strict temp cleanup.
    git(remote, "config", "receive.autogc", "false")
    ws = tmp / "ws"
    ws.mkdir()
    write_workspace_skeleton(ws, epic_slug)
    git(ws, "init", "-b", "main")
    # Commit/fetch housekeeping must finish before trace/temp fixtures are removed.
    # Keep real maintenance enabled, but never detach it beyond fixture ownership.
    git(ws, "config", "gc.autoDetach", "false")
    git(ws, "config", "maintenance.autoDetach", "false")
    git(ws, "config", "user.email", "test@example.com")
    git(ws, "config", "user.name", "Test User")
    git(ws, "add", ".")
    git(ws, "commit", "-m", "initial")
    git(ws, "remote", "add", "origin", str(remote))
    git(ws, "push", "-u", "origin", "main")
    run(["git", "--git-dir", str(remote), "symbolic-ref", "HEAD", "refs/heads/main"], check=True)
    return ws, remote


def create_remote_task_one_script(remote: Path, marker: Path, task_id: str = "T0001") -> str:
    other = marker.parent / "other"
    task_dir = f"{task_id}-other-task"
    return textwrap.dedent(
        f"""\
        #!/bin/sh
        set -eu
        # This hook simulates a different publisher/workspace, not the GUI origin.
        unset PIVAN_WORKSPACE_ROOT PIVAN_TASK_CREATED_CHANNEL
        if [ ! -f {marker} ]; then
          touch {marker}
          git clone --branch main {remote} {other} >/dev/null 2>&1
          cd {other}
          git config user.email test@example.com
          git config user.name 'Other User'
          mkdir -p epics/E9999-test-epic/{task_dir}/v1
          cat > epics/E9999-test-epic/{task_dir}/plan.md <<'EOF'
        ← [checklist](checklist.md)

        # Plan — Other Task (v1)

        ## Goal

        Existing remote task.
        EOF
          cat > epics/E9999-test-epic/{task_dir}/checklist.md <<'EOF'
        # Task {task_id} — Other Task
        ← [E9999-test-epic](../INDEX.md)
        → [plan](plan.md) · [trace](trace.md)

        ## Status: 🟡 Not started
        **Epic:** E9999-test-epic
        **Progress:** ░░░░░░░░░░  0%

        ## 👉 What's left

        1. Expand this existing remote task.

        ## Goal

        Existing remote task.

        ## Notes

        Created by test hook.
        EOF
          cat > epics/E9999-test-epic/{task_dir}/trace.md <<'EOF'
        ← [checklist](checklist.md)

        # Trace — Other Task (v1)
        EOF
          python3 scripts/agent/rh-sync-progress.py E9999-test-epic {task_id} >/dev/null
          git add README.md epics/E9999-test-epic
          git commit -m 'task-stub({task_id}): create other-task' >/dev/null
          git push origin main >/dev/null
          exit 1
        fi
        exit 0
        """
    )


def load_stub_module():
    spec = importlib.util.spec_from_file_location(
        "task_stub_retry_test", HARNESS_ROOT / "runtime/agent/rh-create-task-stub.py"
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


class FakeClock:
    def __init__(self):
        self.now = 0.0
        self.delays = []

    def monotonic(self):
        return self.now

    def sleep(self, delay):
        self.delays.append(delay)
        self.now += delay


class TestIndexLockRecovery(unittest.TestCase):
    def setUp(self):
        self.stub = load_stub_module()
        self.clock = FakeClock()
        self.recovery = self.stub.IndexLockRecovery(clock=self.clock.monotonic, sleep=self.clock.sleep)
        self.lock = self.stub.CommandResult(
            ["git", "add", "--", "task"], 128, "",
            "fatal: Unable to create '/workspace with spaces/.git/index.lock': File exists\n\n"
            "Another git process seems to be running in this repository.\n",
        )
        self.ok = self.stub.CommandResult(self.lock.args, 0, "", "")

    def test_narrow_diagnostic_classifier(self):
        for path in ("/repo/.git/index.lock", "/repo with spaces/.git/worktrees/task/index.lock", "C:/repo/.git/index.lock"):
            for suffix in ("\n", ".\n", "\r\n", ""):
                with self.subTest(path=path, suffix=suffix):
                    result = self.stub.CommandResult([], 128, "", f"fatal: Unable to create '{path}': File exists{suffix}")
                    self.assertTrue(self.stub.is_index_lock_contention(result))
        rejected = [
            (0, "", self.lock.stderr), (1, "", self.lock.stderr),
            (128, self.lock.stderr, ""),
            (128, "", "hook failed: " + self.lock.stderr),
            (128, "", self.lock.stderr.replace("File exists", "Permission denied")),
            (128, "", self.lock.stderr.replace("index.lock", "config.lock")),
            (128, "", self.lock.stderr.replace("index.lock", "refs/heads/main.lock")),
            (128, "", self.lock.stderr.replace("index.lock", "publication.lock")),
            (128, "", "error: index.lock exists"),
            (128, "", self.lock.stderr.replace("File exists\n", "File exists but failed\n")),
            (128, "", "fatal: unable to access origin: network failure"),
        ]
        for code, stdout, stderr in rejected:
            with self.subTest(code=code, stderr=stderr):
                self.assertFalse(self.stub.is_index_lock_contention(self.stub.CommandResult([], code, stdout, stderr)))

    def test_transient_failure_retries_only_staging_without_initial_delay(self):
        with mock.patch.object(self.stub, "run", side_effect=[self.lock, self.lock, self.ok]) as command:
            self.recovery.stage(["task", "README.md"])
        self.assertEqual(command.call_count, 3)
        self.assertEqual(self.clock.delays, [0.1, 0.2])
        self.assertAlmostEqual(self.recovery.remaining, 9.7)
        for call in command.call_args_list:
            self.assertEqual(call.args[0], ["git", "add", "--", "task", "README.md"])
            self.assertFalse(call.kwargs["check"])
            self.assertEqual(call.kwargs["env"]["LC_ALL"], "C")

    def test_persistent_failure_clamps_budget_and_does_not_retry_at_deadline(self):
        starts = []
        def failure(*args, **kwargs):
            starts.append(self.clock.now)
            return self.lock
        with mock.patch.object(self.stub, "run", side_effect=failure):
            with self.assertRaisesRegex(self.stub.StubError, "exhausted.*10s invocation budget") as caught:
                self.recovery.stage(["task"])
        self.assertEqual(self.clock.now, 10.0)
        self.assertTrue(all(start < 10 for start in starts))
        self.assertLessEqual(max(self.clock.delays), 1)
        self.assertAlmostEqual(self.clock.delays[-1], 0.5)
        self.assertEqual(self.recovery.remaining, 0)
        self.assertIn("index.lock", str(caught.exception))
        self.assertIn("git add -- task", str(caught.exception))
        self.assertIn("owning Git operation", str(caught.exception))

    def test_shared_budget_excludes_ordinary_commands_but_counts_retry_duration(self):
        def slow_success(*args, **kwargs):
            self.clock.now += 7
            return self.ok
        with mock.patch.object(self.stub, "run", side_effect=[self.lock, self.ok]):
            self.recovery.stage(["first"])
        with mock.patch.object(self.stub, "run", side_effect=slow_success):
            self.recovery.stage(["ordinary"])
        self.assertAlmostEqual(self.recovery.remaining, 9.9)
        with mock.patch.object(self.stub, "run", side_effect=[self.lock, self.ok]):
            self.recovery.stage(["second"])
        self.assertAlmostEqual(self.recovery.remaining, 9.8)
        calls = 0
        def slow_retry(*args, **kwargs):
            nonlocal calls
            calls += 1
            if calls == 2:
                self.clock.now += 20  # no new global Git timeout
            return self.lock
        with mock.patch.object(self.stub, "run", side_effect=slow_retry):
            with self.assertRaisesRegex(self.stub.StubError, "exhausted"):
                self.recovery.stage(["third"])
        self.assertEqual(calls, 2)
        self.assertEqual(self.recovery.remaining, 0)
        with mock.patch.object(self.stub, "run", return_value=self.lock) as command:
            with self.assertRaisesRegex(self.stub.StubError, "exhausted"):
                self.recovery.stage(["fourth"])
            self.assertEqual(command.call_count, 1)

    def test_oversleep_never_replays_and_interrupt_propagates(self):
        def oversleep(delay):
            self.clock.now += 11
        self.recovery.sleep = oversleep
        with mock.patch.object(self.stub, "run", return_value=self.lock) as command:
            with self.assertRaisesRegex(self.stub.StubError, "exhausted"):
                self.recovery.stage(["task"])
            self.assertEqual(command.call_count, 1)
        self.recovery = self.stub.IndexLockRecovery(clock=self.clock.monotonic, sleep=mock.Mock(side_effect=KeyboardInterrupt))
        with mock.patch.object(self.stub, "run", return_value=self.lock) as command:
            with self.assertRaises(KeyboardInterrupt):
                self.recovery.stage(["task"])
            self.assertEqual(command.call_count, 1)

    def test_success_and_non_lock_failure_do_not_wait(self):
        for result in (self.ok, self.stub.CommandResult([], 128, "", "fatal: permission denied")):
            with self.subTest(result=result), mock.patch.object(self.stub, "run", return_value=result) as command:
                if result.returncode:
                    with self.assertRaisesRegex(self.stub.StubError, "command failed.*128"):
                        self.recovery.stage(["task"])
                else:
                    self.recovery.stage(["task"])
                self.assertEqual(command.call_count, 1)
                self.assertEqual(self.clock.delays, [])

    def test_generic_checked_and_unchecked_commands_still_execute_once(self):
        with mock.patch.object(self.stub.subprocess, "run", return_value=self.lock) as command:
            self.assertEqual(self.stub.run(["git", "commit"], check=False).returncode, 128)
            self.assertEqual(command.call_count, 1)
            with self.assertRaisesRegex(self.stub.StubError, "command failed"):
                self.stub.run(["git", "commit"])
            self.assertEqual(command.call_count, 2)

    def test_publication_diagnostic_preserves_original_push_output_and_retained_identity(self):
        for stream in ("stdout", "stderr"):
            with self.subTest(stream=stream):
                push = self.stub.CommandResult(["git", "push", "origin", "HEAD:main"], 1,
                                               "original push error" if stream == "stdout" else "",
                                               "original push error" if stream == "stderr" else "")
                failed = self.stub.PushFailed(base_sha="base", reservation={"task_dir": "/retained/task"},
                                             commit_sha="retained-commit", push=push)
                with mock.patch.object(self.stub, "ensure_on_main"), \
                     mock.patch.object(self.stub, "creator_name_from_git_config", return_value="Test"), \
                     mock.patch.object(self.stub, "publish_once", side_effect=failed), \
                     mock.patch.object(self.stub, "fresh_remote_publication", side_effect=self.stub.StubError("fetch unavailable")):
                    with self.assertRaisesRegex(self.stub.StubError, "original push error") as caught:
                        self.stub.publish_with_retries(Path("epic"), "slug", "Title", 1)
                for evidence in ("git push origin HEAD:main", "/retained/task", "retained-commit", "remote=unknown",
                                 "fetch unavailable", "no new reservation", "inspect before another invocation"):
                    self.assertIn(evidence, str(caught.exception))

    def test_remote_publication_attempts_share_one_recovery_object(self):
        seen = []
        reservation = {"task_id": "T0001"}
        def publish(*args, **kwargs):
            self.assertEqual(kwargs["status"], "not-started")
            recovery = args[-1]
            seen.append(recovery)
            if len(seen) == 1:
                recovery.remaining = 0.5
                raise self.stub.PushFailed(base_sha="old", reservation=reservation, commit_sha="commit", push=self.lock)
            self.assertEqual(recovery.remaining, 0.5)
            return {"task_id": "T0002", "commit": "published"}
        with mock.patch.object(self.stub, "ensure_on_main"), \
             mock.patch.object(self.stub, "creator_name_from_git_config", return_value="Test"), \
             mock.patch.object(self.stub, "publish_once", side_effect=publish), \
             mock.patch.object(self.stub, "run", return_value=self.stub.CommandResult([], 0, "new", "")), \
             mock.patch.object(self.stub, "fresh_remote_publication", return_value=("new", False)), \
             mock.patch.object(self.stub, "reset_unpublished"), \
             mock.patch.object(self.stub, "notify_task_created") as notify:
            result = self.stub.publish_with_retries(Path("epic"), "slug", "Title", 2)
        self.assertIs(seen[0], seen[1])
        self.assertEqual(len(result["attempts"]), 2)
        notify.assert_called_once()


def contention_environment(root: Path, ws: Path, mode: str) -> dict[str, str]:
    """Hold an actual fixture-owned Git lock on the first staging attempt."""
    wrapper_dir = root / "bin"
    wrapper_dir.mkdir()
    wrapper = wrapper_dir / "git"
    wrapper.write_text(
        '#!/bin/sh\n'
        'if [ "$1" = add ]; then\n'
        '  printf "add\\n" >> "$LOCK_TEST_ROOT/add-attempts"\n'
        '  if [ ! -f "$LOCK_TEST_ROOT/lock-created" ]; then\n'
        '    (set -C; printf "fixture-owned\\n" > .git/index.lock) || exit 99\n'
        '    touch "$LOCK_TEST_ROOT/lock-created"\n'
        '  elif [ "$LOCK_TEST_MODE" != persistent ]; then\n'
        '    rm -f .git/index.lock\n'
        '    if [ "$LOCK_TEST_MODE" = concurrent ]; then\n'
        '      "$REAL_GIT" add -- unrelated-staged.txt || exit $?\n'
        '    fi\n'
        '  fi\n'
        'fi\n'
        'exec "$REAL_GIT" "$@"\n'
    )
    wrapper.chmod(0o755)
    channel = root / "channel"
    channel.mkdir()
    (channel / "context.json").write_text(json.dumps({
        "schemaVersion": 1, "origin": "lock-test", "workspaceRoot": str(ws.resolve()),
    }))
    return {**os.environ, "PATH": str(wrapper_dir) + os.pathsep + os.environ["PATH"],
            "REAL_GIT": shutil.which("git"), "LOCK_TEST_ROOT": str(root), "LOCK_TEST_MODE": mode,
            "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}


# These are the only commands that can inject races in task_publication_race.py.
# Everything else remains real Git, without an unrelated Python startup.
PUBLICATION_RACE_COMMANDS = ("push", "fetch", "merge-base", "reset", "merge")


def publication_race_environment(root: Path, ws: Path, mode: str = "tip", *, source_cli: bool = False) -> dict[str, str]:
    """Publish the real attempted object, then deterministically lose the push result."""
    wrapper_dir = root / "bin"
    wrapper_dir.mkdir()
    wrapper = wrapper_dir / "git"
    # Reservation locks are normal workspace scratch, not deliverables.
    with (ws / ".git/info/exclude").open("a") as exclude:
        exclude.write("\n/tmp/\n")
    fixture = HARNESS_ROOT / "tests/fixtures/task_publication_race.py"
    wrapper.write_text(
        '#!/bin/sh\n'
        f'case "$1" in {"|".join(PUBLICATION_RACE_COMMANDS)}) ;;\n'
        '  *) exec "$REAL_GIT" "$@" ;;\n'
        'esac\n'
        f'exec {shlex.quote(sys.executable)} {shlex.quote(str(fixture))} "$@"\n'
    )
    wrapper.chmod(0o755)
    channel = root / "channel"
    channel.mkdir()
    (channel / "context.json").write_text(json.dumps({
        "schemaVersion": 1, "origin": "publication-race", "workspaceRoot": str(ws.resolve()),
    }))
    # Own this policy for every child (including the other publisher), rather than
    # inheriting local CI's suppression and accidentally staging caches on Linux.
    env = {**os.environ, "PATH": str(wrapper_dir) + os.pathsep + os.environ["PATH"],
           "PYTHONDONTWRITEBYTECODE": "1",
           "REAL_GIT": shutil.which("git"), "RACE_ROOT": str(root), "RACE_MODE": mode,
           "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
    if source_cli:
        # The supported CLI owns managed Git PATH selection. Intercept only fixture
        # workspace Git subprocesses, as in the existing commit-recovery CLI smoke.
        injection = root / "injection"
        injection.mkdir()
        (injection / "sitecustomize.py").write_text(
            f"RACE_COMMANDS = {PUBLICATION_RACE_COMMANDS!r}\n" + textwrap.dedent('''\
            import os
            from pathlib import Path
            import subprocess
            import sys
            original_run = subprocess.run
            def run(args, *positional, **kwargs):
                if (isinstance(args, list) and len(args) > 1 and args[0] == "git"
                        and args[1] in RACE_COMMANDS
                        and os.environ["RACE_MODE"] != "ordinary"
                        and Path(kwargs.get("cwd", ".")).resolve() == (Path(os.environ["RACE_ROOT"]) / "ws").resolve()):
                    args = [sys.executable, os.environ["RACE_FIXTURE"], *args[1:]]
                return original_run(args, *positional, **kwargs)
            subprocess.run = run
            '''))
        env.update({"PYTHONPATH": str(injection), "RACE_FIXTURE": str(fixture)})
    return env


def handoff_requests(channel):
    return [p for p in channel.glob("ready-*.json") if p.name != "ready-capability.json"]


@pytest.mark.parametrize("mode,refusal", [
    ("tip", None), ("descendant", None), ("tip", "no-receipt"),
    ("tip", "disabled"), ("tip", "unavailable"),
])
def test_supported_cli_recovered_publication_handoff(tmp_path, mode, refusal):
    """Real Git recovery + real public helper; fixture outcome is NOT native startup proof."""
    ws, remote = init_repo_with_remote(tmp_path)
    (ws / "AGENTS.md").write_text("# Isolated CLI fixture\n")
    git(ws, "add", "AGENTS.md")
    git(ws, "commit", "-m", "fixture workspace marker")
    git(ws, "push", "origin", "main")
    env = publication_race_environment(tmp_path, ws, mode, source_cli=True)
    cli = [sys.executable, str(HARNESS_ROOT / "cli.py"), "--workspace", str(ws)]
    published = run([*cli, "create-task-stub", "epics/E9999-test-epic", "new-task",
                     "--title", "New Task", "--json", "--max-retries", "1"], cwd=ws, env=env)
    assert published.returncode == 0, published.stderr
    publication = json.loads(published.stdout)
    original = (tmp_path / "attempted").read_text().strip()
    assert publication["commit"] == original
    assert publication["attempts"][0]["result"] == "already-published"
    task = ws / publication["task_dir"]
    assert publication["task_id"] == "T0001"
    channel = tmp_path / "channel"
    receipts = list(channel.glob("receipt-*.json"))
    assert len(receipts) == 1
    receipt_bytes = receipts[0].read_bytes()
    assert json.loads(receipt_bytes)["eventId"] == original
    assert (channel / "sequence").read_text() == "1"
    checklist = task / "checklist.md"
    checklist.write_text(checklist.read_text().replace("**Task creation state:** creating", "**Task creation state:** finalized"))
    capability = channel / "ready-capability.json"
    capability.write_text(json.dumps({"taskReady": 1, "enabled": refusal != "disabled"}))
    if refusal == "no-receipt":
        receipts[0].unlink()  # Model an externally retained ticket, not authority adoption.
    elif refusal == "unavailable":
        capability.unlink()
    outcome = {"status": "started", "message": "fixture transport acknowledgment only"}
    if refusal is None:
        (channel / f"outcome-{original}.json").write_text(json.dumps(outcome))
    local_head = git(ws, "rev-parse", "HEAD").stdout
    remote_head = git(remote, "rev-parse", "main").stdout
    before = {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()}
    channel_before = {p.name: p.read_bytes() for p in channel.iterdir() if p.is_file()}
    result = run([*cli, "task-start", str(task)], cwd=ws, env=env)
    payload = json.loads(result.stdout)
    assert result.stderr == ""
    if refusal:
        assert result.returncode == 1
        assert payload["reason"] == {"no-receipt": "publication-missing", "disabled": "autostart-disabled", "unavailable": "capability-unavailable"}[refusal]
        assert {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()} == before
        assert {p.name: p.read_bytes() for p in channel.iterdir() if p.is_file()} == channel_before
        assert not handoff_requests(channel)
    else:
        assert result.returncode == 0 and payload == outcome
        requests = handoff_requests(channel)
        assert len(requests) == 1
        request = requests[0]
        assert json.loads(request.read_text())["publicationId"] == original
        request_identity = (request.stat().st_ino, request.read_bytes())
        # Once handed off, a lock/editorial changes must not trigger creator writes.
        (task / ".lock").touch()
        checklist.write_text("already handed off\n")
        replay_before = {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()}
        replay = run([*cli, "task-start", str(task)], cwd=ws, env=env)
        assert replay.returncode == 0 and json.loads(replay.stdout) == outcome
        assert (request.stat().st_ino, request.read_bytes()) == request_identity
        assert {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()} == replay_before
        assert receipts[0].read_bytes() == receipt_bytes
        assert (channel / "sequence").read_text() == "1"
    assert git(ws, "rev-parse", "HEAD").stdout == local_head
    assert git(remote, "rev-parse", "main").stdout == remote_head
    assert len(list((task.parent).glob("T*-new-task"))) == 1
    (tmp_path / "smoke-result.json").write_text(json.dumps({
        "scenario": {"recovery": mode, "refusal": refusal}, "publication": original,
        "result": payload, "requests": len(handoff_requests(channel)),
        "nativeStartupProven": False, "gitAndReceiptIdentityPreserved": True,
    }, indent=2))


class TestCreateTaskStub(unittest.TestCase):
    def test_status_modes_publish_shared_metadata_and_receipts_without_start(self):
        for status in (None, "not-started", "proposed"):
            with self.subTest(status=status), tempfile.TemporaryDirectory() as name:
                root = Path(name)
                epic = "E0001-harness-improvements" if status == "proposed" else "E9999-test-epic"
                ws, _ = init_repo_with_remote(root, epic)
                env = publication_race_environment(root, ws, "ordinary")
                env["PATH"] = os.environ["PATH"]
                result = create_stub(ws, env=env, epic=epic, status=status)
                self.assertEqual(result.returncode, 0, result.stderr)
                payload = json.loads(result.stdout)
                task = ws / payload["task_dir"]
                task_relative = task.resolve().relative_to(ws.resolve()).as_posix()
                checklist = (task / "checklist.md").read_text()
                expected = "🔵 Proposed" if status == "proposed" else "🟡 Not started"
                self.assertIn(f"## Status: {expected}", checklist)
                self.assertIn("**Created by:** Test User", checklist)
                self.assertRegex(checklist, r"\*\*Created at:\*\* \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z")
                self.assertIn("**Task creation state:** creating", checklist)
                self.assertIn(f"← [{epic}](../INDEX.md)", checklist)
                self.assertEqual("## Phases" in checklist, status != "proposed")
                self.assertIn(expected, (task.parent / "INDEX.md").read_text())
                self.assertEqual(git(ws, "show", f"origin/main:{task_relative}/checklist.md").stdout, checklist)
                verified = run([sys.executable, "scripts/agent/rh-checklist.py", "verify",
                                str(task / "checklist.md")], cwd=ws, env=env)
                self.assertEqual(verified.returncode, 0, verified.stderr + verified.stdout)
                receipts = [json.loads(p.read_text()) for p in (root / "channel").glob("receipt-*.json")]
                contract = json.loads((HARNESS_ROOT / "tests/fixtures/task-created-v1.json").read_text())
                self.assertEqual(len(receipts), 1)
                self.assertEqual(set(receipts[0]), set(contract))
                self.assertEqual(receipts[0]["eventId"], payload["commit"])
                self.assertEqual(set(payload), {"task_id", "task_dir", "version", "version_dir",
                                                "commit", "push_status", "base_sha", "attempts"})
                self.assertEqual({p.name for p in task.iterdir()}, {"checklist.md", "plan.md", "trace.md"})
                self.assertFalse((ws / ".pivan").exists())
                self.assertFalse(list((root / "channel").glob("ready-*.json")))
                if status == "proposed":
                    self.assertIn("Awaiting operator approval (layer + cost)", checklist)
                    self.assertNotIn("finalized", (task / "plan.md").read_text())

    def test_status_rejections_have_no_publication_effects(self):
        for epic, status in (("E9999-test-epic", "proposed"),
                             ("E00010-lookalike", "proposed"),
                             ("E0001-harness-improvements", "done")):
            with self.subTest(epic=epic, status=status), tempfile.TemporaryDirectory() as name:
                root = Path(name)
                ws, remote = init_repo_with_remote(root, epic)
                env = publication_race_environment(root, ws, "ordinary")
                before = {str(p.relative_to(ws)): p.read_bytes() for p in ws.rglob("*")
                          if p.is_file() and ".git" not in p.relative_to(ws).parts}
                local = git(ws, "rev-parse", "HEAD").stdout
                remote_head = git(remote, "rev-parse", "main").stdout
                channel = {p.name: p.read_bytes() for p in (root / "channel").iterdir()}
                result = create_stub(ws, env=env, epic=epic, status=status)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, "")
                self.assertIn("E0001" if status == "proposed" else "invalid choice", result.stderr)
                after = {str(p.relative_to(ws)): p.read_bytes() for p in ws.rglob("*")
                         if p.is_file() and ".git" not in p.relative_to(ws).parts}
                self.assertEqual(after, before)
                self.assertEqual(git(ws, "rev-parse", "HEAD").stdout, local)
                self.assertEqual(git(remote, "rev-parse", "main").stdout, remote_head)
                self.assertEqual({p.name: p.read_bytes() for p in (root / "channel").iterdir()}, channel)
                self.assertFalse((root / "attempted").exists())

    def test_proposed_recovery_retry_and_refusal_preserve_identity(self):
        epic = "E0001-harness-improvements"
        for mode in ("tip", "descendant", "unlanded", "rejected", "fetch-failed"):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as name:
                root = Path(name)
                ws, _ = init_repo_with_remote(root, epic)
                result = create_stub(ws, epic=epic, status="proposed",
                                     env=publication_race_environment(root, ws, mode))
                task = ws / f"epics/{epic}/T0001-new-task"
                original = (root / "attempted").read_text().strip()
                original_text = git(ws, "show", f"{original}:epics/{epic}/T0001-new-task/checklist.md").stdout
                self.assertEqual((task / "checklist.md").read_text(), original_text)
                self.assertIn("## Status: 🔵 Proposed", original_text)
                receipts = [json.loads(p.read_text()) for p in (root / "channel").glob("receipt-*.json")]
                if mode in ("rejected", "fetch-failed"):
                    self.assertNotEqual(result.returncode, 0)
                    self.assertEqual(receipts, [])
                    self.assertEqual(git(ws, "rev-parse", "HEAD").stdout.strip(), original)
                else:
                    self.assertEqual(result.returncode, 0, result.stderr)
                    payload = json.loads(result.stdout)
                    self.assertEqual([r["eventId"] for r in receipts], [payload["commit"]])
                    self.assertEqual(len(payload["attempts"]), 2 if mode == "unlanded" else 1)
                    if mode != "unlanded":
                        self.assertEqual(payload["commit"], original)

    def test_proposed_collision_retry_preserves_mode_and_creation_metadata(self):
        epic = "E0001-harness-improvements"
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            ws, remote = init_repo_with_remote(root, epic)
            hook = ws / ".git/hooks/pre-push"
            hook.write_text(create_remote_task_one_script(remote, root / "marker").replace("E9999-test-epic", epic))
            hook.chmod(0o755)
            process = create_stub(ws, epic=epic, status="proposed",
                                  env={**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws)})
            self.assertEqual(process.returncode, 0, process.stderr)
            result = json.loads(process.stdout)
            self.assertEqual(result["task_id"], "T0002")
            text = (ws / result["task_dir"] / "checklist.md").read_text()
            self.assertIn("## Status: 🔵 Proposed", text)
            self.assertIn("**Created by:** Test User", text)
            self.assertEqual(len(result["attempts"]), 2)
            original = git(ws, "show", f"{result['attempts'][0]['commit']}:epics/{epic}/T0001-new-task/checklist.md").stdout
            for field in ("**Created by:**", "**Created at:**", "## Status:"):
                self.assertEqual([line for line in text.splitlines() if line.startswith(field)],
                                 [line for line in original.splitlines() if line.startswith(field)])

    def test_proposed_notification_failure_does_not_republish(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            epic = "E0001-harness-improvements"
            ws, _ = init_repo_with_remote(root, epic)
            env = publication_race_environment(root, ws, "tip")
            (root / "channel/context.json").write_text("invalid")
            result = create_stub(ws, epic=epic, status="proposed", env=env)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("notification failed after successful push", result.stderr)
            self.assertEqual(json.loads(result.stdout)["commit"], (root / "attempted").read_text())
            self.assertEqual(git(ws, "rev-list", "--count", "origin/main").stdout.strip(), "2")

    def test_fixture_housekeeping_cannot_outlive_publication_roots(self):
        with tempfile.TemporaryDirectory(prefix="synchronous publication ") as name:
            root = Path(name)
            ws, remote = init_repo_with_remote(root)
            result = create_stub(ws, env=publication_race_environment(root, ws, "descendant"))
            self.assertEqual(result.returncode, 0, result.stderr)
            for repository in (ws, root / "other"):
                for key in ("gc.autoDetach", "maintenance.autoDetach"):
                    self.assertEqual(git(repository, "config", "--get", key).stdout.strip(), "false")
            self.assertEqual(git(remote, "config", "--get", "receive.autogc").stdout.strip(), "false")
        self.assertFalse(root.exists())

    def test_prefilter_preserves_real_git_argv_status_and_isolation(self):
        with tempfile.TemporaryDirectory(prefix="race 'prefilter ") as name:
            root = Path(name)
            ws, _ = init_repo_with_remote(root)
            # Ordinary commands must not depend on the race interpreter at all.
            with mock.patch.object(sys, "executable", str(root / "missing interpreter")):
                env = publication_race_environment(root, ws)
            home = root / "isolated home"
            home.mkdir()
            env.update(HOME=str(home), TMPDIR=str(root))
            before = os.environ.copy()
            for args in (("status", "--porcelain"), ("rev-parse", "HEAD"),
                         ("config", "--get", "missing.key"), ("not-a-real-git-command",)):
                expected = run([env["REAL_GIT"], *args], cwd=ws, env=env)
                actual = run([str(root / "bin/git"), *args], cwd=ws, env=env)
                self.assertEqual((actual.returncode, actual.stdout, actual.stderr),
                                 (expected.returncode, expected.stdout, expected.stderr))
            value = "space ' and $(not executed); value"
            result = run([str(root / "bin/git"), "config", "fixture.value", value], cwd=ws, env=env)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(git(ws, "config", "--get", "fixture.value").stdout.strip(), value)
            for command in PUBLICATION_RACE_COMMANDS:
                result = run([str(root / "bin/git"), command], cwd=ws, env=env)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("missing interpreter", result.stderr)
            self.assertFalse((root / "attempted").exists())
            self.assertEqual(os.environ, before)
            with tempfile.TemporaryDirectory(prefix="neighbor race ") as other:
                neighbor, _ = init_repo_with_remote(Path(other))
                self.assertEqual(git(neighbor, "config", "--get", "fixture.value", check=False).returncode, 1)
                self.assertEqual(git(neighbor, "status", "--porcelain").stdout, "")
        self.assertFalse(root.exists())

    def test_prefilter_exec_keeps_crash_status_and_owned_interruption(self):
        import signal
        with tempfile.TemporaryDirectory(prefix="race process ") as name:
            root = Path(name)
            ws, _ = init_repo_with_remote(root)
            env = publication_race_environment(root, ws)
            child = root / "controlled git"
            child.write_text('#!/bin/sh\nkill -KILL $$\n')
            child.chmod(0o755)
            env["REAL_GIT"] = str(child)
            result = run([str(root / "bin/git"), "status"], cwd=ws, env=env)
            self.assertEqual(result.returncode, -signal.SIGKILL)
            # exec forwarding leaves no wrapper process to orphan on cancellation.
            child.write_text('#!/bin/sh\nprintf "%s" "$$" > "$READY"\nexec sleep 20\n')
            env["READY"] = str(root / "ready")
            neighbor = subprocess.Popen(["sleep", "20"], start_new_session=True)
            process = subprocess.Popen([str(root / "bin/git"), "status"], cwd=ws, env=env,
                                       start_new_session=True)
            try:
                ready = root / "ready"
                deadline = time.monotonic() + 10
                while time.monotonic() < deadline and process.poll() is None:
                    if ready.exists() and ready.read_text() == str(process.pid):
                        break
                    time.sleep(0.01)
                self.assertTrue(ready.exists())
                self.assertEqual(ready.read_text(), str(process.pid))
                os.killpg(process.pid, signal.SIGTERM)
                self.assertEqual(process.wait(timeout=10), -signal.SIGTERM)
                self.assertIsNone(neighbor.poll())
            finally:
                if process.poll() is None:
                    os.killpg(process.pid, signal.SIGKILL)
                process.wait(timeout=10)
                neighbor.terminate()
                neighbor.wait(timeout=10)
        self.assertFalse(root.exists())

    def test_publication_fixture_bytecode_policy_is_independent_of_parent(self):
        for inherited in (None, "", "1"):
            with self.subTest(inherited=inherited), tempfile.TemporaryDirectory() as name:
                root = Path(name)
                ws, _ = init_repo_with_remote(root)
                with mock.patch.dict(os.environ):
                    if inherited is None:
                        os.environ.pop("PYTHONDONTWRITEBYTECODE", None)
                    else:
                        os.environ["PYTHONDONTWRITEBYTECODE"] = inherited
                    env = publication_race_environment(root, ws, "evolved")
                self.assertEqual(env["PYTHONDONTWRITEBYTECODE"], "1")
                result = create_stub(ws, env=env)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(json.loads(result.stdout)["task_id"], "T0001")
                self.assertEqual(git(ws, "status", "--porcelain").stdout, "")
                self.assertNotIn("__pycache__", git(ws, "ls-tree", "-r", "--name-only", "origin/main").stdout)
                for publisher in (ws, root / "other"):
                    self.assertEqual(list((publisher / "scripts/agent").rglob("*.pyc")), [])

    def test_already_published_tip_retains_original_identity_even_on_last_attempt(self):
        for attempts in (1, 3):
            with self.subTest(attempts=attempts), tempfile.TemporaryDirectory(prefix="publication race ") as name:
                root = Path(name)
                ws, _ = init_repo_with_remote(root)
                env = publication_race_environment(root, ws)
                result = run([sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic",
                              "new-task", "--title", "New Task", "--json", "--max-retries", str(attempts)],
                             cwd=ws, env=env)
                self.assertEqual(result.returncode, 0, result.stderr)
                payload = json.loads(result.stdout)
                original = (root / "attempted").read_text().strip()
                self.assertEqual(payload["task_id"], "T0001")
                self.assertEqual(payload["commit"], original)
                self.assertEqual(len(payload["attempts"]), 1)
                self.assertEqual(git(ws, "rev-list", "--count", "origin/main").stdout.strip(), "2")
                self.assertEqual(git(ws, "status", "--porcelain").stdout, "")
                self.assertTrue((ws / "epics/E9999-test-epic/T0001-new-task/checklist.md").is_file())
                self.assertIn("T0001-new-task/checklist.md", (ws / "epics/E9999-test-epic/INDEX.md").read_text())
                receipts = [json.loads(p.read_text()) for p in (root / "channel").glob("receipt-*.json")]
                self.assertEqual(len(receipts), 1)
                self.assertEqual(receipts[0]["eventId"], original)
                self.assertEqual(receipts[0]["sequence"], 1)

    def test_published_descendant_reconciles_without_changing_receipt_identity(self):
        for mode in ("descendant", "evolved", "unrelated"):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory(prefix="publication race ") as name:
                root = Path(name)
                ws, _ = init_repo_with_remote(root)
                result = create_stub(ws, env=publication_race_environment(root, ws, mode))
                self.assertEqual(result.returncode, 0, result.stderr)
                payload = json.loads(result.stdout)
                original = (root / "attempted").read_text().strip()
                self.assertEqual(payload["commit"], original)
                self.assertEqual(payload["task_id"], "T0001")
                self.assertEqual(payload["push_status"], "pushed")
                self.assertEqual(payload["attempts"][0]["result"], "already-published")
                self.assertEqual(git(ws, "rev-parse", "HEAD").stdout, git(ws, "rev-parse", "origin/main").stdout)
                self.assertEqual(len(list((ws / "epics/E9999-test-epic").glob("T*-new-task"))), 1)
                receipts = [json.loads(p.read_text()) for p in (root / "channel").glob("receipt-*.json")]
                self.assertEqual([r["eventId"] for r in receipts], [original])
                if mode == "evolved":
                    self.assertIn("remote progress", (ws / "epics/E9999-test-epic/T0001-new-task/trace.md").read_text())
                    self.assertIn("🟡 In progress", (ws / "epics/E9999-test-epic/INDEX.md").read_text())
                if mode == "unrelated":
                    self.assertEqual(git(ws, "show", ":unrelated-staged.txt").stdout, "concurrent staged work\n")
                    self.assertEqual((ws / "unrelated-untracked.txt").read_text(), "untracked work\n")
                    self.assertTrue((ws / "scripts/agent/task_ids.py").read_text().endswith("# local work\n"))
                else:
                    self.assertEqual(git(ws, "status", "--porcelain").stdout, "")
                # Producer redelivery of the recovered result must retain one receipt/sequence.
                stub = load_stub_module()
                with mock.patch.object(stub, "WORKSPACE", ws), mock.patch.dict(os.environ, {"PIVAN_TASK_CREATED_CHANNEL": str(root / "channel")}):
                    stub.notify_task_created(payload)
                self.assertEqual(len(list((root / "channel").glob("receipt-*.json"))), 1)
                self.assertEqual((root / "channel/sequence").read_text(), "1")

    def test_uncertain_recovery_preserves_evidence_without_receipt_or_retry(self):
        for mode in ("fetch-failed", "ancestry-failed", "deleted", "replaced", "readded", "symlink", "missing-row", "same-path",
                     "local-edit", "local-untracked", "local-staged", "local-summary", "local-ignored",
                     "retry-staged", "reset-failed", "merge-failed", "rejected"):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory(prefix="publication refusal ") as name:
                root = Path(name)
                ws, _ = init_repo_with_remote(root)
                result = create_stub(ws, env=publication_race_environment(root, ws, mode))
                self.assertNotEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout, "")
                self.assertIn("helper files retained for inspection", result.stderr)
                self.assertIn("no new reservation", result.stderr)
                original = (root / "attempted").read_text().strip()
                self.assertEqual(git(ws, "rev-parse", "HEAD").stdout.strip(), original)
                task = ws / "epics/E9999-test-epic/T0001-new-task"
                self.assertTrue((task / "checklist.md").is_file())
                self.assertEqual(len(list(task.parent.glob("T*-new-task"))), 1)
                self.assertEqual(list((root / "channel").glob("receipt-*.json")), [])
                if mode in ("local-edit", "local-staged"):
                    self.assertEqual((task / "trace.md").read_text(), "concurrent task work\n")
                if mode == "local-untracked":
                    self.assertEqual((task / "new-local.txt").read_text(), "concurrent task work\n")
                if mode == "local-staged":
                    self.assertEqual(git(ws, "show", ":epics/E9999-test-epic/T0001-new-task/trace.md").stdout, "concurrent task work\n")
                if mode == "retry-staged":
                    self.assertEqual(git(ws, "show", ":unrelated-staged.txt").stdout, "concurrent staged work\n")
                if mode == "local-summary":
                    self.assertEqual((task.parent / "INDEX.md").read_text(), "concurrent summary work\n")
                if mode == "local-ignored":
                    self.assertEqual((task / "note.private").read_text(), "concurrent ignored work\n")

    def test_unlanded_remote_advance_retries_but_exhaustion_retains_original(self):
        for attempts in (1, 2):
            with self.subTest(attempts=attempts), tempfile.TemporaryDirectory() as name:
                root = Path(name)
                ws, _ = init_repo_with_remote(root)
                env = publication_race_environment(root, ws, "unlanded")
                result = run([sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic",
                              "new-task", "--title", "New Task", "--json", "--max-retries", str(attempts)], cwd=ws, env=env)
                if attempts == 1:
                    self.assertNotEqual(result.returncode, 0)
                    self.assertEqual(git(ws, "rev-parse", "HEAD").stdout.strip(), (root / "attempted").read_text())
                    self.assertEqual(list((root / "channel").glob("receipt-*.json")), [])
                else:
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(len(json.loads(result.stdout)["attempts"]), 2)
                    self.assertEqual(git(ws, "status", "--porcelain").stdout, "")
                self.assertTrue((ws / "epics/E9999-test-epic/T0001-new-task/checklist.md").is_file())

    def test_precommit_cleanup_refuses_changed_or_tracked_task(self):
        for mode in ("changed", "tracked", "failed-reset", "changed-during-cleanup"):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as name:
                ws, _ = init_repo_with_remote(Path(name).resolve())
                task = ws / "epics/E9999-test-epic/T0001-new-task"
                task.mkdir()
                (task / "trace.md").write_text("owned\n")
                stub = load_stub_module()
                with mock.patch.object(stub, "WORKSPACE", ws), mock.patch.object(stub, "README", ws / "README.md"):
                    reservation = {"task_dir": str(task)}
                    epic = task.parent
                    if mode == "tracked":
                        git(ws, "add", ".")
                        git(ws, "commit", "-m", "concurrent publication")
                    inputs = stub.CommitInputs(stub.publication_paths(epic, reservation))
                    if mode == "changed":
                        (task / "trace.md").write_text("concurrent work\n")
                    real_run = stub.run
                    def command(args, **kwargs):
                        if args[:2] == ["git", "reset"] and mode == "failed-reset":
                            return stub.CommandResult(args, 128, "", "fixture reset refusal")
                        result = real_run(args, **kwargs)
                        if args[:2] == ["git", "checkout"] and mode == "changed-during-cleanup":
                            (task / "trace.md").write_text("concurrent work\n")
                        return result
                    with mock.patch.object(stub, "run", side_effect=command):
                        stub.cleanup_helper_changes(epic, reservation, inputs)
                    self.assertTrue((task / "trace.md").is_file())
                    expected = "concurrent work\n" if mode in ("changed", "changed-during-cleanup") else "owned\n"
                    self.assertEqual((task / "trace.md").read_text(), expected)

    def test_unobserved_push_result_never_enters_cleanup(self):
        with tempfile.TemporaryDirectory() as name:
            ws, _ = init_repo_with_remote(Path(name).resolve())
            stub = load_stub_module()
            with mock.patch.object(stub, "WORKSPACE", ws), mock.patch.object(stub, "README", ws / "README.md"):
                real_run = stub.run
                def command(args, **kwargs):
                    if args[:2] == ["git", "push"]:
                        real_run(args, **kwargs)
                        raise OSError("lost process observation")
                    return real_run(args, **kwargs)
                with mock.patch.object(stub, "run", side_effect=command), \
                     mock.patch.object(stub, "cleanup_helper_changes") as cleanup, \
                     mock.patch.object(stub, "notify_task_created") as notify:
                    with self.assertRaisesRegex(stub.CommitSafetyError, "push outcome could not be observed"):
                        stub.publish_with_retries(ws / "epics/E9999-test-epic", "new-task", "New Task", 3)
                cleanup.assert_not_called()
                notify.assert_not_called()
                self.assertTrue((ws / "epics/E9999-test-epic/T0001-new-task/checklist.md").is_file())
                self.assertEqual(git(ws, "rev-parse", "HEAD").stdout, git(ws, "rev-parse", "origin/main").stdout)

    def test_fixture_remote_does_not_detach_receive_housekeeping(self):
        with tempfile.TemporaryDirectory() as name:
            ws, remote = init_repo_with_remote(Path(name))
            self.assertEqual(git(remote, "config", "--get", "receive.autogc").stdout.strip(), "false")
            self.assertEqual(git(ws, "rev-parse", "HEAD").stdout, git(ws, "rev-parse", "origin/main").stdout)

    def test_source_cli_publication_smoke(self):
        for mode in ("ordinary", "tip", "evolved", "fetch-failed"):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory(prefix="source cli publication ") as name:
                root = Path(name)
                ws, _ = init_repo_with_remote(root)
                (ws / "AGENTS.md").write_text("# Isolated CLI fixture\n")
                git(ws, "add", "AGENTS.md")
                git(ws, "commit", "-m", "fixture workspace marker")
                git(ws, "push", "origin", "main")
                env = publication_race_environment(root, ws, mode, source_cli=True)
                if mode == "ordinary":
                    env["PATH"] = os.environ["PATH"]
                result = run([sys.executable, str(HARNESS_ROOT / "cli.py"), "--workspace", str(ws),
                              "create-task-stub", "epics/E9999-test-epic", "new-task", "--title", "New Task",
                              "--json", "--max-retries", "1"], cwd=ws, env=env)
                self.assertEqual(result.returncode, 1 if mode == "fetch-failed" else 0, result.stderr)
                self.assertTrue((ws / "epics/E9999-test-epic/T0001-new-task/checklist.md").is_file())
                receipts = [json.loads(p.read_text()) for p in (root / "channel").glob("receipt-*.json")]
                if mode == "fetch-failed":
                    self.assertEqual(receipts, [])
                    self.assertIn("no new reservation", result.stderr)
                else:
                    payload = json.loads(result.stdout)
                    self.assertEqual(payload["task_id"], "T0001")
                    self.assertEqual([r["commit"] for r in receipts], [payload["commit"]])
                    self.assertEqual(git(ws, "diff", "HEAD", "--", "epics", "README.md").stdout, "")
                    self.assertEqual(git(ws, "rev-parse", "HEAD").stdout, git(ws, "rev-parse", "origin/main").stdout)

    def test_recovered_notification_failure_does_not_republish(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            ws, _ = init_repo_with_remote(root)
            env = publication_race_environment(root, ws)
            (root / "channel/context.json").write_text("invalid")
            result = create_stub(ws, env=env)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("notification failed after successful push", result.stderr)
            self.assertEqual(json.loads(result.stdout)["commit"], (root / "attempted").read_text())
            self.assertEqual(git(ws, "rev-list", "--count", "origin/main").stdout.strip(), "2")

    def test_transient_index_lock_publishes_once_without_operator_retry(self):
        with tempfile.TemporaryDirectory(prefix="task lock spaces ") as name:
            root = Path(name)
            ws, _ = init_repo_with_remote(root)
            env = contention_environment(root, ws, "clear")
            result = run([sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic",
                          "new-task", "--title", "New Task", "--json"], cwd=ws, env=env)
            self.assertEqual(result.returncode, 0, result.stderr)
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0001")
            self.assertEqual(len(payload["attempts"]), 1)
            self.assertEqual(git(ws, "rev-list", "--count", "origin/main").stdout.strip(), "2")
            self.assertEqual(payload["commit"], git(ws, "rev-parse", "origin/main").stdout.strip())
            self.assertEqual(len(list((root / "channel").glob("receipt-*.json"))), 1)
            self.assertEqual((root / "add-attempts").read_text().splitlines(), ["add", "add"])
            self.assertIn("git index-lock contention", result.stderr)
            self.assertEqual(len(list((ws / "epics/E9999-test-epic").glob("T*-new-task"))), 1)

    def test_persistent_index_lock_preserves_lock_and_unrelated_state(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            ws, _ = init_repo_with_remote(root)
            tracked = ws / "scripts/agent/task_ids.py"
            tracked.write_text(tracked.read_text() + "\n# unrelated tracked change\n")
            (ws / "unrelated-staged.txt").write_text("staged content\n")
            (ws / "unrelated-untracked.txt").write_text("untracked content\n")
            git(ws, "add", "--", "unrelated-staged.txt")
            base = git(ws, "rev-parse", "origin/main").stdout.strip()
            env = contention_environment(root, ws, "persistent")
            started = time.monotonic()
            result = run([sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic",
                          "new-task", "--title", "New Task", "--json"], cwd=ws, env=env)
            elapsed = time.monotonic() - started
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, "")
            self.assertIn("recovery exhausted (10s invocation budget", result.stderr)
            self.assertIn("incomplete task-stub cleanup", result.stderr)
            self.assertIn("owning Git operation", result.stderr)
            self.assertGreaterEqual(elapsed, 10)
            self.assertLess(elapsed, 25)
            self.assertEqual((ws / ".git/index.lock").read_text(), "fixture-owned\n")
            # Git status may refresh stat metadata, so assert staged tree content.
            self.assertEqual(git(ws, "diff", "--cached", "--name-only").stdout.strip(), "unrelated-staged.txt")
            self.assertEqual(git(ws, "show", ":unrelated-staged.txt").stdout, "staged content\n")
            self.assertTrue(tracked.read_text().endswith("# unrelated tracked change\n"))
            self.assertEqual((ws / "unrelated-untracked.txt").read_text(), "untracked content\n")
            self.assertEqual(git(ws, "rev-parse", "HEAD").stdout.strip(), base)
            self.assertEqual(git(ws, "rev-parse", "origin/main").stdout.strip(), base)
            self.assertEqual(list((root / "channel").glob("receipt-*.json")), [])
            self.assertTrue((ws / "epics/E9999-test-epic/T0001-new-task/checklist.md").is_file())

    def test_concurrent_staging_after_lock_clears_is_not_committed(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            ws, _ = init_repo_with_remote(root)
            (ws / "unrelated-staged.txt").write_text("concurrent content\n")
            env = contention_environment(root, ws, "concurrent")
            result = run([sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic",
                          "new-task", "--title", "New Task", "--json"], cwd=ws, env=env)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("unexpected staged paths", result.stderr)
            self.assertEqual(git(ws, "show", ":unrelated-staged.txt").stdout, "concurrent content\n")
            self.assertEqual(git(ws, "diff", "--cached", "--name-only").stdout.strip(), "unrelated-staged.txt")
            self.assertFalse((ws / "epics/E9999-test-epic/T0001-new-task").exists())
            self.assertEqual(git(ws, "rev-list", "--count", "origin/main").stdout.strip(), "1")
            self.assertEqual(list((root / "channel").glob("receipt-*.json")), [])


    def test_explicit_receipt_is_independent_of_json_output(self):
        for json_mode in (False, True):
            with self.subTest(json_mode=json_mode), tempfile.TemporaryDirectory() as name:
                root = Path(name)
                ws, _ = init_repo_with_remote(root)
                channel = root / "channel"
                channel.mkdir()
                (channel / "context.json").write_text(json.dumps({"schemaVersion": 1, "origin": "origin-test", "workspaceRoot": str(ws.resolve())}))
                env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
                args = [sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic", "new-task", "--title", "New Task"]
                result = run(args + (["--json"] if json_mode else []), cwd=ws, env=env)
                self.assertEqual(result.returncode, 0, result.stderr)
                receipts = list(channel.glob("receipt-*.json"))
                self.assertEqual(len(receipts), 1)
                receipt = json.loads(receipts[0].read_text())
                contract = json.loads((HARNESS_ROOT / "tests/fixtures/task-created-v1.json").read_text())
                self.assertEqual(set(receipt), set(contract))
                self.assertEqual(receipt["taskId"], "T0001")
                self.assertEqual(receipt["sequence"], 1)
                self.assertEqual(receipt["commit"], git(ws, "rev-parse", "HEAD").stdout.strip())
                self.assertIn("task-created: retained", result.stderr)

    def test_concurrent_origin_publications_are_ordered(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            ws, _ = init_repo_with_remote(root)
            channel = root / "channel"
            channel.mkdir()
            (channel / "context.json").write_text(json.dumps({"schemaVersion": 1, "origin": "origin-test", "workspaceRoot": str(ws.resolve())}))
            env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
            processes = [subprocess.Popen([sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic", slug, "--title", slug], cwd=ws, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for slug in ("first", "second")]
            for process in processes:
                _stdout, stderr = process.communicate(timeout=30)
                self.assertEqual(process.returncode, 0, stderr)
            receipts = [json.loads(path.read_text()) for path in sorted(channel.glob("receipt-*.json"))]
            self.assertEqual([r["sequence"] for r in receipts], [1, 2])
            self.assertEqual([r["taskId"] for r in receipts], ["T0001", "T0002"])
            self.assertEqual(git(ws, "merge-base", "--is-ancestor", receipts[0]["commit"], receipts[1]["commit"]).returncode, 0)

    def test_notification_failure_preserves_publication_success(self):
        with tempfile.TemporaryDirectory() as name:
            ws, _ = init_repo_with_remote(Path(name))
            env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(Path(name) / "missing")}
            result = run([sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic", "new-task", "--title", "New Task", "--json"], cwd=ws, env=env)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(result.stdout)["push_status"], "pushed")
            self.assertIn("notification failed after successful push", result.stderr)

    def test_failed_push_produces_no_receipt(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            ws, _ = init_repo_with_remote(root)
            channel = root / "channel"
            channel.mkdir()
            hook = ws / ".git/hooks/pre-push"
            hook.write_text("#!/bin/sh\nexit 1\n")
            hook.chmod(0o755)
            env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
            result = run([sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic", "new-task", "--title", "New Task"], cwd=ws, env=env)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(list(channel.glob("receipt-*.json")), [])

    def test_successfully_creates_commits_and_pushes_stub(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))

            result = create_stub(ws)

            self.assertEqual(result.returncode, 0, result.stderr)
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0001")
            self.assertEqual(payload["push_status"], "pushed")
            checklist = ws / "epics/E9999-test-epic/T0001-new-task/checklist.md"
            plan = ws / "epics/E9999-test-epic/T0001-new-task/plan.md"
            self.assertTrue(checklist.is_file())
            checklist_text = checklist.read_text()
            self.assertNotIn("What's left", checklist_text)
            self.assertNotIn("What's left", plan.read_text())
            self.assertIn("## Phases", checklist_text)
            self.assertIn("**Created by:** Test User", checklist_text)
            self.assertNotIn("**Progress:**", checklist_text)
            self.assertRegex(checklist_text, r"\*\*Created at:\*\* \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z")
            self.assertIn("**Task creation state:** creating", checklist_text)
            breadcrumb = next(line for line in checklist_text.splitlines() if line.startswith("← [E9999-test-epic]("))
            target = breadcrumb.split("](", 1)[1].rstrip(")")
            self.assertEqual(target, "../INDEX.md")
            resolved = (checklist.parent / target).resolve()
            expected = (ws / "epics/E9999-test-epic/INDEX.md").resolve()
            self.assertEqual(resolved, expected)
            self.assertTrue(resolved.is_file())
            plan_text = plan.read_text()
            self.assertIn("Preserve `**Created by:** Test User`", plan_text)
            self.assertIn("`**Created at:**", plan_text)
            self.assertIn("**Task creation state:** finalized", plan.read_text())
            remote_head = git(ws, "rev-parse", "origin/main").stdout.strip()
            self.assertEqual(payload["commit"], remote_head)
            self.assertIn("T0001-new-task", git(ws, "ls-tree", "-r", "--name-only", "origin/main").stdout)

    def test_nested_checklist_and_sync_helpers_use_current_interpreter_not_bare_python3(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            wrapper_dir = tmp / "bin"
            wrapper_dir.mkdir()
            log = tmp / "python3-wrapper.log"
            fake_python3 = wrapper_dir / "python3"
            fake_python3.write_text(
                "#!/bin/sh\n"
                "printf '%s\\n' \"$*\" >> \"$PYTHON3_WRAPPER_LOG\"\n"
                "echo 'bare python3 must not be used for nested harness helpers' >&2\n"
                "exit 88\n"
            )
            fake_python3.chmod(0o755)
            env = os.environ.copy()
            env["PATH"] = str(wrapper_dir) + os.pathsep + env["PATH"]
            env["PYTHON3_WRAPPER_LOG"] = str(log)

            result = run(
                [
                    sys.executable,
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                ],
                cwd=ws,
                env=env,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertFalse(log.exists(), log.read_text() if log.exists() else "")
            self.assertTrue((ws / "epics/E9999-test-epic/T0001-new-task/checklist.md").is_file())

    def test_fails_without_git_user_name_instead_of_guessing_identity(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            git(ws, "config", "--unset", "user.name")
            empty_global = tmp / "empty-gitconfig"
            empty_global.write_text("")
            env = os.environ.copy()
            env["GIT_CONFIG_NOSYSTEM"] = "1"
            env["GIT_CONFIG_GLOBAL"] = str(empty_global)
            env["HOME"] = str(tmp / "empty-home")
            env["XDG_CONFIG_HOME"] = str(tmp / "empty-xdg")

            result = create_stub(ws, env=env)

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("git config user.name", result.stderr)
            self.assertFalse((ws / "epics/E9999-test-epic/T0001-new-task").exists())

    def test_main_sync_uses_explicit_origin_main_fast_forward_not_pull(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            real_git = shutil.which("git")
            self.assertIsNotNone(real_git)
            wrapper_dir = tmp / "bin"
            wrapper_dir.mkdir()
            log = tmp / "git-commands.log"
            wrapper = wrapper_dir / "git"
            wrapper.write_text(
                "#!/bin/sh\n"
                "printf '%s\\n' \"$*\" >> \"$GIT_WRAPPER_LOG\"\n"
                "if [ \"$*\" = \"pull --ff-only origin main\" ]; then\n"
                "  echo 'fragile pull path must not be used' >&2\n"
                "  exit 93\n"
                "fi\n"
                "exec \"$REAL_GIT\" \"$@\"\n"
            )
            wrapper.chmod(0o755)
            env = os.environ.copy()
            env["PATH"] = str(wrapper_dir) + os.pathsep + env["PATH"]
            env["REAL_GIT"] = real_git or "git"
            env["GIT_WRAPPER_LOG"] = str(log)

            result = create_stub(ws, env=env)

            self.assertEqual(result.returncode, 0, result.stderr)
            commands = log.read_text().splitlines()
            self.assertIn("fetch origin main", commands)
            fetched = git(ws, "rev-parse", "HEAD^").stdout.strip()
            self.assertIn(f"merge --ff-only {fetched}", commands)
            self.assertNotIn("pull --ff-only origin main", commands)

    def test_allows_unrelated_untracked_file_outside_helper_paths(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            audit = ws / "audits" / "2026-06-19-001.md"
            audit.parent.mkdir()
            audit.write_text("local audit artifact\n")

            result = create_stub(ws)

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("leaving unrelated untracked paths", result.stderr)
            self.assertTrue(audit.is_file())
            commit_paths = git(ws, "show", "--format=", "--name-only", "HEAD").stdout.splitlines()
            self.assertNotIn("audits/2026-06-19-001.md", commit_paths)

    def test_allows_unrelated_tracked_task_state_change(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            first = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "existing-task",
                    "--title",
                    "Existing Task",
                    "--json",
                ],
                cwd=ws,
            )
            self.assertEqual(first.returncode, 0, first.stderr)
            trace = ws / "epics/E9999-test-epic/T0001-existing-task/trace.md"
            trace.write_text(trace.read_text() + "\nlocal trace noise\n")

            result = create_stub(ws)

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("leaving unrelated tracked paths unstaged", result.stderr)
            self.assertEqual(trace.read_text().splitlines()[-1], "local trace noise")
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0002")
            commit_paths = git(ws, "show", "--format=", "--name-only", "HEAD").stdout.splitlines()
            self.assertNotIn("epics/E9999-test-epic/T0001-existing-task/trace.md", commit_paths)

    def test_allows_dirty_generated_summary_paths_after_deterministic_sync(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            first = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "existing-task",
                    "--title",
                    "Existing Task",
                    "--json",
                ],
                cwd=ws,
            )
            self.assertEqual(first.returncode, 0, first.stderr)
            checklist = ws / "epics/E9999-test-epic/T0001-existing-task/checklist.md"
            checklist.write_text(
                checklist.read_text()
                .replace("## Status: 🟡 Not started", "## Status: 🟡 In progress")
                .replace("**Progress:** ░░░░░░░░░░  0%", "**Progress:** █░░░░░░░░░  10%")
            )
            sync = run(["python3", "scripts/agent/rh-sync-progress.py", "E9999-test-epic", "T0001"], cwd=ws)
            self.assertEqual(sync.returncode, 0, sync.stderr)
            dirty_before = git(ws, "status", "--porcelain=v1").stdout
            self.assertIn("M README.md", dirty_before)
            self.assertIn("M epics/E9999-test-epic/INDEX.md", dirty_before)

            result = create_stub(ws)

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("reconciling deterministic generated summary paths", result.stderr)
            self.assertIn("leaving unrelated tracked paths unstaged", result.stderr)
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0002")
            self.assertTrue((ws / "epics/E9999-test-epic/T0002-new-task/checklist.md").is_file())
            self.assertIn("## Status: 🟡 In progress", checklist.read_text())
            commit_paths = git(ws, "show", "--format=", "--name-only", "HEAD").stdout.splitlines()
            self.assertIn("README.md", commit_paths)
            self.assertIn("epics/E9999-test-epic/INDEX.md", commit_paths)
            self.assertNotIn("epics/E9999-test-epic/T0001-existing-task/checklist.md", commit_paths)

    def test_blocks_nondeterministic_dirty_generated_summary_path(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            with (ws / "README.md").open("a") as readme:
                readme.write("\nlocal generated-summary edit\n")

            result = create_stub(ws)

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("working tree has changes", result.stderr)
            self.assertIn("README.md", result.stderr)
            self.assertFalse((ws / "epics/E9999-test-epic/T0001-new-task").exists())

    def test_blocks_dirty_target_epic_index_path(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            with (ws / "epics/E9999-test-epic/INDEX.md").open("a") as index:
                index.write("\nlocal target-epic generated-summary edit\n")

            result = create_stub(ws)

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("working tree has changes", result.stderr)
            self.assertIn("epics/E9999-test-epic/INDEX.md", result.stderr)
            self.assertFalse((ws / "epics/E9999-test-epic/T0001-new-task").exists())

    def test_blocks_untracked_task_path_conflict(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            conflict = ws / "epics" / "E9999-test-epic" / "T0001-new-task"
            conflict.write_text("local conflicting task path\n")

            result = create_stub(ws)

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("working tree has changes", result.stderr)
            self.assertIn("epics/E9999-test-epic/T0001-new-task", result.stderr)
            self.assertEqual(conflict.read_text(), "local conflicting task path\n")

    def test_allows_unrelated_untracked_task_state_under_existing_task_same_epic(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            first = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "existing-task",
                    "--title",
                    "Existing Task",
                    "--json",
                ],
                cwd=ws,
            )
            self.assertEqual(first.returncode, 0, first.stderr)
            # Untracked task-state file (e.g. a kanban.json written by another live
            # session) under an existing, committed, unrelated task folder.
            kanban = ws / "epics" / "E9999-test-epic" / "T0001-existing-task" / "kanban.json"
            kanban.write_text("# Kanban — local untracked task-state noise\n")

            result = create_stub(ws)

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("leaving unrelated untracked paths", result.stderr)
            self.assertIn("epics/E9999-test-epic/T0001-existing-task/kanban.json", result.stderr)
            self.assertTrue(kanban.is_file())
            self.assertEqual(kanban.read_text(), "# Kanban — local untracked task-state noise\n")
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0002")
            commit_paths = git(ws, "show", "--format=", "--name-only", "HEAD").stdout.splitlines()
            self.assertNotIn("epics/E9999-test-epic/T0001-existing-task/kanban.json", commit_paths)

    def test_allows_unrelated_untracked_task_state_under_existing_task_other_epic(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            # Reproduces the observed T0112-creation blocker: an untracked
            # kanban.json under an existing task folder in a DIFFERENT epic.
            other_task = ws / "epics" / "E8888-other-epic" / "T0331-rust-hotspot"
            other_task.mkdir(parents=True)
            (other_task / "kanban.json").write_text("# Kanban — other epic untracked state\n")

            result = create_stub(ws)

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("leaving unrelated untracked paths", result.stderr)
            self.assertIn("epics/E8888-other-epic/T0331-rust-hotspot/kanban.json", result.stderr)
            self.assertTrue((other_task / "kanban.json").is_file())
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0001")
            commit_paths = git(ws, "show", "--format=", "--name-only", "HEAD").stdout.splitlines()
            self.assertNotIn("epics/E8888-other-epic/T0331-rust-hotspot/kanban.json", commit_paths)

    def test_blocks_untracked_target_task_subpath(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            # Untracked file nested under the would-be target task path must stay
            # a hard blocker (commit hygiene + retry-cleanup rmtree safety).
            subpath = ws / "epics" / "E9999-test-epic" / "T0001-new-task"
            subpath.mkdir(parents=True)
            (subpath / "plan.md").write_text("local conflicting target task content\n")

            result = create_stub(ws)

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("working tree has changes", result.stderr)
            self.assertIn("epics/E9999-test-epic/T0001-new-task/plan.md", result.stderr)
            self.assertEqual((subpath / "plan.md").read_text(), "local conflicting target task content\n")

    def test_retries_with_fresh_id_when_push_fails_after_remote_collision(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, remote = init_repo_with_remote(tmp)
            marker = tmp / "first-push-seen"
            hook = ws / ".git" / "hooks" / "pre-push"
            hook.write_text(create_remote_task_one_script(remote, marker))
            hook.chmod(0o755)
            channel = tmp / "channel"
            channel.mkdir()
            (channel / "context.json").write_text(json.dumps({"schemaVersion": 1, "origin": "origin-retry", "workspaceRoot": str(ws.resolve())}))
            env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                    "--max-retries",
                    "2",
                ],
                cwd=ws,
                env=env,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            receipts = [json.loads(p.read_text()) for p in channel.glob("receipt-*.json")]
            self.assertEqual(len(receipts), 1)
            self.assertEqual(receipts[0]["taskId"], "T0002")
            self.assertEqual(receipts[0]["sequence"], 1)
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0002")
            self.assertEqual([attempt["task_id"] for attempt in payload["attempts"]], ["T0001", "T0002"])
            remote_paths = git(ws, "ls-tree", "-r", "--name-only", "origin/main").stdout
            self.assertIn("epics/E9999-test-epic/T0001-other-task/checklist.md", remote_paths)
            self.assertIn("epics/E9999-test-epic/T0002-new-task/checklist.md", remote_paths)

    def test_remote_collision_retry_preserves_unrelated_tracked_task_state(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, remote = init_repo_with_remote(tmp)
            first = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "existing-task",
                    "--title",
                    "Existing Task",
                    "--json",
                ],
                cwd=ws,
            )
            self.assertEqual(first.returncode, 0, first.stderr)
            trace = ws / "epics/E9999-test-epic/T0001-existing-task/trace.md"
            trace.write_text(trace.read_text() + "\nlocal trace noise before retry\n")
            marker = tmp / "first-push-seen"
            hook = ws / ".git" / "hooks" / "pre-push"
            hook.write_text(create_remote_task_one_script(remote, marker, task_id="T0002"))
            hook.chmod(0o755)

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                    "--max-retries",
                    "2",
                ],
                cwd=ws,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(trace.read_text().splitlines()[-1], "local trace noise before retry")
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0003")
            self.assertEqual([attempt["task_id"] for attempt in payload["attempts"]], ["T0002", "T0003"])
            commit_paths = git(ws, "show", "--format=", "--name-only", "HEAD").stdout.splitlines()
            self.assertNotIn("epics/E9999-test-epic/T0001-existing-task/trace.md", commit_paths)


class TestInitialSyncRecovery(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix="initial sync with spaces ")
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.ws, self.remote = init_repo_with_remote(self.root)
        self.stub = load_stub_module()
        self.stub.WORKSPACE = self.ws
        self.stub.README = self.ws / "README.md"
        self.clock = FakeClock()
        self.recovery = self.stub.IndexLockRecovery(clock=self.clock.monotonic, sleep=self.clock.sleep)
        self.index = Path(git(self.ws, "rev-parse", "--path-format=absolute", "--git-path", "index").stdout.strip())
        self.lock = self.index.with_name("index.lock")
        self.before = git(self.ws, "rev-parse", "HEAD").stdout.strip()

    def hold(self):
        self.lock.write_bytes(b"foreign fixture bytes\n")

    def advance_remote(self):
        other = self.root / "other"
        git(self.root, "clone", str(self.remote), str(other))
        git(other, "config", "user.name", "Fixture")
        git(other, "config", "user.email", "fixture@example.com")
        (other / "incoming").write_text("remote advancement\n")
        git(other, "add", "incoming")
        git(other, "commit", "-m", "advance origin")
        git(other, "push", "origin", "main")
        return git(other, "rev-parse", "HEAD").stdout.strip()

    def test_no_lock_does_not_sleep_or_snapshot_and_merges_pinned_target(self):
        with mock.patch.object(self.stub, "InitialSyncInputs") as inputs, \
             mock.patch.object(self.stub, "run", wraps=self.stub.run) as command:
            self.assertEqual(self.stub.fetch_and_fast_forward_main(self.recovery), self.before)
        inputs.assert_not_called()
        self.assertEqual(self.clock.delays, [])
        merges = [call.args[0] for call in command.call_args_list if call.args[0][:2] == ["git", "merge"]]
        self.assertEqual(merges, [["git", "merge", "--ff-only", self.before]])

    def test_transient_wait_fast_forwards_behind_main_preserving_unrelated_dirt(self):
        target = self.advance_remote()
        (self.ws / "scripts/agent/task_ids.py").write_text("unrelated dirty content\n")
        (self.ws / "untracked with spaces").write_text("untouched\n")
        (self.ws / "foreign staged").write_text("foreign staged bytes\n")
        git(self.ws, "add", "foreign staged")
        staged = git(self.ws, "diff", "--cached", "--binary").stdout
        index = self.index.read_bytes()
        self.hold()
        def release(delay):
            self.clock.sleep(delay)
            self.assertEqual(self.index.read_bytes(), index)
            self.lock.unlink()  # Fixture holder releases only its own lock.
        self.recovery.sleep = release
        self.assertEqual(self.stub.fetch_and_fast_forward_main(self.recovery), target)
        self.assertEqual(self.clock.delays, [0.1])
        self.assertAlmostEqual(self.recovery.remaining, 9.9)
        self.assertEqual((self.ws / "incoming").read_text(), "remote advancement\n")
        self.assertEqual(git(self.ws, "diff", "--cached", "--binary").stdout, staged)
        self.assertEqual((self.ws / "untracked with spaces").read_text(), "untouched\n")
        self.assertEqual((self.ws / "scripts/agent/task_ids.py").read_text(), "unrelated dirty content\n")

    def test_persistent_wait_preserves_state_and_never_attempts_merge(self):
        self.advance_remote()
        self.hold()
        index = self.index.read_bytes()
        with mock.patch.object(self.stub, "run", wraps=self.stub.run) as command:
            with self.assertRaisesRegex(self.stub.StubError, "initial sync recovery exhausted.*10s invocation budget") as caught:
                self.stub.fetch_and_fast_forward_main(self.recovery)
        self.assertEqual(self.clock.now, 10)
        self.assertEqual(self.recovery.remaining, 0)
        self.assertEqual(self.index.read_bytes(), index)
        self.assertEqual(self.lock.read_bytes(), b"foreign fixture bytes\n")
        self.assertEqual(git(self.ws, "rev-parse", "HEAD").stdout.strip(), self.before)
        self.assertFalse(any(call.args[0][:2] == ["git", "merge"] for call in command.call_args_list))
        self.assertIn("no reservation", str(caught.exception))
        self.assertIn("lock owner unknown", str(caught.exception))

    def test_deadline_overshoot_interrupt_and_shared_stage_budget(self):
        for mode in ("deadline", "overshoot", "interrupt", "revalidation"):
            with self.subTest(mode=mode):
                self.hold()
                clock = FakeClock()
                recovery = self.stub.IndexLockRecovery(clock=clock.monotonic)
                recovery.remaining = 0.1
                def sleep(delay):
                    clock.sleep(delay + (1 if mode == "overshoot" else 0))
                    if mode == "interrupt":
                        raise KeyboardInterrupt()
                    self.lock.unlink()
                recovery.sleep = sleep
                def verify():
                    clock.now += 1
                if mode == "revalidation":
                    recovery.remaining = 0.5
                with self.assertRaises(KeyboardInterrupt if mode == "interrupt" else self.stub.StubError):
                    recovery.wait_before_initial_sync(self.lock, verify)
                self.assertEqual(recovery.remaining, 0)
        self.hold()
        self.recovery.sleep = lambda delay: (self.clock.sleep(delay), self.lock.unlink())
        self.stub.fetch_and_fast_forward_main(self.recovery)
        self.assertAlmostEqual(self.recovery.remaining, 9.9)
        self.recovery.sleep = self.clock.sleep
        failure = self.stub.CommandResult([], 128, "", f"fatal: Unable to create '{self.lock}': File exists\n")
        with mock.patch.object(self.stub, "run", return_value=failure):
            with self.assertRaisesRegex(self.stub.StubError, "exhausted"):
                self.recovery.stage(["README.md"])
        self.assertAlmostEqual(self.clock.now, 10)

    def test_changed_inputs_during_wait_refuse_before_merge(self):
        for mode in ("HEAD", "branch", "index", "tracked", "untracked", "target"):
            with self.subTest(mode=mode):
                # Each mutation is isolated in a fresh fixture.
                root = self.root / mode
                root.mkdir()
                ws, _ = init_repo_with_remote(root)
                self.stub.WORKSPACE = ws
                lock = ws / ".git/index.lock"
                lock.write_bytes(b"fixture\n")
                clock = FakeClock()
                def change(delay):
                    clock.sleep(delay)
                    lock.unlink()
                    if mode == "HEAD":
                        git(ws, "commit", "--allow-empty", "-m", "other writer")
                    elif mode == "branch":
                        git(ws, "checkout", "-b", "other")
                    elif mode == "index":
                        (ws / "other").write_text("staged\n")
                        git(ws, "add", "other")
                    elif mode == "tracked":
                        (ws / "README.md").write_text("changed\n")
                    elif mode == "untracked":
                        (ws / "new file").write_text("changed\n")
                    else:
                        git(ws, "update-ref", "-d", "refs/remotes/origin/main")
                recovery = self.stub.IndexLockRecovery(clock=clock.monotonic, sleep=change)
                with mock.patch.object(self.stub, "run", wraps=self.stub.run) as command:
                    with self.assertRaisesRegex(self.stub.StubError, "initial sync stopped"):
                        self.stub.fetch_and_fast_forward_main(recovery)
                self.assertFalse(any(c.args[0][:2] == ["git", "merge"] for c in command.call_args_list))

    def test_post_preflight_race_and_non_lock_failure_are_never_replayed(self):
        self.advance_remote()
        real_run = self.stub.run
        for mode in ("lock", "non-lock"):
            with self.subTest(mode=mode):
                merges = []
                def race(args, **kwargs):
                    if args[:2] == ["git", "merge"]:
                        merges.append(args)
                        if mode == "lock":
                            self.hold()
                        else:
                            raise self.stub.StubError("command failed (1): merge; permission denied")
                    return real_run(args, **kwargs)
                with mock.patch.object(self.stub, "run", side_effect=race):
                    with self.assertRaisesRegex(self.stub.StubError, "no merge replay"):
                        self.stub.fetch_and_fast_forward_main(self.recovery)
                self.assertEqual(len(merges), 1)
                self.assertEqual(self.clock.delays, [])
                if mode == "lock":
                    self.assertEqual(self.lock.read_bytes(), b"foreign fixture bytes\n")
                    self.lock.unlink()

    def test_zero_budget_and_non_lock_fetch_failure_never_merge(self):
        self.hold()
        self.recovery.remaining = 0
        with mock.patch.object(self.stub, "run", wraps=self.stub.run) as command:
            with self.assertRaisesRegex(self.stub.StubError, "exhausted"):
                self.stub.fetch_and_fast_forward_main(self.recovery)
        self.assertFalse(any(c.args[0][:2] == ["git", "merge"] for c in command.call_args_list))
        self.assertEqual(self.clock.delays, [])
        git(self.ws, "remote", "set-url", "origin", str(self.root / "missing.git"))
        with self.assertRaisesRegex(self.stub.StubError, "stopped at fetch.*command failed"):
            self.stub.fetch_and_fast_forward_main(self.recovery)
        self.assertEqual(self.clock.delays, [])
        self.assertEqual(self.lock.read_bytes(), b"foreign fixture bytes\n")

    def test_unobserved_merge_result_preserves_partial_effects_without_replay(self):
        target = self.advance_remote()
        real_run = self.stub.run
        merges = []
        def unobserved(args, **kwargs):
            result = real_run(args, **kwargs)
            if args[:2] == ["git", "merge"]:
                merges.append(args)
                (self.ws / "hook-side-effect").write_text("retained\n")
                raise UnicodeError("simulated observation failure after fast-forward/hook")
            return result
        with mock.patch.object(self.stub, "run", side_effect=unobserved):
            with self.assertRaisesRegex(self.stub.StubError, "partial effects.*observation failure"):
                self.stub.fetch_and_fast_forward_main(self.recovery)
        self.assertEqual(len(merges), 1)
        self.assertEqual(git(self.ws, "rev-parse", "HEAD").stdout.strip(), target)
        self.assertEqual((self.ws / "hook-side-effect").read_text(), "retained\n")
        self.assertEqual(self.clock.delays, [])

    def test_linked_worktree_uses_git_resolved_index(self):
        git(self.ws, "branch", "-m", "primary")
        linked = self.root / "linked worktree"
        git(self.ws, "worktree", "add", "-b", "main", str(linked))
        self.stub.WORKSPACE = linked
        index = Path(git(linked, "rev-parse", "--path-format=absolute", "--git-path", "index").stdout.strip())
        lock = index.with_name("index.lock")
        lock.write_text("fixture\n")
        self.recovery.sleep = lambda delay: (self.clock.sleep(delay), lock.unlink())
        self.stub.fetch_and_fast_forward_main(self.recovery)
        self.assertEqual(self.clock.delays, [0.1])
        self.assertTrue((linked / ".git").is_file())

    def test_supported_source_cli_persistent_lock_has_no_publication_effects(self):
        self.advance_remote()
        (self.ws / "AGENTS.md").write_text("# Isolated CLI fixture\n")
        (self.ws / "foreign staged").write_text("preserved\n")
        git(self.ws, "add", "foreign staged")
        index = self.index.read_bytes()
        channel = self.root / "channel"
        channel.mkdir()
        (channel / "context.json").write_text(json.dumps({
            "schemaVersion": 1, "origin": "initial-sync-fixture", "workspaceRoot": str(self.ws.resolve())
        }))
        marker = self.root / "hook-count"
        hook = self.ws / ".git/hooks/pre-commit"
        hook.write_text(f"#!/bin/sh\nprintf 'hook\\n' >> {shlex.quote(str(marker))}\n")
        hook.chmod(0o755)
        self.hold()
        env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(self.ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
        result = run([sys.executable, str(HARNESS_ROOT / "cli.py"), "create-task-stub", "epics/E9999-test-epic",
                      "new-task", "--title", "New Task", "--json"], cwd=self.ws, env=env)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("initial sync recovery exhausted", result.stderr)
        self.assertIn("no reservation", result.stderr)
        self.assertEqual(self.lock.read_bytes(), b"foreign fixture bytes\n")
        self.assertEqual(self.index.read_bytes(), index)
        self.assertEqual(git(self.ws, "rev-parse", "HEAD").stdout.strip(), self.before)
        self.assertFalse(marker.exists())
        self.assertFalse(list((self.ws / "epics/E9999-test-epic").glob("T*")))
        self.assertFalse((self.ws / "tmp/task-id-reservation-locks").exists())
        self.assertEqual(list(channel.glob("receipt-*.json")), [])

    def test_supported_source_cli_recovers_once_with_receipt_and_hook(self):
        self.advance_remote()
        channel = self.root / "channel"
        channel.mkdir()
        (channel / "context.json").write_text(json.dumps({
            "schemaVersion": 1, "origin": "initial-sync-fixture", "workspaceRoot": str(self.ws.resolve())
        }))
        (self.ws / "AGENTS.md").write_text("# Isolated CLI fixture\n")
        hook = self.ws / ".git/hooks/pre-commit"
        marker = self.root / "hook-count"
        hook.write_text(f"#!/bin/sh\nprintf 'hook\\n' >> {shlex.quote(str(marker))}\n")
        hook.chmod(0o755)
        self.hold()
        env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(self.ws),
               "PIVAN_TASK_CREATED_CHANNEL": str(channel),
               "PIVAN_TASK_CREATED_ORIGIN": "initial-sync-fixture"}
        cli = HARNESS_ROOT / "cli.py"
        process = subprocess.Popen(
            [sys.executable, str(cli), "create-task-stub", "epics/E9999-test-epic", "new-task",
             "--title", "New Task", "--json"], cwd=self.ws, env=env,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            first = process.stderr.readline()
            self.assertIn("initial sync: waiting", first)
            self.assertEqual(self.lock.read_bytes(), b"foreign fixture bytes\n")
            self.lock.unlink()
            stdout, stderr = process.communicate(timeout=30)
            self.assertEqual(process.returncode, 0, first + stderr)
        finally:
            if process.poll() is None:
                process.kill()
                process.communicate()
        payload = json.loads(stdout)
        self.assertEqual(payload["task_id"], "T0001")
        self.assertEqual(len(payload["attempts"]), 1)
        self.assertEqual(marker.read_text().splitlines(), ["hook"])
        receipts = list(channel.glob("receipt-*.json"))
        self.assertEqual(len(receipts), 1)
        receipt = json.loads(receipts[0].read_text())
        self.assertEqual(receipt["commit"], payload["commit"])
        self.assertEqual(receipt["eventId"], payload["commit"])
        self.assertEqual((channel / "sequence").read_text(), "1")
        self.assertEqual(git(self.ws, "rev-parse", "origin/main").stdout.strip(), payload["commit"])


if __name__ == "__main__":
    unittest.main()
