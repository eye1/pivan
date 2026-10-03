"""Failure diagnostics observe disposable state and preserve original failures."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from scripts.smoke_task_phase_separation import capture_failure_diagnostics, execute_logged, wait_for_qa_working


class PhaseProjectionReadiness(unittest.TestCase):
    def test_old_working_projection_cannot_satisfy_qa_readiness(self):
        lane = "Implementation"
        calls = []
        def bridge(command, text, *args):
            nonlocal lane
            calls.append((command, text))
            if command == "wait-for-text":
                self.assertEqual(args, (5000, "grid"))
                if text == "QA":
                    lane = "QA"  # Later watcher projection, not Working alone.
            else:
                self.assertEqual((command, text, lane), ("assert-text", "QA", "QA"))
        wait_for_qa_working(bridge, "grid")
        self.assertEqual(calls, [("wait-for-text", "Working"), ("wait-for-text", "QA"), ("assert-text", "QA")])

    def test_absent_qa_still_fails(self):
        def bridge(command, text, *_):
            if text == "QA":
                raise RuntimeError("QA not projected")
        with self.assertRaisesRegex(RuntimeError, "QA not projected"):
            wait_for_qa_working(bridge, "grid")


class SmokeFailureDiagnostics(unittest.TestCase):
    def test_failed_probe_does_not_skip_remaining_observations(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture, run = root / "fixture", root / "run"
            task = fixture / "workspace/epics/E9999-fixture/T0999-fixture"
            task.mkdir(parents=True)
            (fixture / "task-path").write_text(str(task))
            (fixture / "stage.json").write_text('{"stage":"phase-working"}')
            (task / "kanban.json").write_text(json.dumps({
                "currentLane": "QA", "substate": "Working",
                "scheduler": {"runState": "running", "piSessionPath": "private-session"},
            }))
            (task / "checklist.md").write_text("fixture checklist")
            calls = []
            def execute(argv, timeout):
                calls.append(argv[1])
                self.assertEqual(timeout, 20)
                if argv[1] == "assert-text":
                    raise RuntimeError("actual grid disagrees; see log")
                return '{"ok":true}'
            output = capture_failure_diagnostics(fixture, run, execute)
            data = json.loads(Path(output).read_text())
            self.assertEqual(data["savedTask"]["currentLane"], "QA")
            self.assertEqual(data["fixtureStage"]["stage"], "phase-working")
            self.assertNotIn("piSessionPath", data["savedWorker"])
            self.assertIn("diagnosticError", data["statusGrid"])
            self.assertEqual(calls, ["get-state", "get-dom-stats", "assert-text", "capture-self"])
            self.assertEqual((task / "checklist.md").read_text(), "fixture checklist")

    def test_command_failure_logs_argv_duration_status_and_output(self):
        with tempfile.TemporaryDirectory() as directory:
            log = Path(directory) / "commands.log"
            with patch("scripts.smoke_task_phase_separation.subprocess.run", return_value=
                       subprocess.CompletedProcess(["fixture"], 22, "observed grid", "failure detail")):
                with self.assertRaisesRegex(RuntimeError, "exit 22"):
                    execute_logged(["fixture"], log=log, environment={}, timeout=2)
            text = log.read_text()
            for expected in ('"argv": ["fixture"]', '"exitCode": 22', '"elapsedSeconds"', "observed grid", "failure detail"):
                self.assertIn(expected, text)

    def test_timeout_retains_partial_output_and_original_exception(self):
        with tempfile.TemporaryDirectory() as directory:
            log = Path(directory) / "commands.log"
            error = subprocess.TimeoutExpired(["fixture"], 2, output=b"partial stdout", stderr=b"partial stderr")
            with patch("scripts.smoke_task_phase_separation.subprocess.run", side_effect=error):
                with self.assertRaises(subprocess.TimeoutExpired) as caught:
                    execute_logged(["fixture"], log=log, environment={}, timeout=2)
            self.assertIs(caught.exception, error)
            self.assertIn("command-timeout", log.read_text())
            self.assertIn("partial stdoutpartial stderr", log.read_text())


if __name__ == "__main__":
    unittest.main()
