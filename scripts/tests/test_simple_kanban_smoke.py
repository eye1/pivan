"""Small protocol/setup checks for the provider-free rollback smoke transport."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

REPO = Path(__file__).resolve().parents[2]
DRIVER = REPO / "tools/pivan-harness/tests/fixtures/simple_kanban_rpc_driver.py"


class SimpleKanbanSmokeTests(unittest.TestCase):
    def test_probe_and_session_handshake_do_not_require_pi_tool_context(self):
        for session_backed in (False, True):
            with self.subTest(session_backed=session_backed), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                workspace = root / "scenario/ws"
                workspace.mkdir(parents=True)
                (workspace / "AGENTS.md").write_text("# Disposable simple Kanban rollback smoke\n")
                env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(workspace)}
                env.pop("PIVAN_TASK_PATH", None)
                command = [sys.executable, str(DRIVER), "--mode", "rpc"]
                if session_backed:
                    command += ["--session", str(root / "session.jsonl")]
                requests = [{"id": "one", "type": "set_session_name", "name": "Test"},
                            {"id": "two", "type": "get_state"},
                            {"id": "three", "type": "get_available_models"}]
                result = subprocess.run(command, input="".join(json.dumps(value) + "\n" for value in requests), env=env, capture_output=True, text=True, timeout=5)
                self.assertEqual(result.returncode, 0, result.stderr)
                responses = [json.loads(line) for line in result.stdout.splitlines()]
                self.assertEqual([value["id"] for value in responses], ["one", "two", "three"])
                self.assertTrue(all(value["success"] for value in responses))
                self.assertEqual(responses[1]["data"]["sessionName"], "Test")
                self.assertEqual(responses[2]["data"]["models"][0]["provider"], "fixture")
                self.assertFalse((root / "workers.jsonl").exists())

    def test_unmarked_workspace_refused_before_transcript_write(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "AGENTS.md").write_text("# Not the fixture\n")
            session = root / "session.jsonl"
            result = subprocess.run([sys.executable, str(DRIVER), "--session", str(session)], env={**os.environ, "PIVAN_WORKSPACE_ROOT": str(root)}, input="", capture_output=True, text=True, timeout=5)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(session.exists())


if __name__ == "__main__":
    unittest.main()
