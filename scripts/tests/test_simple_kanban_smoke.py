import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest

REPO = Path(__file__).resolve().parents[2]
DRIVER = REPO / "tools/pivan-harness/tests/fixtures/simple_kanban_rpc_driver.py"


class SimpleKanbanSmokeTests(unittest.TestCase):
    def test_ready_fixture_writes_one_contiguous_task_table(self):
        finalize = runpy.run_path(str(DRIVER.with_name("task_ready_fixture.py")))["finalize"]
        with tempfile.TemporaryDirectory() as tmp:
            epic = Path(tmp) / "E9999-test-epic"
            for slug in ("T0002-second", "T0001-first", "T0002-second"):
                finalize(epic / slug)
            lines = (epic / "INDEX.md").read_text().splitlines()
            self.assertEqual(lines[1:], [
                "",
                "| # | Slug | Progress | Status |",
                "|---|---|---|---|",
                "| T0001 | [first](T0001-first/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |",
                "| T0002 | [second](T0002-second/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |",
            ])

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
