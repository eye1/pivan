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

CODESIGN = 'test -e "${@: -1}" || exit 1\nprintf "%s\\n" "$*" >>"$STUB_ROOT/codesign-calls"\n'

FAILING_SLOW_NOTIFIER = f"""#!{sys.executable}
import json
import os
from pathlib import Path
import sys
import time

root = Path(os.environ['STUB_ROOT'])
with (root / 'notifications').open('a') as log:
    log.write(json.dumps([sys.argv[1:], sys.stdin.read()]) + '\\n')
deadline = time.monotonic() + 60
while not (root / 'release').exists() and time.monotonic() < deadline:
    time.sleep(0.02)
sys.exit(1)
"""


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
        self.executable(self.bin / "codesign", "#!/bin/bash\n" + CODESIGN)

    def executable(self, path, text):
        path.write_text(text)
        path.chmod(0o755)

    def install(self, *args):
        read_end, write_end = os.pipe()
        with os.fdopen(read_end, "rb") as descendants:
            try:
                result = subprocess.run(
                    ["/bin/bash", str(self.root / "install-prod.sh"), "--skip-build",
                     "--app-dir", str(self.root / "apps"), *args],
                    env={"PATH": f"{self.bin}:/usr/bin:/bin", "HOME": str(self.root), "STUB_ROOT": str(self.root)},
                    stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30,
                    pass_fds=(write_end,),
                )
            finally:
                os.close(write_end)
                (self.root / "release").touch()
            descendants.read()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((self.root / "apps/Pivan.app").is_dir())
        return result

    def lines(self, name):
        path = self.root / name
        return path.read_text().splitlines() if path.exists() else []

    def assert_signed(self):
        signing = [call for call in self.lines("codesign-calls") if f"--sign {IDENTITY}" in call]
        self.assertEqual(len(signing), 2)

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

    def test_no_notification_without_signing(self):
        self.executable(self.bin / "pivan-harness", FAILING_SLOW_NOTIFIER)
        for args in (("--sign", IDENTITY, "--no-sign"), ()):
            with self.subTest(args=args):
                self.install(*args)
                self.assertEqual(self.lines("notifications"), [])


if __name__ == "__main__":
    unittest.main()
