import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

DRIVER = Path(__file__).resolve().parents[1] / "fixtures/guided_prompt_capture_rpc_driver.py"
spec = importlib.util.spec_from_file_location("guided_prompt_capture", DRIVER)
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)


class PromptCaptureTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="capture spaces '")
        self.root = Path(self.temporary.name).resolve()
        self.workspace = self.root / "scenario/ws"
        self.workspace.mkdir(parents=True)
        (self.workspace / "AGENTS.md").write_text(fixture.MARKER)
        (self.workspace / "epics").mkdir()
        self.run = self.root / "app"
        (self.run / "home").mkdir(parents=True)
        (self.run / "tmp").mkdir()
        self.session = self.run / "home/session.jsonl"
        self.env = {"HOME": str(self.run / "home"), "TMPDIR": str(self.run / "tmp"),
                    "PIVAN_WORKSPACE_ROOT": str(self.workspace)}

    def tearDown(self):
        self.temporary.cleanup()

    def invoke(self, requests, **limits):
        events = []
        raw = b"".join((json.dumps(request, ensure_ascii=False) + "\n").encode() for request in requests)
        with patch.dict(os.environ, self.env, clear=True), patch.dict(fixture.__dict__, limits), \
                patch("subprocess.run", side_effect=AssertionError("no helper/provider call")), \
                patch("subprocess.Popen", side_effect=AssertionError("no process execution")):
            result = fixture.run_rpc(["--session", str(self.session)], io.BytesIO(raw), events.append)
        return result, events

    def records(self):
        return [json.loads(path.read_text()) for path in sorted((self.run / "captures").glob("*/request-*.json"))]

    def test_startup_captures_append_arguments_and_only_the_guidance_digest(self):
        args = ["--session", str(self.session), "--append-system-prompt", "skill path",
                "--append-system-prompt", "shared text", "--unrelated", "not captured"]
        guidance = "fixture bytes — complete\n"
        encoded = guidance.encode("utf-8")
        for supplied in (True, False):
            with self.subTest(supplied=supplied), patch.dict(os.environ, self.env, clear=True):
                if supplied:
                    os.environ["PIVAN_STARTUP_TASK_GUIDANCE"] = guidance
                self.assertEqual(fixture.run_rpc(args, io.BytesIO(b""), lambda event: None), 0)
                self.assertNotIn("PIVAN_STARTUP_TASK_GUIDANCE", os.environ)
        paths = (self.run / "captures").glob("*/startup.json")
        rows = [json.loads(path.read_text()) for path in paths]
        self.assertCountEqual(rows, [
            {"sessionPath": str(self.session), "appendSystemPrompts": ["skill path", "shared text"],
             "taskGuidanceBytes": size, "taskGuidanceSha256": digest}
            for size, digest in [(len(encoded), hashlib.sha256(encoded).hexdigest()), (0, None)]
        ])
        self.assertEqual(self.records(), [])

    def test_exact_payload_correlation_and_settlement_without_channel(self):
        request = {"type": "prompt", "id": "rpc-1", "message": "literal `{{hello}}`\n$not_shell\nUnicode: café",
                   "images": [{"type": "image", "mimeType": "image/png", "data": "AAECAw=="}],
                   "streamingBehavior": "followUp", "extra": {"preserve": [1, True, None]}}
        before = (self.workspace / "AGENTS.md").read_bytes()
        result, events = self.invoke([request])
        self.assertEqual(result, 0)
        record, = self.records()
        self.assertEqual(record["request"], request)
        self.assertEqual(record["schemaVersion"], 1)
        self.assertEqual(record["requestId"], "rpc-1")
        self.assertEqual(record["sessionPath"], str(self.session))
        self.assertEqual(record["sequence"], 1)
        self.assertEqual([event["type"] for event in events], ["response", "agent_start", "agent_end", "agent_settled"])
        self.assertTrue(events[0]["success"])
        self.assertEqual((self.workspace / "AGENTS.md").read_bytes(), before)
        self.assertEqual(list((self.workspace / "epics").iterdir()), [])
        for path in (self.run / "captures").rglob("*"):
            self.assertEqual(path.stat().st_mode & 0o077, 0)

    def test_live_startup_settlement_waits_for_post_prompt_listener_snapshot(self):
        result, events = self.invoke([
            {"type": "get_state", "id": "preferences"},
            {"type": "prompt", "id": "initial", "message": "one investment"},
            {"type": "get_commands", "id": "unrelated"},
            {"type": "get_state", "id": "listeners-attached"},
            {"type": "prompt", "id": "follow-up", "message": "inert"},
        ])
        self.assertEqual(result, 0)
        self.assertEqual([event["type"] for event in events[:4]], ["response"] * 4)
        self.assertEqual(events[3]["id"], "listeners-attached")
        self.assertEqual([event["type"] for event in events[4:7]],
                         ["agent_start", "agent_end", "agent_settled"])
        self.assertEqual(events[7]["id"], "follow-up")
        self.assertEqual([event["type"] for event in events[8:]],
                         ["agent_start", "agent_end", "agent_settled"])
        self.assertEqual(len(self.records()), 2)

    def test_commands_are_inert_and_present_channel_stays_unchanged(self):
        channel = self.run / "channel"
        channel.mkdir()
        (channel / "context.json").write_text('{"synthetic":true}')
        self.env.update(PIVAN_TASK_CREATED_CHANNEL=str(channel), PIVAN_TASK_START_CHANNEL=str(channel),
                        PIVAN_TASK_SUCCESSOR_CHANNEL=str(channel), PIVAN_TASK_CREATE_SESSION_CHANNEL=str(channel))
        messages = ["finalize", "complete", "replay", "Questionnaire answers:\n1. yes", "pivan-harness task-start /synthetic", "delegate defaults"]
        result, _ = self.invoke([{"type": "prompt", "message": message} for message in messages])
        self.assertEqual(result, 0)
        records = self.records()
        self.assertEqual([row["request"]["message"] for row in records], messages)
        self.assertEqual([row["sequence"] for row in records], list(range(1, len(messages) + 1)))
        self.assertTrue(all(row["requestId"] is None for row in records))
        self.assertEqual([p.name for p in channel.iterdir()], ["context.json"])
        self.assertEqual((channel / "context.json").read_text(), '{"synthetic":true}')

    def test_independent_sessions_and_resumed_process_never_overwrite(self):
        for name in ("first", "second", "first"):
            self.session = self.run / "home" / (name + ".jsonl")
            self.assertEqual(self.invoke([{"type": "prompt", "id": "same", "message": name}])[0], 0)
        records = self.records()
        self.assertEqual(len(records), 3)
        self.assertEqual(len({row["captureSessionId"] for row in records}), 3)
        self.assertEqual(len({row["sessionPath"] for row in records}), 2)

    def test_write_failure_never_acknowledges_capture(self):
        original = fixture.private_json
        def fail_request(path, value):
            if path.name.startswith("request-"):
                raise OSError("synthetic full disk")
            return original(path, value)
        with patch.object(fixture, "private_json", side_effect=fail_request):
            result, events = self.invoke([{"type": "prompt", "id": "failed", "message": "never publish"}])
        self.assertEqual(result, 1)
        self.assertFalse(events[0]["success"])
        self.assertEqual(events[0]["id"], "failed")
        self.assertEqual(events[-1]["type"], "agent_settled")
        self.assertEqual(self.records(), [])

    def test_count_and_total_byte_limits_reject_without_truncation(self):
        for limits in ({"MAX_PROMPTS": 1}, {"MAX_SESSION_BYTES": 1}):
            with self.subTest(limits=limits):
                before = len(self.records())
                result, events = self.invoke([{"type": "prompt", "message": "one"}, {"type": "prompt", "message": "two"}], **limits)
                self.assertEqual(result, 1)
                self.assertTrue(any(event.get("success") is False for event in events))
                self.assertEqual(len(self.records()) - before, 1 if "MAX_PROMPTS" in limits else 0)

    def test_envelope_overflow_and_partial_write_failure_are_not_success(self):
        self.session.write_text('{}\n')
        result, events = self.invoke([{"type": "prompt", "message": "payload"}], MAX_CAPTURE_BYTES=10)
        self.assertEqual(result, 1)
        self.assertFalse(events[0]["success"])
        self.assertEqual(self.records(), [])
        with patch.object(fixture.os, "fsync", side_effect=OSError("synthetic disk error")):
            with self.assertRaises(OSError):
                fixture.private_json(self.run / "partial.json", {"synthetic": True})
        self.assertFalse((self.run / "partial.json").exists())
        self.assertEqual(list(self.run.glob("*.pending")), [])

    def test_wire_overflow_malformed_and_nonfinite_input_fail_closed(self):
        for raw in (b"x" * (fixture.MAX_REQUEST_BYTES + 1), b"not json\n", b"[]\n",
                    b'{"type":"prompt","value":NaN}\n', b'\xff\n'):
            with self.subTest(size=len(raw)):
                events = []
                with patch.dict(os.environ, self.env, clear=True):
                    result = fixture.run_rpc([], io.BytesIO(raw), events.append)
                self.assertEqual(result, 1)
                self.assertFalse(events[0]["success"])
                self.assertEqual(events[-1]["type"], "agent_settled")
        self.assertEqual(self.records(), [])
        with self.assertRaises((TypeError, ValueError)):
            fixture.private_json(self.run / "nonserializable.json", {"value": object()})
        self.assertFalse((self.run / "nonserializable.json").exists())

    def test_session_limit_and_unsafe_paths(self):
        with patch.dict(os.environ, self.env, clear=True), patch.object(fixture, "MAX_SESSIONS", 1):
            fixture.capture_directory(self.run)
            with self.assertRaisesRegex(ValueError, "session count"):
                fixture.capture_directory(self.run)
        with patch.dict(os.environ, self.env, clear=True):
            with self.assertRaisesRegex(ValueError, "inside isolated HOME"):
                fixture.session_path(["--session", str(self.workspace / "escape.jsonl")], self.run / "home")
            (self.workspace / "alias").symlink_to(self.run)
            with self.assertRaisesRegex(ValueError, "symlinked"):
                fixture.admitted_paths()

    def test_capture_and_session_symlinks_are_rejected(self):
        external = self.root / "external"
        external.mkdir()
        (self.run / "captures").symlink_to(external)
        with self.assertRaisesRegex(ValueError, "private"):
            fixture.capture_directory(self.run)
        self.session.symlink_to(external / "session.jsonl")
        with self.assertRaises(ValueError):
            fixture.session_path(["--session", str(self.session)], self.run / "home")
        target = external / "sentinel"
        target.write_text("unchanged")
        alias = self.run / "record.json"
        alias.symlink_to(target)
        with self.assertRaises(OSError):
            fixture.private_json(alias, {"value": "overwrite"})
        self.assertEqual(target.read_text(), "unchanged")
        self.assertEqual(list(external.iterdir()), [target])

    def test_metadata_and_model_preferences_still_settle(self):
        result, events = self.invoke([{"type": kind, **fields} for kind, fields in [
            ("set_session_name", {"name": "Capture test"}), ("set_model", {}),
            ("set_thinking_level", {"level": "high"}), ("get_state", {}),
            ("get_available_models", {}), ("get_available_thinking_levels", {}),
            ("get_messages", {}), ("get_commands", {}), ("get_session_stats", {}), ("abort", {})]])
        self.assertEqual(result, 0)
        self.assertTrue(all(event["success"] for event in events))
        self.assertEqual(events[3]["data"]["sessionName"], "Capture test")
        self.assertEqual(events[3]["data"]["thinkingLevel"], "high")
        self.assertEqual(self.records(), [])

    def test_actual_process_scaffold_and_rpc_leave_git_and_operation_state_unchanged(self):
        root = self.root / "prepared"
        prepared = subprocess.run([sys.executable, str(DRIVER), "--prepare", str(root)],
                                  capture_output=True, text=True, check=True)
        workspace = Path(prepared.stdout.strip())
        run = root / "app"
        (run / "home").mkdir(parents=True)
        (run / "tmp").mkdir()
        env = {**os.environ, "HOME": str(run / "home"), "TMPDIR": str(run / "tmp"), "PIVAN_WORKSPACE_ROOT": str(workspace)}
        def git(*args):
            return subprocess.run(["git", "-C", str(workspace), *args], check=True, capture_output=True).stdout
        before = git("rev-parse", "HEAD")
        result = subprocess.run([sys.executable, str(DRIVER)], input='{"type":"prompt","message":"complete"}\n',
                                env=env, text=True, capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(git("rev-parse", "HEAD"), before)
        self.assertEqual(git("status", "--porcelain"), b"")
        self.assertEqual(list(workspace.glob("epics/*/T*")), [])
        self.assertEqual(list(workspace.glob(".pivan/*")), [])
        self.assertFalse((root / "implementation.jsonl").exists())


if __name__ == "__main__":
    unittest.main()
