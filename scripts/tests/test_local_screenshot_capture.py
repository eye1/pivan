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
            root = Path(temporary).resolve()
            workspace = root / "workspace Ü with spaces"
            task = workspace / "epics/E0005-test/T1180-test"
            task.mkdir(parents=True)
            (task / "checklist.md").write_text("task")
            binaries = root / "bin"
            binaries.mkdir()
            curl = binaries / "curl"
            curl.write_text(CURL_STUB)
            curl.chmod(0o755)
            log = root / "curl.log"
            env = dict(os.environ, PATH=str(binaries) + os.pathsep + os.environ["PATH"], CURL_LOG=str(log),
                       PIVAN_TASK_PATH=str(task), PIVAN_WORKSPACE_ROOT=str(workspace),
                       PIVAN_HARNESS_PYTHON=sys.executable)
            captures = []
            for _ in range(2):
                result = subprocess.run(["/bin/bash", str(ROOT / "scripts/capture_app_window.sh")], env=env, text=True, capture_output=True)
                self.assertEqual(result.returncode, 0, result.stderr)
                path = Path(result.stdout.strip())
                self.assertEqual(path.parent, workspace / "scratch.noindex/E0005/T1180/evidence/screenshots")
                self.assertEqual(path.suffix, ".png")
                captures.append(path)
            self.assertNotEqual(captures[0], captures[1])
            before = log.read_bytes()
            env["PIVAN_TASK_PATH"] = str(root / "foreign/epics/E0005-test/T1180-test")
            rejected = subprocess.run(["/bin/bash", str(SCRIPT)], env=env, text=True, capture_output=True)
            self.assertNotEqual(rejected.returncode, 0)
            self.assertEqual(rejected.stdout, "")
            self.assertEqual(log.read_bytes(), before)


SCRIPT = ROOT / "scripts/capture_app_window.sh"
CURL_STUB = "#!/usr/bin/env python3\n" + """import json, os, sys
with open(os.environ['CURL_LOG'], 'a') as log:
    log.write(' '.join(sys.argv[1:]) + '\\n')
if any(value.endswith('/health') for value in sys.argv):
    print(json.dumps({'captureSelf': True, 'mode': 'development'}))
else:
    request = json.loads(sys.argv[sys.argv.index('--data-binary') + 1])
    print(json.dumps({'ok': True, 'result': {'outputPath': request['out'], 'captureOwnerProcess': 'Pivan', 'pngSignatureOk': True}}))
"""


class CapturePortAndHelpTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        binaries = self.root / "bin"
        binaries.mkdir()
        curl = binaries / "curl"
        curl.write_text(CURL_STUB)
        curl.chmod(0o755)
        self.log = self.root / "curl.log"
        env = dict(os.environ, PATH=str(binaries) + os.pathsep + os.environ["PATH"],
                   CURL_LOG=str(self.log), PIVAN_HARNESS_PYTHON=sys.executable)
        for name in ("PIVAN_CAPTURE_BRIDGE_PORT", "PIVAN_DEV_BRIDGE_PORT", "PIVAN_PROD_BRIDGE_PORT"):
            env.pop(name, None)
        self.env = env

    def run_script(self, *args, **ports):
        env = dict(self.env, **ports)
        return subprocess.run(["/bin/bash", str(SCRIPT), *args], env=env, text=True, capture_output=True, cwd=self.root)

    def requested_ports(self):
        return {line.split("127.0.0.1:")[1].split("/")[0] for line in self.log.read_text().splitlines() if "127.0.0.1:" in line}

    def test_operator_wording(self):
        workspace = self.root / "workspace"
        foreign = self.root / "foreign/epics/E0005-test/T1180-test"
        workspace.mkdir()
        foreign.mkdir(parents=True)
        (foreign / "checklist.md").write_text("foreign task")
        result = self.run_script(PIVAN_TASK_PATH=str(foreign), PIVAN_WORKSPACE_ROOT=str(workspace))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("outside selected workspace", result.stderr)
        self.assertFalse(self.log.exists())

    def test_dev_port_alone_selects_that_instance_and_reports_it(self):
        out = self.root / "shot.png"
        result = self.run_script(str(out), PIVAN_DEV_BRIDGE_PORT="18895")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.requested_ports(), {"18895"})
        self.assertIn("captureBridgePort=18895", result.stderr)

    def test_window_owner_argument_does_not_replace_selector(self):
        out = self.root / "shot.png"
        result = self.run_script(str(out), "former window owner")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn('"selector"', self.log.read_text())
        self.assertNotIn("former window owner", self.log.read_text())
        result = self.run_script(str(out), "former window owner", ".task card")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('"selector": ".task card"', self.log.read_text())
        self.assertNotIn("former window owner", self.log.read_text())

    def test_explicit_capture_port_wins_over_dev_port(self):
        out = self.root / "shot.png"
        result = self.run_script(str(out), PIVAN_CAPTURE_BRIDGE_PORT="18900", PIVAN_DEV_BRIDGE_PORT="18895")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.requested_ports(), {"18900"})
        self.assertIn("captureBridgePort=18900", result.stderr)

    def test_dev_port_wins_over_prod_port(self):
        out = self.root / "shot.png"
        result = self.run_script(str(out), PIVAN_DEV_BRIDGE_PORT="18895", PIVAN_PROD_BRIDGE_PORT="18001")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.requested_ports(), {"18895"})

    def test_prod_port_is_used_without_capture_or_dev_port(self):
        out = self.root / "shot.png"
        result = self.run_script(str(out), PIVAN_PROD_BRIDGE_PORT="18001")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.requested_ports(), {"18001"})

    def test_help_prints_usage_without_request_or_file(self):
        for flag in ("--help", "-h"):
            with self.subTest(flag=flag):
                result = self.run_script(flag, PIVAN_DEV_BRIDGE_PORT="18895")
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn("Usage:", result.stdout)
                self.assertFalse(self.log.exists(), "help must not contact the bridge")
                self.assertEqual(list(self.root.glob("-*")), [])
                self.assertEqual(sorted(p.name for p in self.root.iterdir()), ["bin"])


if __name__ == "__main__":
    unittest.main()
