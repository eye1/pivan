import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[2] / "install.sh"
LATEST = "https://api.github.com/repos/eye1/pivan/releases/latest"
DOWNLOADS = "https://github.com/eye1/pivan/releases/download/v1.2.3/"
ASSET = "Install.Pivan_1.2.3_aarch64.pkg"
PACKAGE = b"offline installer fixture"
DIGEST = hashlib.sha256(PACKAGE).hexdigest()
TOOLS = ("uname", "sysctl", "pgrep", "curl", "shasum", "sudo", "installer", "brew", "open")

FAKE_TOOLS = r"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys

name, *args = sys.argv[1:]
root = Path(os.environ['FAKE_ROOT'])
with (root / 'calls').open('a') as log:
    log.write(json.dumps([name, *args]) + '\n')
if name == 'uname' and args == ['-s']:
    print(os.environ.get('FAKE_SYSTEM', 'Darwin'))
elif name == 'sysctl' and args == ['-n', 'hw.optional.arm64']:
    print(os.environ.get('FAKE_ARM64', '1'))
elif name == 'pgrep' and args == ['-x', 'Pivan']:
    sys.exit(0 if (root / 'running').exists() else 1)
elif name == 'curl':
    url = args[-1]
    routes = json.loads((root / 'routes').read_text())
    if url not in routes or not (root / routes[url]).is_file():
        sys.exit(22)
    shutil.copyfile(root / routes[url], args[args.index('-o') + 1])
elif name == 'shasum' and args[:2] == ['-a', '256']:
    print(hashlib.sha256(Path(args[2]).read_bytes()).hexdigest() + '  ' + args[2])
    if os.environ.get('FAKE_STARTS_DURING_DOWNLOAD'):
        (root / 'running').touch()
elif name == 'sudo' and args[0] == 'installer':
    assert sys.stdin.buffer.read() == b''
    os.execv(root / 'bin' / 'installer', args)
elif name == 'installer' and args[0] == '-pkg' and args[2:] == ['-target', '/']:
    assert Path(args[1]).read_bytes() == (root / 'package').read_bytes()
    sys.exit(int(os.environ.get('FAKE_INSTALL_STATUS', '0')))
else:
    sys.exit('unexpected tool invocation: ' + name)
