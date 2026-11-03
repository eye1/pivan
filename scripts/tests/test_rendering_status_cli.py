"""Exercise the real Bash wrapper without a GUI or network listener."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
IDENTITY = {"pid": 42, "workspaceRoot": "/fixture with spaces", "buildMode": "development",
            "devInstanceId": "t1520", "devPort": "15200", "devBridgePort": "18200", "commitSha": None}


class RenderingStatusCli(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="rendering cli ")
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name)
        self.about = self.path / "expected about.json"
        self.about.write_text(json.dumps({"result": {"about": IDENTITY}}))
        curl = self.path / "curl"
        curl.write_text("#!/bin/bash\nwhile [ $# -gt 0 ]; do\ncase \"$1\" in\n-o) out=$2; shift 2;;\n--data-binary) payload=$2; shift 2;;\n*) shift;;\nesac\ndone\nprintf '%s' \"$payload\" > \"$out\"\nprintf '%s' \"${TEST_HTTP_STATUS:-200}\"\n")
        curl.chmod(0o755)
        self.env = {**os.environ, "PATH": str(self.path) + os.pathsep + os.environ["PATH"]}
        for key in ("BASH_ENV", "ENV"):
            self.env.pop(key, None)

    def run_cli(self, *args, status="200"):
        return subprocess.run(["/bin/bash", str(ROOT / "scripts/dev_bridge.sh"), "get-rendering-status", *map(str, args)], env={**self.env, "TEST_HTTP_STATUS": status}, text=True, capture_output=True)

    def test_payload_defaults_explicit_bounds_and_identity(self):
        for duration in (None, 1, 1000):
            args = [self.about] + ([] if duration is None else [duration])
            result = self.run_cli(*args)
            self.assertEqual(0, result.returncode, result.stderr)
            self.assertEqual({"type": "get-rendering-status", "sampleMs": 250 if duration is None else duration,
                              "expectedIdentity": IDENTITY, "responseTimeoutMs": 10000}, json.loads(result.stdout))

    def test_invalid_duration_file_and_arity_never_post(self):
        for args in ([], [self.about, 0], [self.about, -1], [self.about, 1001], [self.about, "nan"],
                     [self.about, "1.5"], [self.about, ""], [self.about, "1", "extra"], [self.path / "missing"]):
            result = self.run_cli(*args)
            self.assertNotEqual(0, result.returncode)
            self.assertEqual("", result.stdout)
        for body in ("not json", "{}", "[]", "null", '{"result":null}'):
            self.about.write_text(body)
            result = self.run_cli(self.about)
            self.assertEqual(2, result.returncode, result.stderr)
            self.assertEqual("", result.stdout)

    def test_preserves_failure_bodies_and_nonzero_status(self):
        for status in ("409", "504"):
            result = self.run_cli(self.about, status=status)
            self.assertEqual(22, result.returncode)
            self.assertEqual(IDENTITY, json.loads(result.stdout)["expectedIdentity"])


if __name__ == "__main__":
    unittest.main()
