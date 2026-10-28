"""Commit-boundary proofs: real Git/hook behavior plus deterministic recovery timing."""

import json
import os
import subprocess
import sys
import textwrap
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from test_rh_create_task_stub import HARNESS_ROOT, FakeClock, git, init_repo_with_remote, load_stub_module


class TestCommitAcquisitionTrace(unittest.TestCase):
    def setUp(self):
        self.stub = load_stub_module()
        self.result = self.stub.CommandResult(
            ["git", "commit", "-m", "task"], 128, "",
            "fatal: Unable to create '.git/index.lock': File exists.\n",
        )
        self.events = [
            {"event": "version"}, {"event": "start"},
            {"event": "cmd_name", "name": "commit"},
            {"event": "region_enter", "category": "index", "label": "do_read_index"},
            {"event": "region_leave", "category": "index", "label": "do_read_index"},
            {"event": "error", "msg": self.result.stderr.strip()[7:]},
            {"event": "exit", "code": 128}, {"event": "atexit", "code": 128},
        ]

    def accepted(self, events):
        text = "\n".join(json.dumps({"sid": "commit", "thread": "main", **e}) for e in events)
        return self.stub.safe_commit_acquisition_trace(text, self.result)

    def test_requires_complete_native_read_only_boundary(self):
        self.assertTrue(self.accepted(self.events))
        for events in ([], self.events[1:], self.events[:-1], self.events[:-3] + self.events[-2:]):
            self.assertFalse(self.accepted(events))
        for event in (
            {"event": "child_start", "child_class": "hook"},
            {"event": "region_enter", "category": "hook", "label": "pre-commit"},
            {"event": "region_enter", "category": "index", "label": "refresh"},
            {"event": "region_enter", "category": "index", "label": "do_write_index"},
            {"event": "future_side_effect"}, {"event": "data", "key": "unknown"},
            {"event": "start", "thread": "other"},
            {"event": "cmd_name", "sid": "other", "name": "commit"},
        ):
            with self.subTest(event=event):
                self.assertFalse(self.accepted(self.events[:5] + [event] + self.events[5:]))
        for text in ("not json", "null", "{}", "[]"):
            self.assertFalse(self.stub.safe_commit_acquisition_trace(text, self.result))
        self.events[-3]["msg"] = "some other native failure"
        self.assertFalse(self.accepted(self.events))


