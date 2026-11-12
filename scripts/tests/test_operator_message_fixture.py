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

    def test_optional_context_scenarios_preserve_correlation_and_never_call_a_provider(self):
        for control in ({"tokens": 50000}, {"tokens": None}, {"tokens": 0},
                        {"tokens": 300000, "partial": True}, {"mode": "error"}, {"mode": "timeout"}):
            with self.subTest(control=control), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                workspace = root / 'workspace'
                workspace.mkdir()
                (workspace / 'AGENTS.md').write_text('# Disposable operator-message count smoke\n')
                (workspace / 'context-control.json').write_text(json.dumps(control))
                requests = [{'type': command, 'id': command} for command in ('get_state', 'get_messages', 'get_session_stats')]
                requests.append({'type': 'prompt', 'id': 'prompt', 'message': 'context-compaction'})
                result = subprocess.run([sys.executable, str(DRIVER)],
                    env={**os.environ, 'HOME': str(root / 'home'), 'PIVAN_WORKSPACE_ROOT': str(workspace)},
                    input=''.join(json.dumps(r) + '\n' for r in requests), capture_output=True, text=True, timeout=10)
                self.assertEqual(result.returncode, 0, result.stderr)
                events = list(map(json.loads, result.stdout.splitlines()))
                responses = {r['id']: r for r in events if r['type'] == 'response'}
                self.assertEqual([r['type'] for r in events if r['type'].startswith('compaction_')], ['compaction_start', 'compaction_end'])
                self.assertGreater(responses['get_state']['data']['messageCount'], 0)
                self.assertEqual(responses['get_session_stats']['data']['contextUsage']['tokens'], control.get('tokens', 50000))
                if control.get('mode') == 'timeout':
                    self.assertNotIn('get_messages', responses)
                elif control.get('mode') == 'error':
                    self.assertFalse(responses['get_messages']['success'])
                else:
                    messages = responses['get_messages']['data']['messages']
                    self.assertEqual(bool(messages), control.get('tokens') != 0)
                    if control.get('partial'):
                        self.assertFalse(any(m['role'] == 'system' for m in messages))
                self.assertEqual(len((workspace / 'context-reads.jsonl').read_text().splitlines()), 4)

    def test_file_reads_emit_raw_origin_variants_with_distinct_actual_ids_and_exact_bytes(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            workspace = root / 'workspace'
            workspace.mkdir()
            (workspace / 'AGENTS.md').write_text('# Disposable operator-message count smoke\n')
            home = root / 'home'
            result = subprocess.run([sys.executable, str(DRIVER)],
                env={**os.environ, 'HOME': str(home), 'PIVAN_WORKSPACE_ROOT': str(workspace)},
                input=json.dumps({'type':'prompt', 'message':'file-reads'})+'\n', capture_output=True, text=True, timeout=10)
            self.assertEqual(result.returncode, 0, result.stderr)
            events = list(map(json.loads, result.stdout.splitlines()))
            starts = [event for event in events if event['type'] == 'tool_execution_start']
            ends = [event for event in events if event['type'] == 'tool_execution_end']
            self.assertEqual([event['args']['path'] for event in starts], ['docs/read rows.md', str(workspace / 'docs/read rows.md'), str(workspace / 'other/read rows.md')])
            self.assertEqual(len(set(event['toolCallId'] for event in starts)), 3)
            self.assertEqual([len(event['result']['content'][0]['text'].encode()) for event in ends], [3000,3000,6000])
            self.assertEqual(events[-1]['type'], 'agent_settled')
            saved = next((home / '.pi/agent/sessions').glob('*.jsonl'))
            records = list(map(json.loads, saved.read_text().splitlines()))
            self.assertEqual(len([r for r in records if r.get('message', {}).get('role') == 'toolResult']), 3)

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
