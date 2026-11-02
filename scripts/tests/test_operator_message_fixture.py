"""Raw source fixture contract; native code, not the fixture, owns saved counts."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

DRIVER = Path(__file__).resolve().parents[2] / "tools/pivan-harness/tests/fixtures/operator_messages_rpc_driver.py"


class OperatorMessageFixtureTests(unittest.TestCase):
    def test_native_preallocated_session_and_saved_message_kinds(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            workspace = root / "workspace"
            workspace.mkdir()
            (workspace / "AGENTS.md").write_text("# Disposable operator-message count smoke\n")
            home = root / "home"
            session = home / ".pi/agent/sessions/--workspace--/pivan-native.jsonl"
            requests = [
                {"type": "set_session_name", "name": "Synthetic"},
                {"type": "prompt", "message": "initial"},
                {"type": "prompt", "message": "image-only"},
                {"type": "prompt", "message": "Questionnaire answers: a b"},
                {"type": "compact"},
                {"type": "get_session_stats", "id": "stats"},
            ]
            result = subprocess.run(
                [sys.executable, str(DRIVER), "--session", str(session), "--mode", "rpc"],
                env={**os.environ, "HOME": str(home), "PIVAN_WORKSPACE_ROOT": str(workspace)},
                input="".join(json.dumps(request) + "\n" for request in requests),
                capture_output=True, text=True, timeout=10,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            responses = [json.loads(line) for line in result.stdout.splitlines()]
            stats = responses[-1]
            self.assertEqual(stats["id"], "stats")
            self.assertEqual(stats["data"]["sessionFile"], str(session.resolve()))
            self.assertNotIn("sessionUserMessageCount", stats["data"])
            records = [json.loads(line) for line in session.read_text().splitlines()]
            users = [entry for entry in records if entry["type"] == "message"]
            self.assertEqual(len(users), 3)
            self.assertEqual(users[1]["message"]["content"][0]["type"], "image")
            self.assertEqual(records[-1]["type"], "compaction")

    def test_unmarked_workspace_is_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "AGENTS.md").write_text("# Not a fixture\n")
            result = subprocess.run(
                [sys.executable, str(DRIVER)],
                env={**os.environ, "HOME": str(root / "home"), "PIVAN_WORKSPACE_ROOT": str(root)},
                input="", capture_output=True, text=True, timeout=10,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("disposable workspace", result.stderr)
            self.assertFalse((root / "home").exists())


if __name__ == "__main__":
    unittest.main()