"""

BREW_FALLBACK = """
function [ {
  if [[ "$#" = 3 && "$1" = -x && "$2" = /opt/homebrew/bin/brew ]]; then
    [[ "${FAKE_STANDARD_BREW:-}" = 1 ]]
  else
    builtin [ "$@"
  fi
}
"""


class InstallScriptTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="pivan installer ")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.work = self.root / "work"
        self.bin = self.root / "bin"
        for directory in (self.work, self.bin):
            directory.mkdir()
        tools = self.root / "fake_tools.py"
        tools.write_text(FAKE_TOOLS)
        for name in TOOLS:
            stub = self.bin / name
            stub.write_text('#!/bin/sh\nexec "$FAKE_PYTHON" "$FAKE_TOOLS" "${0##*/}" "$@"\n')
            stub.chmod(0o755)
        bash_env = self.root / "bash-env"
        bash_env.write_text(BREW_FALLBACK)
        self.env = {
            "PATH": f"{self.bin}:/usr/bin:/bin",
            "TMPDIR": str(self.work),
            "BASH_ENV": str(bash_env),
            "FAKE_PYTHON": sys.executable,
            "FAKE_TOOLS": str(tools),
            "FAKE_ROOT": str(self.root),
        }
        (self.root / "routes").write_text(json.dumps({
            LATEST: "latest.json",
            DOWNLOADS + ASSET: "package",
            DOWNLOADS + ASSET + ".sha256": "sidecar",
        }))
        self.sidecar = self.root / "sidecar"
        self.sidecar.write_text(f"{DIGEST}  {ASSET}\n")
        (self.root / "package").write_bytes(PACKAGE)
        self.publish([self.asset(), self.asset(ASSET + ".sha256")])

    def asset(self, name=ASSET, url=None):
        return {"name": name, "browser_download_url": url or DOWNLOADS + name}

    def publish(self, assets):
        (self.root / "latest.json").write_text(json.dumps({"assets": assets}))

    def install(self, *args, script=None, **env):
        (self.root / "calls").unlink(missing_ok=True)
        result = subprocess.run(
            ["/bin/bash", "-s", "--", *args],
            input=SCRIPT.read_text() if script is None else script,
            env={**self.env, **env}, capture_output=True, text=True, timeout=15,
        )
        self.assertEqual(list(self.work.iterdir()), [])
        self.assertEqual(self.calls("open"), [])
        return result

    def calls(self, tool):
        log = self.root / "calls"
        rows = [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []
        return [args for name, *args in rows if name == tool]

    def assert_rejected(self, result, message):
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn("install:", result.stderr)
        self.assertIn(message, result.stderr)
        self.assertEqual(self.calls("sudo"), [])
        self.assertEqual(self.calls("installer"), [])

    def test_piped_install_uses_sudo_once_after_verification(self):
        result = self.install()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([args[-1] for args in self.calls("curl")], [
            LATEST, DOWNLOADS + ASSET, DOWNLOADS + ASSET + ".sha256",
        ])
        (hashed,) = self.calls("shasum")
        self.assertEqual(Path(hashed[-1]).name, ASSET)
        self.assertEqual(Path(hashed[-1]).parent.parent, self.work)
        installer = ["-pkg", hashed[-1], "-target", "/"]
        self.assertEqual(self.calls("sudo"), [["installer", *installer]])
        self.assertEqual(self.calls("installer"), [installer])
        for text in ("Checksum verified", "/Applications/Pivan.app", "/Library/Pivan",
                     "/usr/local/bin/pivan-harness", "open /Applications/Pivan.app", "#first-launch"):
            self.assertIn(text, result.stdout)

    def test_prerequisites_refuse_before_network(self):
        for env, message in (({"FAKE_SYSTEM": "Linux"}, "macOS"),
                             ({"FAKE_ARM64": "0"}, "Apple Silicon")):
            with self.subTest(env=env):
                self.assert_rejected(self.install(**env), message)
                self.assertEqual(self.calls("curl"), [])
        self.assert_rejected(self.install("--help"), "takes no arguments")
        self.assertEqual(self.calls("curl"), [])
        (self.bin / "brew").unlink()
        self.assert_rejected(self.install(), "https://brew.sh")
        self.assertEqual(self.calls("curl"), [])
        (self.root / "running").touch()
        self.assert_rejected(self.install(FAKE_STANDARD_BREW="1"), "quit it")
        self.assertEqual(self.calls("curl"), [])

    def test_brew_in_standard_location_is_enough(self):
        (self.bin / "brew").unlink()
        result = self.install(FAKE_STANDARD_BREW="1")
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_refuses_app_started_during_download(self):
        self.assert_rejected(self.install(FAKE_STARTS_DURING_DOWNLOAD="1"), "quit it")
        self.assertEqual(len(self.calls("curl")), 3)

    def test_release_metadata_failure_or_invalid_json(self):
        metadata = self.root / "latest.json"
        metadata.unlink()
        self.assert_rejected(self.install(), "could not read the latest release")
        self.assertEqual(len(self.calls("curl")), 1)
        metadata.write_text('{"assets":[')
        self.assert_rejected(self.install(), "invalid latest-release metadata")
        self.assertEqual(len(self.calls("curl")), 1)

    def test_rejects_missing_ambiguous_or_unsafe_asset(self):
        for assets, message in (
            ([self.asset(ASSET + ".sha256")], "exactly one"),
            ([self.asset(), self.asset()], "exactly one"),
            ([self.asset(url="https://github.com/another/repo/releases/download/v1/" + ASSET)], "PKG URL"),
            ([self.asset(url=DOWNLOADS + "other.pkg")], "PKG URL"),
            ([self.asset(url=DOWNLOADS + "../" + ASSET)], "PKG URL"),
            ([self.asset("Install.Pivan_hi there_aarch64.pkg")], "PKG filename"),
        ):
            with self.subTest(assets=assets):
                self.publish(assets)
                self.assert_rejected(self.install(), message)
                self.assertEqual(len(self.calls("curl")), 1)

    def test_refuses_missing_package_or_checksum(self):
        self.sidecar.unlink()
        self.assert_rejected(self.install(), "could not download the published checksum; nothing was installed")
        (self.root / "package").unlink()
        self.assert_rejected(self.install(), "PKG download failed; nothing was installed")

    def test_refuses_malformed_or_wrong_checksum(self):
        for checksum in (f"g{'0' * 63}  {ASSET}\n", f"{DIGEST[:-1]}  {ASSET}\n",
                         f"{DIGEST}  other.pkg\n", f"{DIGEST}  {ASSET}\nextra\n"):
            with self.subTest(checksum=checksum):
                self.sidecar.write_text(checksum)
                self.assert_rejected(self.install(), "checksum is malformed; nothing was installed")
        self.sidecar.write_text(f"{'0' * 64}  {ASSET}\n")
        self.assert_rejected(self.install(), "does not match its published checksum; nothing was installed")

    def test_installer_failure_cleans_up_without_printing_launch_step(self):
        result = self.install(FAKE_INSTALL_STATUS="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("installer did not complete successfully", result.stderr)
        self.assertNotIn("open /Applications/Pivan.app", result.stdout)
        self.assertEqual(len(self.calls("installer")), 1)

    def test_no_external_effects_before_the_final_main_call(self):
        *definitions, final_call = SCRIPT.read_text().splitlines()
        self.assertEqual(final_call, 'main "$@"')
        result = self.install(script="\n".join(definitions) + "\n")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.root / "calls").exists())
