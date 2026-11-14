import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

from scripts import rust_ci_setup


class ResultObservationTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="pivan-rust-result-test-")
        self.addCleanup(self.temporary.cleanup)
        self.directory = Path(self.temporary.name)
        self.invocation = {"context": {"job": "fixture"}, "manager": {"pid": 123}}
        self.result = {"schema": rust_ci_setup.SCHEMA, "token": "owned-token",
                       **self.invocation, "outcome": "cancelled", "exit_status": -15}

    def observe_exit(self, result):
        def exited(_identity):
            if result is not None:
                rust_ci_setup.atomic_json(self.directory, "result.json", result)
            return False

        with mock.patch.object(rust_ci_setup, "verify_identity", side_effect=exited):
            return rust_ci_setup.wait_for_result(
                self.directory, "owned-token", self.invocation, time.monotonic() + 1)

    def test_result_published_during_supervisor_exit_observation_is_consumed(self):
        # macOS ps can outlive the supervisor after the first absent-result read.
        # The supervisor publishes only after reaping its child; its exit is not
        # evidence that the invocation-owned completion record is still absent.
        self.assertEqual(self.observe_exit(self.result), self.result)

    def test_exit_without_result_still_refuses(self):
        with self.assertRaisesRegex(RuntimeError, "supervisor exited without a result"):
            self.observe_exit(None)

    def test_result_published_at_exit_still_requires_owned_identity(self):
        for field, foreign in (("schema", 99), ("token", "foreign"),
                               ("context", {"job": "foreign"}), ("manager", {"pid": 456})):
            with self.subTest(field=field):
                (self.directory / "result.json").unlink(missing_ok=True)
                with self.assertRaisesRegex(RuntimeError, "invalid or foreign setup result"):
                    self.observe_exit({**self.result, field: foreign})


class CoordinatorProcessTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="pivan-rust-setup-test-")
        self.root = Path(self.temporary.name)
        self.runner_temp = self.root / "runner-temp"
        self.runner_temp.mkdir(mode=0o700)
        self.env_file = self.root / "github-env"
        self.env_file.touch(mode=0o600)
        self.env = os.environ.copy()
        self.fake_workspace = self.root / "checkout"
        (self.fake_workspace / "scripts").mkdir(parents=True)
        self.env.update({
            "RUNNER_TEMP": str(self.runner_temp),
            "GITHUB_ENV": str(self.env_file),
            "GITHUB_WORKSPACE": str(self.fake_workspace),
            "RUNNER_TRACKING_ID": "test-runner-tracking-id",
            "GITHUB_RUN_ID": "test-run-123",
            "GITHUB_RUN_ATTEMPT": "1",
            "GITHUB_JOB": "rust-checks",
            "PIVAN_CI_MATRIX_ID": "rust-build",
        })
        self.script = Path(rust_ci_setup.__file__).resolve()

    def tearDown(self):
        self.temporary.cleanup()

    def command(self, mode, *args, env=None, timeout=8):
        return subprocess.run([sys.executable, str(self.script), mode, *map(str, args)],
                              env=env or self.env, text=True, capture_output=True,
                              timeout=timeout, check=False)

    def write_child(self, name, body):
        path = self.root / name
        path.write_text(body, encoding="utf-8")
        return path

    def start(self, child):
        wrapper = self.fake_workspace / "scripts/prepare-ci-linux-deps.sh"
        wrapper.write_text(f"#!/bin/bash\nexec {shlex.quote(sys.executable)} {shlex.quote(str(child))}\n")
        result = self.command("start")
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        values = dict(line.split("=", 1) for line in self.env_file.read_text().splitlines())
        self.assertIn(f"::add-mask::{values['PIVAN_CI_SETUP_TOKEN']}", result.stdout)
        self.env.update(values)
        return result

    def wait_for(self, path, timeout=3):
        until = time.monotonic() + timeout
        while time.monotonic() < until:
            if path.exists():
                return
            time.sleep(0.01)
        self.fail(f"timed out waiting for {path.name}")

    def test_actual_process_overlap_and_success_barrier(self):
        dependency_started = self.root / "dependency-started"
        toolchain_started = self.root / "toolchain-started"
        both_started = self.root / "both-started"
        release = self.root / "release-dependency"
        cargo = self.root / "cargo-ran"
        child = self.write_child("dependency.py", f'''import pathlib, time
root = pathlib.Path({str(self.root)!r})
(root / "dependency-started").write_text(str(time.monotonic()))
limit = time.monotonic() + 4
while time.monotonic() < limit and not (root / "toolchain-started").exists():
    time.sleep(0.01)
if not (root / "toolchain-started").exists():
    raise SystemExit(21)
(root / "both-started").write_text("yes")
while time.monotonic() < limit and not (root / "release-dependency").exists():
    time.sleep(0.01)
(root / "dependency-finished").write_text(str(time.monotonic()))
raise SystemExit(0 if (root / "release-dependency").exists() else 22)
''')
        self.start(child)
        self.wait_for(dependency_started)
        # This is the Rust-action analogue. Both live operations must overlap
        # before either is released; the Cargo sentinel stays unreachable until join.
        action_started = time.monotonic()
        toolchain_started.write_text(str(action_started))
        self.wait_for(both_started)
        self.assertFalse(cargo.exists())
        time.sleep(0.12)  # controlled fake Rust toolchain/cache setup interval
        action_finished = time.monotonic()
        release.write_text("yes")
        joined = self.command("join")
        self.assertEqual(joined.returncode, 0, joined.stderr + joined.stdout)
        cargo.write_text("only-after-both-success")
        self.assertTrue(cargo.exists())
        self.assertIn("setup_total=", joined.stdout)
        dependency_elapsed = float((self.root / "dependency-finished").read_text()) - float(dependency_started.read_text())
        action_elapsed = action_finished - action_started
        candidate_elapsed = float((self.root / "dependency-finished").read_text()) - min(
            float(dependency_started.read_text()), action_started)
        sequential_fixture = dependency_elapsed + action_elapsed
        print(f"controlled setup fixture: dependency={dependency_elapsed:.3f}s action={action_elapsed:.3f}s "
              f"overlap-boundary={candidate_elapsed:.3f}s sequential-sum={sequential_fixture:.3f}s")

    def test_failed_dependency_status_blocks_cargo(self):
        cargo = self.root / "cargo-ran"
        child = self.write_child("failure.py", "raise SystemExit(17)\n")
        self.start(child)
        joined = self.command("join")
        self.assertEqual(joined.returncode, 1)
        self.assertIn("exit=17", joined.stdout)
        if joined.returncode == 0:
            cargo.write_text("bad")
        self.assertFalse(cargo.exists())

    def test_settlement_cancels_and_reaps_owned_process(self):
        marker = self.root / "long-child-started"
        child = self.write_child("long.py", f'''import pathlib, time
pathlib.Path({str(marker)!r}).write_text("yes")
while True: time.sleep(1)
''')
        self.start(child)
        self.wait_for(marker)
        started = time.monotonic()
        settled = self.command("settle", timeout=7)
        self.assertLess(time.monotonic() - started, 6)
        self.assertEqual(settled.returncode, 1, settled.stdout + settled.stderr)
        self.assertIn("outcome=cancelled", settled.stdout)

    def test_elapsed_setup_deadline_refuses_then_settles_owned_child(self):
        marker = self.root / "deadline-child-started"
        child = self.write_child("deadline.py", f'''import pathlib, time
pathlib.Path({str(marker)!r}).write_text("yes")
while True: time.sleep(1)
''')
        self.start(child)
        self.wait_for(marker)
        directory = Path(self.env["PIVAN_CI_SETUP_DIR"])
        launch_path = directory / "launch.json"
        launch = json.loads(launch_path.read_text())
        launch["package_deadline"] = float(launch["started_monotonic"]) + 0.1
        launch_path.write_text(json.dumps(launch))
        time.sleep(0.12)
        joined = self.command("join")
        self.assertEqual(joined.returncode, 1)
        self.assertIn("original 360-second deadline", joined.stderr)
        settled = self.command("settle", timeout=7)
        self.assertEqual(settled.returncode, 1, settled.stdout + settled.stderr)
        self.assertIn("outcome=cancelled", settled.stdout, settled.stderr or "settlement emitted no result")

    def test_foreign_token_and_malformed_result_fail_closed(self):
        child = self.write_child("success.py", "raise SystemExit(0)\n")
        self.start(child)
        directory = Path(self.env["PIVAN_CI_SETUP_DIR"])
        original = self.env["PIVAN_CI_SETUP_TOKEN"]
        altered = self.env.copy()
        altered["PIVAN_CI_SETUP_TOKEN"] = "foreign-token"
        self.assertNotEqual(self.command("join", env=altered).returncode, 0)
        self.wait_for(directory / "result.json")
        (directory / "result.json").write_text(json.dumps({"schema": 1, "token": "foreign"}))
        self.assertNotEqual(self.command("join").returncode, 0)
        self.env["PIVAN_CI_SETUP_TOKEN"] = original

    def test_missing_runner_tracking_identity_refuses_before_launch(self):
        child = self.write_child("must-not-run.py", "raise SystemExit(0)\n")
        env = self.env.copy()
        env.pop("RUNNER_TRACKING_ID")
        wrapper = self.fake_workspace / "scripts/prepare-ci-linux-deps.sh"
        wrapper.write_text(f"#!/bin/bash\nexec {shlex.quote(sys.executable)} {shlex.quote(str(child))}\n")
        result = self.command("start", env=env)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(any(self.runner_temp.iterdir()))


if __name__ == "__main__":
    unittest.main()