class TestCommitRecovery(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix="commit boundary spaces ")
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.ws, _ = init_repo_with_remote(self.root)
        (self.ws / "owned").write_text("task content\n")
        git(self.ws, "add", "owned")
        self.base = git(self.ws, "rev-parse", "HEAD").stdout.strip()
        self.stub = load_stub_module()
        patch = mock.patch.object(self.stub, "WORKSPACE", self.ws)
        patch.start()
        self.addCleanup(patch.stop)
        self.clock = FakeClock()
        self.recovery = self.stub.IndexLockRecovery(clock=self.clock.monotonic, sleep=self.clock.sleep)
        self.args = ["git", "commit", "-m", "task-stub(T0001): create owned", "--only", "--", "owned"]
        self.lock = self.ws / ".git/index.lock"
        self.attempts = 0
        self.real_run = self.stub.run
        self.hook("printf 'hook\\n' >> hook-count\n")

    def hook(self, body):
        path = self.ws / ".git/hooks/pre-commit"
        path.write_text("#!/bin/sh\n" + body)
        path.chmod(0o755)

    def inject_lock(self, args, **kwargs):
        if args == self.args:
            self.attempts += 1
            if self.attempts == 1:
                self.lock.write_text("fixture-owned\n")
        return self.real_run(args, **kwargs)

    def commit(self):
        return self.stub.commit_with_recovery(self.args, ["owned"], self.recovery)

    def test_transient_real_acquisition_retries_before_hooks_exactly_once(self):
        def clear(delay):
            self.assertFalse((self.ws / "hook-count").exists())
            self.assertEqual(git(self.ws, "rev-parse", "HEAD").stdout.strip(), self.base)
            self.clock.sleep(delay)
            self.lock.unlink()  # Only the fixture removes its own lock.
        self.recovery.sleep = clear
        with mock.patch.object(self.stub, "run", side_effect=self.inject_lock):
            head = self.commit()
        self.assertEqual(self.attempts, 2)
        self.assertEqual(self.clock.delays, [0.1])
        self.assertEqual((self.ws / "hook-count").read_text(), "hook\n")
        self.assertEqual(git(self.ws, "rev-parse", "HEAD^").stdout.strip(), self.base)
        self.assertEqual(head, git(self.ws, "rev-parse", "HEAD").stdout.strip())
        self.assertEqual(git(self.ws, "show", "--format=", "--name-only", "HEAD").stdout.strip(), "owned")

    def test_staging_race_after_last_snapshot_cannot_contaminate_commit(self):
        def late_stage(args, **kwargs):
            if args == self.args:
                (self.ws / "unrelated").write_text("late staging\n")
                git(self.ws, "add", "unrelated")
            return self.real_run(args, **kwargs)
        with mock.patch.object(self.stub, "run", side_effect=late_stage):
            self.commit()
        self.assertEqual(git(self.ws, "show", "--format=", "--name-only", "HEAD").stdout.strip(), "owned")
        self.assertEqual(git(self.ws, "show", ":unrelated").stdout, "late staging\n")
        self.assertEqual(git(self.ws, "diff", "--cached", "--name-only").stdout.strip(), "unrelated")

    def test_git_resolved_linked_worktree_index(self):
        linked = self.root / "linked worktree"
        git(self.ws, "worktree", "add", "--detach", str(linked), "HEAD")
        self.ws = linked
        (linked / "owned").write_text("task content\n")
        git(linked, "add", "owned")
        self.lock = Path(git(linked, "rev-parse", "--path-format=absolute", "--git-path", "index").stdout.strip() + ".lock")
        def clear(delay):
            self.clock.sleep(delay)
            self.lock.unlink()
        self.recovery.sleep = clear
        with mock.patch.object(self.stub, "WORKSPACE", linked), \
             mock.patch.object(self.stub, "run", side_effect=self.inject_lock):
            self.commit()
        self.assertEqual(self.attempts, 2)
        self.assertEqual((linked / "hook-count").read_text(), "hook\n")

    def test_shared_stage_commit_budget_and_persistent_exhaustion(self):
        locked = self.stub.CommandResult([], 128, "", "fatal: Unable to create '.git/index.lock': File exists\n")
        with mock.patch.object(self.stub, "run", side_effect=[locked, self.stub.CommandResult([], 0, "", "")]):
            self.recovery.stage(["owned"])
        with mock.patch.object(self.stub, "run", side_effect=self.inject_lock):
            with self.assertRaisesRegex(self.stub.StubError, "10s invocation budget.*commit retries"):
                self.commit()
        self.assertAlmostEqual(self.clock.now, 10)
        self.assertEqual(self.recovery.remaining, 0)
        self.assertEqual(self.lock.read_text(), "fixture-owned\n")
        self.assertFalse((self.ws / "hook-count").exists())
        self.assertEqual(git(self.ws, "rev-parse", "HEAD").stdout.strip(), self.base)

    def test_no_retry_after_oversleep_or_slow_state_validation(self):
        for mode in ("oversleep", "slow-validation"):
            with self.subTest(mode=mode):
                self.attempts = 0
                self.clock.now = 0
                self.recovery.remaining = 10
                def wait(delay):
                    self.clock.sleep(11 if mode == "oversleep" else delay)
                self.recovery.sleep = wait
                original = self.stub.CommitInputs.verify
                calls = 0
                def verify(inputs):
                    nonlocal calls
                    calls += 1
                    original(inputs)
                    if calls == 2:
                        self.clock.now += 11
                with mock.patch.object(self.stub, "run", side_effect=self.inject_lock), \
                     mock.patch.object(self.stub.CommitInputs, "verify", verify):
                    with self.assertRaisesRegex(self.stub.StubError, "exhausted"):
                        self.commit()
                self.assertEqual(self.attempts, 1)

    def test_last_wait_mutation_refuses_cleanup_even_at_exhaustion(self):
        def mutate(delay):
            self.clock.sleep(11)
            (self.ws / "owned").write_text("concurrent final-wait change\n")
        self.recovery.sleep = mutate
        with mock.patch.object(self.stub, "run", side_effect=self.inject_lock):
            with self.assertRaisesRegex(self.stub.CommitSafetyError, "changed helper content"):
                self.commit()
        self.assertEqual(self.attempts, 1)
        self.assertEqual((self.ws / "owned").read_text(), "concurrent final-wait change\n")

    def test_interrupt_never_replays_or_deletes_lock(self):
        self.recovery.sleep = mock.Mock(side_effect=KeyboardInterrupt)
        with mock.patch.object(self.stub, "run", side_effect=self.inject_lock):
            with self.assertRaises(KeyboardInterrupt):
                self.commit()
        self.assertEqual(self.attempts, 1)
        self.assertTrue(self.lock.exists())

    def test_concurrent_inputs_refused_and_preserved(self):
        for mode in ("index", "helper", "HEAD", "ref"):
            with self.subTest(mode=mode):
                # Each mutation is permanent: rebuild the snapshot for each case.
                self.attempts = 0
                def mutate(delay):
                    self.clock.sleep(delay)
                    self.lock.unlink()
                    if mode == "index":
                        (self.ws / "unrelated").write_text("concurrent staging\n")
                        git(self.ws, "add", "unrelated")
                    elif mode == "helper":
                        (self.ws / "owned").write_text("concurrent helper edit\n")
                    elif mode == "HEAD":
                        tree = git(self.ws, "rev-parse", "HEAD^{tree}").stdout.strip()
                        new = git(self.ws, "commit-tree", tree, "-p", "HEAD", "-m", "concurrent").stdout.strip()
                        git(self.ws, "update-ref", "HEAD", new)
                    else:
                        git(self.ws, "symbolic-ref", "HEAD", "refs/heads/other")
                        git(self.ws, "update-ref", "HEAD", self.base)
                self.recovery.sleep = mutate
                with mock.patch.object(self.stub, "run", side_effect=self.inject_lock):
                    with self.assertRaisesRegex(self.stub.CommitSafetyError, "changed"):
                        self.commit()
                self.assertEqual(self.attempts, 1)
                self.assertFalse((self.ws / "hook-count").exists())
        self.assertEqual(git(self.ws, "show", ":unrelated").stdout, "concurrent staging\n")
        self.assertEqual((self.ws / "owned").read_text(), "concurrent helper edit\n")

    def test_hook_lock_looking_error_and_late_native_failure_are_never_replayed(self):
        for body in (
            "echo \"fatal: Unable to create '.git/index.lock': File exists\" >&2\nexit 128\n",
            # Git later fails its HEAD update after hooks have run.
            'printf fixture > .git/refs/heads/main.lock\n',
        ):
            with self.subTest(body=body):
                self.hook("printf 'hook\\n' >> hook-count\n" + body)
                with self.assertRaises(self.stub.CommitSafetyError):
                    self.commit()
                self.assertEqual(self.clock.delays, [])
        self.assertEqual((self.ws / "hook-count").read_text(), "hook\nhook\n")

    def test_success_with_lock_text_is_not_retried(self):
        self.hook('printf "hook\\n" >> hook-count\necho "index.lock File exists" >&2\n')
        self.commit()
        self.assertEqual((self.ws / "hook-count").read_text(), "hook\n")
        self.assertEqual(self.clock.delays, [])

    def test_missing_trace_non_lock_error_and_failure_after_actual_commit_are_refused(self):
        for mode in ("missing", "permission", "committed"):
            with self.subTest(mode=mode):
                def ambiguous(args, **kwargs):
                    if args != self.args:
                        return self.real_run(args, **kwargs)
                    self.attempts += 1
                    if mode == "committed":
                        self.real_run(args, **kwargs)
                    return self.stub.CommandResult(args, 128, "", (
                        "fatal: Permission denied\n" if mode == "permission" else
                        "fatal: Unable to create '.git/index.lock': File exists\n"
                    ))
                with mock.patch.object(self.stub, "run", side_effect=ambiguous):
                    with self.assertRaisesRegex(self.stub.CommitSafetyError, "no proven pre-hook"):
                        self.commit()
                self.assertEqual(self.clock.delays, [])
        self.assertEqual(self.attempts, 3)
        self.assertEqual((self.ws / "hook-count").read_text(), "hook\n")
        self.assertEqual(git(self.ws, "rev-parse", "HEAD^").stdout.strip(), self.base)


