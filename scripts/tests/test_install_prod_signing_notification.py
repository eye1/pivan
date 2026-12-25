import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[2] / "install-prod.sh"
MESSAGE = "Pivan is signing the app. Approve the macOS Keychain prompt if it appears."
IDENTITY = "Stub Identity"

CODESIGN = r'''#!/bin/bash
test -e "${@: -1}" || exit 1
printf "%s\n" "$*" >>"$STUB_ROOT/codesign-calls"
[ "$1" = --force ] || exit 0
case "${@: -1}" in
  */bin/node) step=node ;;
  *) step=app ;;
esac
if [ "$step" = "${STUB_HANG_AT:-}" ]; then
  echo "$$" >"$STUB_ROOT/hung-signing-pid"
  echo 'replacing existing signature' >&2
  exec /bin/sleep 8
fi
if [ "$step" = "${STUB_FAIL_AT:-}" ]; then
  echo 'signing stdout'
  echo 'signing error' >&2
  exit 124
fi
'''

NOTIFIER_SETUP = f"""#!{sys.executable}
import json
import os
from pathlib import Path
import sys
import time

root = Path(os.environ['STUB_ROOT'])
"""
RECORD_NOTIFICATION = """
with (root / 'notifications').open('a') as log:
    log.write(json.dumps([sys.argv[1:], sys.stdin.read()]) + '\\n')
"""
FAILING_SLOW_NOTIFIER = NOTIFIER_SETUP + RECORD_NOTIFICATION + """
deadline = time.monotonic() + 60
while not (root / 'release').exists() and time.monotonic() < deadline:
    time.sleep(0.02)
sys.exit(1)
"""
FAILING_RECORDING_NOTIFIER = NOTIFIER_SETUP + "time.sleep(0.25)\n" + RECORD_NOTIFICATION + "sys.exit(1)\n"


class InstallProdSigningNotificationTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="pivan signing ")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.bin = self.root / "bin"
        self.bin.mkdir()
        shutil.copy(SCRIPT, self.root / "install-prod.sh")
        node = self.root / "src-tauri/target/release/bundle/macos/Pivan.app/Contents/Resources/bundled-node/bin/node"
        node.parent.mkdir(parents=True)
        self.executable(node, "#!/bin/sh\n")
        self.executable(self.bin / "codesign", CODESIGN)

    def executable(self, path, text):
        path.write_text(text)
        path.chmod(0o755)

    def install(self, *args, expected_status=0, **stub_env):
        read_end, write_end = os.pipe()
        with os.fdopen(read_end, "rb") as descendants:
            try:
                result = subprocess.run(
                    ["/bin/bash", str(self.root / "install-prod.sh"), "--skip-build",
                     "--app-dir", str(self.root / "apps"), *args],
                    env={
                        "PATH": f"{self.bin}:/usr/bin:/bin", "HOME": str(self.root), "STUB_ROOT": str(self.root),
                        "PIVAN_HARNESS_PYTHON": sys.executable, **stub_env,
                    },
                    stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30,
                    pass_fds=(write_end,),
                )
                self.notifications_at_exit = self.lines("notifications")
            finally:
                os.close(write_end)
                (self.root / "release").touch()
            descendants.read()
        self.assertEqual(result.returncode, expected_status, result.stderr)
        self.assertEqual((self.root / "apps/Pivan.app").is_dir(), expected_status == 0)
        self.assertEqual(list((self.root / "apps").glob(".Pivan.app.install.*")), [])
        return result

    def lines(self, name):
        path = self.root / name
        return path.read_text().splitlines() if path.exists() else []

    def assert_signed(self):
        signing = [call for call in self.lines("codesign-calls") if f"--sign {IDENTITY}" in call]
        self.assertEqual(len(signing), 2)
        self.assertIn("--entitlements", signing[0])
        self.assertIn("--deep", signing[1])
        self.assertTrue(self.lines("codesign-calls")[2].startswith("--verify --deep --strict "))

    def test_slow_failing_notifier_gets_one_message_without_delaying_signing(self):
        self.executable(self.bin / "pivan-harness", FAILING_SLOW_NOTIFIER)
        self.install("--sign", IDENTITY)
        self.assert_signed()
        self.assertEqual(
            [json.loads(line) for line in self.lines("notifications")],
            [[["notify", "--stdin"], MESSAGE]],
        )

    def test_missing_notifier_does_not_stop_signing(self):
        result = self.install("--sign", IDENTITY)
        self.assert_signed()
        self.assertNotIn("pivan-harness", result.stderr)

    def test_unanswered_prompt_stops_either_signing_step(self):
        script = self.root / "install-prod.sh"
        source = script.read_text()
        self.assertIn("SIGNING_TIMEOUT_SECONDS=300\n", source)
        script.write_text(source.replace("SIGNING_TIMEOUT_SECONDS=300\n", "SIGNING_TIMEOUT_SECONDS=1\n"))
        self.executable(self.bin / "pivan-harness", FAILING_RECORDING_NOTIFIER)
        for step, label, calls in (("node", "bundled Node", 1), ("app", "Pivan app", 2)):
            with self.subTest(step=step):
                result = self.install("--sign", IDENTITY, expected_status=124, STUB_HANG_AT=step)
                self.assertIn("replacing existing signature", result.stderr)
                self.assertIn(f"Signing the {label} stopped", result.stderr)
                self.assertIn("likely reason", result.stderr)
                self.assertIn("Always Allow", result.stderr)
                self.assertIn("same command again", result.stderr)
                self.assertIn("rerun while at the Mac", result.stderr)
                with self.assertRaises(ProcessLookupError):
                    os.kill(int((self.root / "hung-signing-pid").read_text()), 0)
                self.assertEqual(len(self.lines("codesign-calls")), calls)
                notifications = [json.loads(line) for line in self.notifications_at_exit]
                stops = [(args, text) for args, text in notifications if text != MESSAGE]
                self.assertEqual(len(stops), 1)
                args, text = stops[0]
                self.assertEqual(args, ["notify", "--stdin"])
                self.assertIn(label, text)
                self.assertIn("Answer the macOS Keychain prompt", text)
                self.assertLessEqual(len(text.encode()), 256)
                (self.root / "notifications").unlink()
                (self.root / "codesign-calls").unlink()

    def test_signing_failure_keeps_output_and_status_without_timeout_notice(self):
        self.executable(self.bin / "pivan-harness", FAILING_SLOW_NOTIFIER)
        result = self.install("--sign", IDENTITY, expected_status=124, STUB_FAIL_AT="node")
        self.assertIn("signing stdout", result.stdout)
        self.assertIn("signing error", result.stderr)
        self.assertNotIn("Keychain", result.stderr)
        self.assertEqual(len(self.lines("codesign-calls")), 1)
        self.assertEqual([json.loads(line) for line in self.lines("notifications")], [[['notify', '--stdin'], MESSAGE]])

    def test_no_notification_without_signing(self):
        self.executable(self.bin / "pivan-harness", FAILING_SLOW_NOTIFIER)
        for args in (("--sign", IDENTITY, "--no-sign"), ()):
            with self.subTest(args=args):
                self.install(*args)
                self.assertEqual(self.lines("notifications"), [])


if __name__ == "__main__":
    unittest.main()
