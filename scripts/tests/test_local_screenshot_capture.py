"""Capture path contract at the shell/bridge edge; real image/native proof is separate."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]


class LocalCaptureTests(unittest.TestCase):
    def test_default_is_unique_canonical_full_task_scratch(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            workspace = root / "workspace Ü with spaces"
            task = workspace / "epics/E0005-test/T1180-test"
            task.mkdir(parents=True)
            (task / "checklist.md").write_text("task")
            binaries = root / "bin"
            binaries.mkdir()
            curl = binaries / "curl"
            curl.write_text("#!/usr/bin/env python3\n" + """import json, sys
if any(value.endswith('/health') for value in sys.argv):
    print(json.dumps({'captureSelf': True, 'mode': 'development'}))
else:
    request = json.loads(sys.argv[sys.argv.index('--data-binary') + 1])
    print(json.dumps({'ok': True, 'result': {'outputPath': request['out'], 'captureOwnerProcess': 'Pivan', 'pngSignatureOk': True}}))
""")
            curl.chmod(0o755)
            env = dict(os.environ, PATH=str(binaries) + os.pathsep + os.environ["PATH"],
                       PIVAN_TASK_PATH=str(task), PIVAN_WORKSPACE_ROOT=str(workspace),
                       PIVAN_HARNESS_PYTHON=sys.executable)
            captures = []
            for _ in range(2):
                result = subprocess.run(["/bin/bash", str(ROOT / "scripts/capture_app_window.sh")], env=env, text=True, capture_output=True)
                self.assertEqual(result.returncode, 0, result.stderr)
                path = Path(result.stdout.strip())
                self.assertEqual(path.parent, workspace / "tmp/E0005/T1180/screenshots")
                self.assertEqual(path.suffix, ".png")
                captures.append(path)
            self.assertNotEqual(captures[0], captures[1])
            env["PIVAN_TASK_PATH"] = str(root / "foreign/epics/E0005-test/T1180-test")
            rejected = subprocess.run(["/bin/bash", str(ROOT / "scripts/capture_app_window.sh")], env=env, text=True, capture_output=True)
            self.assertNotEqual(rejected.returncode, 0)
            self.assertIn("outside selected workspace", rejected.stderr)