def cli_commit_fixture(root: Path, mode: str):
    """Supported source CLI with test-only subprocess-boundary fault injection.

    A test-only Popen seam redirects this workspace's commit payload, preserving
    the isolated supervisor and its settlement. The real CLI, runtime, hooks,
    publication and receipts run intact with real compatible
    Git selected once for this fixture invocation. Normal CLI/adapter suites
    retain per-command managed-tool policy coverage.
    No production retry/test flag or managed-tool configuration is changed.
    """
    ws, remote = init_repo_with_remote(root)
    (ws / "AGENTS.md").write_text("# Isolated CLI fixture\n")
    (ws / "unrelated-untracked").write_text("preserve untracked\n")
    tracked = ws / "scripts/agent/task_ids.py"
    tracked.write_text(tracked.read_text() + "\n# preserve unrelated tracked edit\n")
    hook = ws / ".git/hooks/pre-commit"
    body = "#!/bin/sh\nprintf 'hook\\n' >> hook-count\n"
    if mode == "hook":
        body += "echo \"fatal: Unable to create '.git/index.lock': File exists\" >&2\nexit 128\n"
    hook.write_text(body)
    hook.chmod(0o755)
    channel = root / "channel"
    channel.mkdir()
    (channel / "context.json").write_text(json.dumps({
        "schemaVersion": 1, "origin": "commit-cli-fixture", "workspaceRoot": str(ws.resolve()),
    }))
    injection = root / "injection"
    injection.mkdir()
    (root / "commit-payload.py").write_text(textwrap.dedent(r'''
        import os
        from pathlib import Path
        import subprocess
        import sys
        root = Path(os.environ["COMMIT_FIXTURE_ROOT"])
        ws = root / "ws"
        assert Path.cwd().resolve() == ws.resolve()
        assert "PIVAN_WORKSPACE_EFFECT_FD" not in os.environ
        assert sys.argv[1:3] == ["git", "commit"]
        mode = os.environ["COMMIT_FIXTURE_MODE"]
        marker = root / "commit-attempts"
        first = not marker.exists()
        lock = ws / ".git/index.lock"
        with marker.open("a") as output:
            output.write("commit\n")
        if first and mode in ("transient", "persistent", "concurrent"):
            with lock.open("x") as output:
                output.write("fixture-owned\n")
        result = subprocess.run(sys.argv[1:], text=True, capture_output=True)
        if first and mode in ("transient", "concurrent"):
            assert result.returncode == 128
            assert not (ws / "hook-count").exists()
            lock.unlink()  # This fixture removes only its own lock.
            if mode == "concurrent":
                (ws / "unrelated-staged").write_text("preserve concurrent staging\n")
                subprocess.run(["git", "add", "unrelated-staged"], cwd=ws, check=True,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                (ws / "README.md").write_text("preserve concurrent helper change\n")
        if first and mode == "ambiguous":
            assert result.returncode == 0
            result.returncode = 128
            result.stdout = ""
            result.stderr = "fatal: Unable to create '.git/index.lock': File exists\n"
        sys.stdout.write(result.stdout)
        sys.stderr.write(result.stderr)
        sys.exit(result.returncode)
        ''').lstrip())
    (injection / "sitecustomize.py").write_text(textwrap.dedent('''\
        import os
        from pathlib import Path
        import subprocess
        import sys
        original_popen = subprocess.Popen
        def popen(args, *positional, **kwargs):
            root = Path(os.environ["COMMIT_FIXTURE_ROOT"])
            # Replace only the actual Git commit payload. Keep the real isolated
            # supervisor, receipt/settlement and descriptor non-inheritance.
            if (isinstance(args, list) and len(args) >= 12
                    and args[5] == "executor" and args[10:12] == ["git", "commit"]
                    and Path(kwargs.get("cwd", ".")).resolve() == (root / "ws").resolve()):
                args = [*args[:10], sys.executable, "-I", "-B",
                        str(root / "commit-payload.py"), *args[10:]]
            return original_popen(args, *positional, **kwargs)
        subprocess.Popen = popen
        '''))
    env = {**os.environ, "PYTHONPATH": str(injection), "PYTHONDONTWRITEBYTECODE": "1",
           "COMMIT_FIXTURE_ROOT": str(root), "COMMIT_FIXTURE_MODE": mode,
           "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
    command = [sys.executable, str(HARNESS_ROOT / "tests/fixtures/fixture_git_cli.py"), str(HARNESS_ROOT),
               "--workspace", str(ws),
               "create-task-stub", "epics/E9999-test-epic", "new-task", "--title", "New Task", "--json"]
    result = subprocess.run(command, cwd=ws, env=env, text=True, capture_output=True)
    (root / "stdout.log").write_text(result.stdout)
    (root / "stderr.log").write_text(result.stderr)
    assert (root / "commit-attempts").exists(), result.stdout + result.stderr
    evidence = {
        "mode": mode, "returncode": result.returncode,
        "commit_attempts": len((root / "commit-attempts").read_text().splitlines()),
        "hook_count": len((ws / "hook-count").read_text().splitlines()) if (ws / "hook-count").exists() else 0,
        "receipts": len(list(channel.glob("receipt-*.json"))),
        "remote_commits": int(git(ws, "rev-list", "--count", "origin/main").stdout),
        "local_commits": int(git(ws, "rev-list", "--count", "HEAD").stdout),
        "lock_retained": (ws / ".git/index.lock").exists(),
        "task_retained": (ws / "epics/E9999-test-epic/T0001-new-task/checklist.md").is_file(),
    }
    (root / "evidence.json").write_text(json.dumps(evidence, indent=2) + "\n")
    return ws, result, evidence


class TestSupportedCLICommitRecovery(unittest.TestCase):
    def test_publication_receipt_and_cleanup_boundaries(self):
        for mode in ("transient", "persistent", "hook", "concurrent", "ambiguous"):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory(prefix="CLI commit spaces ") as name:
                ws, result, evidence = cli_commit_fixture(Path(name), mode)
                self.assertEqual((ws / "unrelated-untracked").read_text(), "preserve untracked\n")
                self.assertTrue((ws / "scripts/agent/task_ids.py").read_text().endswith("# preserve unrelated tracked edit\n"))
                self.assertTrue(evidence["task_retained"])
                if mode == "transient":
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(evidence["commit_attempts"], 2)
                    self.assertEqual(evidence["receipts"], 1)
                    self.assertEqual(evidence["remote_commits"], 2)
                    self.assertEqual(evidence["hook_count"], 1)
                    payload = json.loads(result.stdout)
                    self.assertEqual(payload["commit"], git(ws, "rev-parse", "origin/main").stdout.strip())
                    self.assertEqual(len(payload["attempts"]), 1)
                else:
                    self.assertNotEqual(result.returncode, 0)
                    self.assertEqual(result.stdout, "")
                    self.assertEqual(evidence["receipts"], 0)
                    self.assertEqual(evidence["remote_commits"], 1)
                    self.assertIn("retained for inspection", result.stderr)
                    self.assertEqual(evidence["hook_count"], 1 if mode in ("hook", "ambiguous") else 0)
                    self.assertEqual(evidence["local_commits"], 2 if mode == "ambiguous" else 1)
                    if mode == "persistent":
                        self.assertIn("recovery exhausted", result.stderr)
                        self.assertIn("incomplete task-stub cleanup", result.stderr)
                        self.assertEqual((ws / ".git/index.lock").read_text(), "fixture-owned\n")
                    else:
                        self.assertEqual(evidence["commit_attempts"], 1)
                        self.assertIn("cleanup not attempted", result.stderr)
                    if mode == "concurrent":
                        self.assertEqual(git(ws, "show", ":unrelated-staged").stdout, "preserve concurrent staging\n")
                        self.assertEqual((ws / "README.md").read_text(), "preserve concurrent helper change\n")


if __name__ == "__main__":
    unittest.main()
