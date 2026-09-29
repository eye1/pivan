"""Completion smoke transport recovery must never replay a Start/action."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from scripts.smoke_task_completion import run_bridge


TIMEOUT = {"ok": False, "error": "command bridge-123-11 timed out after 11000ms"}
PASSED = {"ok": True, "result": {"ok": True}}
ASSERTION = {"ok": False, "result": {"ok": False, "error": "selector wait timed out"}}


def response(payload, code=22):
    return subprocess.CompletedProcess([], code, json.dumps(payload), "")


class CompletionSmokeBridgeTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.runner = patch("scripts.smoke_task_completion.subprocess.run").start()
        self.addCleanup(patch.stopall)

    def records(self):
        return [json.loads(line) for line in (self.root / "bridge.jsonl").read_text().splitlines()]

    def test_unacknowledged_observation_retries_once_and_retains_both_responses(self):
        self.runner.side_effect = [response(TIMEOUT), response(PASSED, 0)]
        self.assertEqual(run_bridge(self.root, {}, "wait-for-selector", ".target", "10000"), PASSED)
        self.assertEqual(self.runner.call_count, 2)
        self.assertEqual(self.runner.call_args_list[0], self.runner.call_args_list[1])
        self.assertEqual([row["code"] for row in self.records()], [22, 0])
        self.assertEqual([json.loads(row["stdout"]) for row in self.records()], [TIMEOUT, PASSED])

    def test_repeated_transport_timeout_stops_after_two_observations(self):
        self.runner.return_value = response(TIMEOUT)
        with self.assertRaises(RuntimeError):
            run_bridge(self.root, {}, "wait-for-selector", ".target", "10000")
        self.assertEqual(self.runner.call_count, 2)
        self.assertEqual(len(self.records()), 2)

    def test_no_action_is_replayed_even_if_unacknowledged(self):
        for action in ("click-selector", "dispatch", "send-pi-input", "set-input-value", "unknown"):
            with self.subTest(action=action):
                self.runner.reset_mock()
                self.runner.return_value = response(TIMEOUT)
                with self.assertRaises(RuntimeError):
                    run_bridge(self.root, {}, action, '.kanban-start-dialog button[type="submit"]')
                self.assertEqual(self.runner.call_count, 1)

    def test_returned_assertion_failure_is_not_retried(self):
        self.runner.return_value = response(ASSERTION)
        with self.assertRaises(RuntimeError):
            run_bridge(self.root, {}, "wait-for-selector", ".target", "10000")
        self.assertEqual(self.runner.call_count, 1)

    def test_other_transport_errors_are_not_retried(self):
        self.runner.return_value = response({"ok": False, "error": "connection refused"})
        with self.assertRaises(RuntimeError):
            run_bridge(self.root, {}, "get-about-info")
        self.assertEqual(self.runner.call_count, 1)

    def test_malformed_response_is_retained_without_retry(self):
        self.runner.return_value = subprocess.CompletedProcess([], 22, "not JSON", "connection failed")
        with self.assertRaises(json.JSONDecodeError):
            run_bridge(self.root, {}, "get-about-info")
        self.assertEqual(self.runner.call_count, 1)
        self.assertEqual(self.records()[0]["stderr"], "connection failed")

    def test_optional_assertion_preserves_its_negative_result_without_retry(self):
        self.runner.return_value = response(ASSERTION)
        self.assertEqual(run_bridge(self.root, {}, "assert-selector", ".choice", required=False), ASSERTION)
        self.assertEqual(self.runner.call_count, 1)

    def test_optional_assertion_transport_recovery_cannot_turn_a_negative_into_success(self):
        self.runner.side_effect = [response(TIMEOUT), response(ASSERTION)]
        self.assertEqual(run_bridge(self.root, {}, "assert-selector", ".choice", required=False), ASSERTION)
        self.assertEqual(self.runner.call_count, 2)

    def test_optional_assertion_cannot_treat_exhausted_transport_as_an_unchecked_choice(self):
        self.runner.return_value = response(TIMEOUT)
        with self.assertRaises(RuntimeError):
            run_bridge(self.root, {}, "assert-selector", ".choice", required=False)
        self.assertEqual(self.runner.call_count, 2)

    def test_successful_observation_needs_no_retry(self):
        self.runner.return_value = response(PASSED, 0)
        self.assertEqual(run_bridge(self.root, {}, "get-about-info"), PASSED)
        self.assertEqual(self.runner.call_count, 1)


if __name__ == "__main__":
    unittest.main()
